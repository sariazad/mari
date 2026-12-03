// مرئي — رفع قابل للاستئناف ببروتوكول tus 1.0 (creation, termination). المتصفح يرفع بـ Uppy على أجزاء،
// وإذا انقطع الاتصال يكمل من آخر بايت. الملف يُكتب مباشرة في مجلد الأرشيف، ثم يصبح أصلاً ويبدأ مسار المعالجة.
import fs from 'node:fs';
import { one, run } from '../db.js';
import { fail } from '../http.js';
import { newUid } from '../security.js';
import { extOf } from '../media/paths.js';

const TUS = { 'Tus-Resumable': '1.0.0' };
const BASE = '/api/v1/tus';

function parseMeta(header) {
    const out = {};
    for (const pair of String(header || '').split(',')) {
        const [k, v] = pair.trim().split(' ');
        if (!k) continue;
        try { out[k] = v ? Buffer.from(v, 'base64').toString('utf8') : ''; } catch { out[k] = ''; }
    }
    return out;
}

export function registerUploads(r, app) {
    const { db, cfg, paths } = app;
    const active = new Set();
    const reply = (ctx, status, headers = {}) => { ctx.res.writeHead(status, { ...TUS, 'Cache-Control': 'no-store', ...headers }); ctx.res.end(); };

    const own = (ctx) => {
        const u = one(db, 'SELECT * FROM uploads WHERE id = ?', ctx.params.id);
        if (!u || u.completed_at) fail(404, 'not_found');
        // صاحب الرفع فقط يستأنفه: مستخدم بجلسته، أو نظام آخر بمفتاح API نفسه
        if (ctx.actor.kind === 'api' ? u.api_key_id !== ctx.actor.apiKeyId : u.user_id !== ctx.actor.userId) fail(403, 'forbidden');
        return u;
    };

    r.add('OPTIONS', BASE, { raw: true, tag: 'uploads', summary: 'اكتشاف قدرات tus' }, (ctx) => reply(ctx, 204, { 'Tus-Version': '1.0.0', 'Tus-Extension': 'creation,termination', 'Tus-Max-Size': String(cfg.uploadMaxBytes) }));

    r.post(BASE, { raw: true, tag: 'uploads', summary: 'بدء رفع ملف لسجل (Upload-Length + Upload-Metadata: filename, item, label)' }, (ctx) => {
        const length = Number(ctx.req.headers['upload-length']);
        if (app.storage?.paused) fail(503, 'storage_unavailable');
        if (!Number.isInteger(length) || length <= 0) fail(400, 'missing');
        if (length > cfg.uploadMaxBytes) fail(413, 'too_big');
        const meta = parseMeta(ctx.req.headers['upload-metadata']);
        const item = one(db, 'SELECT id, collection_id FROM items WHERE id = ?', Number(meta.item)) || fail(404, 'not_found');
        app.auth.need(ctx, 'items', 'update', { collectionId: item.collection_id });
        const filename = String(meta.filename || meta.name || '').slice(0, 250);
        const ext = extOf(filename) || fail(415, 'file_type');
        const id = newUid();
        fs.writeFileSync(paths.upload(id), '');
        run(db, 'INSERT INTO uploads (id, item_id, user_id, api_key_id, label, filename, ext, length, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
            id, item.id, ctx.actor.userId, ctx.actor.apiKeyId ?? null, String(meta.label || '').slice(0, 120) || null, filename, ext, length, Date.now());
        reply(ctx, 201, { Location: `${BASE}/${id}`, 'Upload-Offset': '0' });
    });

    r.add('HEAD', `${BASE}/:id`, { raw: true, tag: 'uploads', summary: 'موضع الاستئناف' }, (ctx) => {
        const u = own(ctx);
        reply(ctx, 200, { 'Upload-Offset': String(u.offset), 'Upload-Length': String(u.length) });
    });

    r.patch(`${BASE}/:id`, { raw: true, tag: 'uploads', summary: 'إرسال جزء (application/offset+octet-stream)' }, async (ctx) => {
        if (app.storage?.paused) fail(503, 'storage_unavailable');
        const u = own(ctx);
        if (ctx.req.headers['content-type'] !== 'application/offset+octet-stream') fail(415, 'file_type');
        if (Number(ctx.req.headers['upload-offset']) !== u.offset) return reply(ctx, 409, { 'Upload-Offset': String(u.offset) });
        if (active.has(u.id)) return reply(ctx, 423);
        active.add(u.id);
        let offset = u.offset;
        try {
            await new Promise((resolve, reject) => {
                const out = fs.createWriteStream(paths.upload(u.id), { flags: 'r+', start: offset });
                ctx.req.on('data', (chunk) => {
                    const room = u.length - offset;
                    const piece = chunk.length > room ? chunk.subarray(0, room) : chunk;
                    offset += piece.length;
                    if (!out.write(piece)) { ctx.req.pause(); out.once('drain', () => ctx.req.resume()); }
                });
                let finished = false;
                const done = () => { if (!finished) { finished = true; out.end(resolve); } };
                // انقطاع الاتصال: ما وصل يُحفظ، والعميل يستأنف منه
                ctx.req.on('end', done);
                ctx.req.on('close', done);
                ctx.req.on('error', done);
                out.on('error', reject);
            });
        } finally {
            run(db, 'UPDATE uploads SET offset = ? WHERE id = ?', offset, u.id);
            active.delete(u.id);
        }
        if (offset >= u.length) {
            const asset = app.pipeline.ingest({ itemId: u.item_id, file: paths.upload(u.id), originalName: u.filename, ext: u.ext, userId: u.user_id, label: u.label });
            run(db, 'UPDATE uploads SET completed_at = ?, asset_id = ? WHERE id = ?', Date.now(), asset.id, u.id);
        }
        if (!ctx.res.headersSent) reply(ctx, 204, { 'Upload-Offset': String(offset) });
    });

    r.del(`${BASE}/:id`, { raw: true, tag: 'uploads', summary: 'إلغاء رفع' }, (ctx) => {
        const u = own(ctx);
        fs.rmSync(paths.upload(u.id), { force: true });
        run(db, 'DELETE FROM uploads WHERE id = ?', u.id);
        reply(ctx, 204);
    });

    /** تنظيف الرفوع المتروكة (أكثر من يومين بلا اكتمال). */
    return function prune() {
        const cutoff = Date.now() - 2 * 86400_000;
        for (const u of db.prepare('SELECT id FROM uploads WHERE completed_at IS NULL AND created_at < ?').all(cutoff)) {
            fs.rmSync(paths.upload(u.id), { force: true });
            run(db, 'DELETE FROM uploads WHERE id = ?', u.id);
        }
        run(db, 'DELETE FROM uploads WHERE completed_at IS NOT NULL AND completed_at < ?', cutoff);
    };
}


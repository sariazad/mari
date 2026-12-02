// مرئي — تكامل تسجيلات Zoom السحابية:
//   • تطبيق Server-to-Server OAuth في Zoom Marketplace (Account ID + Client ID + Client Secret) للقراءة والتنزيل والحذف.
//   • Webhook ‏recording.completed (موقّع v0 HMAC-SHA256 + تحقق endpoint.url_validation) فيصل كل تسجيل تلقائياً.
//   • قواعد الاستيراد: المجموعة، مستوى الوصول، نوع التسجيل المفضّل، قالب العنوان، تصفية المضيفين والعناوين، استخراج رمز المقرر.
//   • كل اجتماع ← سجل واحد، وكل جزء تسجيل ← ملف يدخل مسار المعالجة. نص Zoom (VTT) يصبح ترجمة مصاحبة ونصاً قابلاً للبحث.
//   • طابور تنزيل مستقل بإعادة المحاولة، ومنع التكرار بمعرّف الملف، وحذف اختياري من سحابة Zoom بعد الاستيراد.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline as streamPipeline } from 'node:stream/promises';
import { one, all, run, tx } from '../db.js';
import { fail, readJson, send } from '../http.js';
import { newUid, safeEqual } from '../security.js';
import { toVtt } from './integrations.js';

/** أنواع تسجيل Zoom بالترتيب الافتراضي للتفضيل (أول نوع متوفر في كل جزء يُستورد). */
export const RECORDING_TYPES = ['shared_screen_with_speaker_view', 'shared_screen_with_gallery_view', 'speaker_view', 'active_speaker', 'gallery_view', 'shared_screen'];
export const ZOOM_SCOPES = [
    'cloud_recording:read:list_account_recordings:admin',
    'cloud_recording:read:list_user_recordings:admin',
    'cloud_recording:read:list_recording_files:admin',
    'cloud_recording:read:recording:admin',
];
export const ZOOM_DELETE_SCOPE = 'cloud_recording:delete:recording_file:admin';
const MAX_ATTEMPTS = 4;

export function makeZoom(app) {
    const { db, cfg } = app;
    const I = () => app.integrations;
    const now = () => new Date().toISOString();
    const conf = () => I().config('zoom');
    const apiBase = (c) => (c.api_base || 'https://api.zoom.us/v2').replace(/\/$/, '');
    const oauthBase = (c) => (c.oauth_base || 'https://zoom.us').replace(/\/$/, '');
    const logIt = (ok, action, message) => { const c = conf(); if (c) I().logIt(c.__id, ok, action, message); };
    // تنزيل انقطع بإيقاف الخادم يعود للطابور
    run(db, "UPDATE zoom_imports SET status = 'queued', next_at = 0 WHERE status = 'downloading'");

    /* ───────── OAuth (Server-to-Server) ───────── */
    let tokenCache = { key: '', token: null, exp: 0 };
    async function accessToken(c = conf()) {
        if (!c?.account_id || !c?.client_id || !c?.client_secret) fail(409, 'zoom_off');
        const key = crypto.createHash('sha256').update(`${c.account_id}:${c.client_id}:${c.client_secret}:${apiBase(c)}`).digest('hex');
        if (tokenCache.key === key && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
        const r = await fetch(`${oauthBase(c)}/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(c.account_id)}`, {
            method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.client_secret}`).toString('base64')}` }, signal: AbortSignal.timeout(15000),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.access_token) throw new ZoomError(j.reason || j.error || `oauth HTTP ${r.status}`, 'zoom_auth');
        tokenCache = { key, token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
        return j.access_token;
    }
    async function api(method, p, { query, c = conf() } = {}) {
        const u = new URL(apiBase(c) + p);
        for (const [k, v] of Object.entries(query || {})) if (v != null && v !== '') u.searchParams.set(k, v);
        const r = await fetch(u, { method, headers: { Authorization: `Bearer ${await accessToken(c)}` }, signal: AbortSignal.timeout(20000) });
        if (r.status === 204) return null;
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new ZoomError(j.message || `HTTP ${r.status}`, r.status === 404 ? 'not_found' : 'zoom_api');
        return j;
    }
    /** معرّف الاجتماع في المسار: UUID الذي يبدأ بـ / أو يحوي // يُرمَّز مرتين (متطلب Zoom). */
    const meetingPath = (uuid) => (uuid.startsWith('/') || uuid.includes('//') ? encodeURIComponent(encodeURIComponent(uuid)) : encodeURIComponent(uuid));

    /* ───────── Webhook ───────── */
    function verifySignature(c, raw, headers) {
        const ts = String(headers['x-zm-request-timestamp'] || '');
        const sig = String(headers['x-zm-signature'] || '');
        if (!c?.secret_token || !ts || !sig) return false;
        if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // حماية من إعادة الإرسال
        const expected = `v0=${crypto.createHmac('sha256', c.secret_token).update(`v0:${ts}:${raw}`).digest('hex')}`;
        return safeEqual(expected, sig);
    }
    function urlValidation(c, plainToken) {
        return { plainToken, encryptedToken: crypto.createHmac('sha256', c.secret_token).update(String(plainToken)).digest('hex') };
    }

    /* ───────── قواعد الاستيراد ───────── */
    const rules = (c = conf()) => ({
        collection_id: Number(c?.collection_id) || null,
        access_level: c?.access_level || 'members',
        title_template: c?.title_template || '{topic}',
        types: Array.isArray(c?.recording_types) && c.recording_types.length ? c.recording_types : RECORDING_TYPES,
        hosts: String(c?.host_filter || '').split(/[,،\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean),
        keywords: String(c?.topic_filter || '').split(/[,،]+/).map((s) => s.trim()).filter(Boolean),
        course_pattern: c?.course_pattern || '',
        min_minutes: Number(c?.min_minutes) || 0,
        auto_review: !!c?.auto_review,
        import_transcript: c?.import_transcript !== false,
        delete_after: !!c?.delete_after,
    });
    /** هل ينطبق الاجتماع على القواعد؟ يعيد سبب الاستبعاد أو null. */
    function excluded(meeting, R) {
        const host = String(meeting.host_email || '').toLowerCase();
        if (R.hosts.length && !R.hosts.some((h) => (h.startsWith('@') ? host.endsWith(h) : host === h))) return 'host';
        if (R.keywords.length && !R.keywords.some((k) => String(meeting.topic || '').toLowerCase().includes(k.toLowerCase()))) return 'topic';
        if (R.min_minutes && Number(meeting.duration || 0) < R.min_minutes) return 'short';
        return null;
    }
    /** ملف واحد لكل جزء تسجيل (حسب recording_start) بالنوع المفضّل، مع نص الجزء إن وُجد. */
    function pickFiles(meeting, R) {
        const files = (meeting.recording_files || []).filter((f) => f.status !== 'processing');
        const segments = new Map();
        for (const f of files) {
            const k = f.recording_start || meeting.start_time;
            if (!segments.has(k)) segments.set(k, []);
            segments.get(k).push(f);
        }
        const out = [];
        for (const [start, list] of [...segments.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)))) {
            const mp4s = list.filter((f) => String(f.file_type).toUpperCase() === 'MP4');
            let best = null;
            for (const t of R.types) { best = mp4s.find((f) => f.recording_type === t); if (best) break; }
            if (!best) best = mp4s[0];
            if (!best) continue;
            const transcript = list.find((f) => String(f.file_type).toUpperCase() === 'TRANSCRIPT' || f.recording_type === 'audio_transcript');
            out.push({ file: best, transcript, start });
        }
        return out;
    }
    const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }) : '');
    const titleOf = (meeting, R) => R.title_template.replaceAll('{topic}', meeting.topic || 'Zoom').replaceAll('{date}', fmtDate(meeting.start_time)).replaceAll('{host}', meeting.host_email || '').slice(0, 300);
    function courseOf(meeting, R) {
        if (!R.course_pattern) return null;
        try { const m = String(meeting.topic || '').match(new RegExp(R.course_pattern, 'i')); return m ? (m[1] || m[0]).replace(/\s+/g, '').toUpperCase() : null; } catch { return null; }
    }

    /** يُدخل اجتماعاً للطابور: سجل واحد للاجتماع، وصف استيراد لكل جزء. يعيد { item_id, queued, skipped, reason }. */
    function enqueueMeeting(meeting, { token = null, source = 'webhook', actor = null } = {}) {
        const c = conf();
        if (!c) fail(409, 'zoom_off');
        const R = rules(c);
        if (!R.collection_id || !one(db, 'SELECT id FROM collections WHERE id = ?', R.collection_id)) fail(409, 'zoom_rules');
        const why = source === 'webhook' ? excluded(meeting, R) : null;
        if (why) { logIt(true, 'skip', `${meeting.topic || meeting.uuid}: ${why}`); return { item_id: null, queued: 0, skipped: true, reason: why }; }
        const parts = pickFiles(meeting, R).filter((p) => !one(db, 'SELECT id FROM zoom_imports WHERE file_id = ?', String(p.file.id)));
        if (!parts.length) return { item_id: one(db, 'SELECT item_id FROM zoom_imports WHERE meeting_uuid = ? AND item_id IS NOT NULL', meeting.uuid)?.item_id ?? null, queued: 0, skipped: true, reason: 'duplicate' };
        const itemId = tx(db, () => {
            let id = one(db, 'SELECT item_id FROM zoom_imports WHERE meeting_uuid = ? AND item_id IS NOT NULL', meeting.uuid)?.item_id;
            if (!id || !one(db, 'SELECT id FROM items WHERE id = ?', id)) {
                const course = courseOf(meeting, R);
                const access = R.access_level === 'course' && !course ? 'members' : R.access_level;
                const date = (meeting.start_time || now()).slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
                // رقم فهرسة فريد: الاجتماع المتكرر يحمل المعرّف نفسه، فيُضاف الوقت ثم لاحقة عند التكرار
                const base = `ZM-${meeting.id || 'x'}-${date}`.slice(0, 56);
                let catalog = base;
                for (let k = 2; one(db, 'SELECT id FROM items WHERE collection_id = ? AND catalog_number = ?', R.collection_id, catalog); k++) catalog = `${base}-${k}`;
                const desc = [`Zoom — ${meeting.host_email || ''}`, meeting.start_time ? fmtDate(meeting.start_time) : null, meeting.duration ? `${meeting.duration} min` : null].filter(Boolean).join(' · ');
                id = Number(run(db, `INSERT INTO items (uid, collection_id, catalog_number, title_ar, description_ar, access_level, course_code, workflow, custom, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
                    newUid(), R.collection_id, catalog, titleOf(meeting, R), desc, access, course, R.auto_review ? 'in_review' : 'draft', '{}', now()).lastInsertRowid);
                app.catalog.reindex(id);
                app.audit.record(actor || { name: 'zoom' }, 'items.zoom_create', 'items', id, null, { meeting_uuid: meeting.uuid, topic: meeting.topic, source });
                app.notify?.itemCreated(id);
                if (R.auto_review) app.notify?.workflow(id, 'draft', 'in_review', null);
            }
            for (const p of parts) {
                run(db, `INSERT INTO zoom_imports (file_id, meeting_uuid, meeting_id, topic, host_email, start_time, duration, recording_type, file_size, download_url, transcript_url, token_enc, token_expires, source, item_id)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, String(p.file.id), meeting.uuid, String(meeting.id || ''), meeting.topic || null, meeting.host_email || null, p.start || meeting.start_time || null,
                    meeting.duration || null, p.file.recording_type || null, p.file.file_size || null, p.file.download_url, R.import_transcript ? p.transcript?.download_url || null : null,
                    token ? app.encrypt(token) : null, token ? Date.now() + 23 * 3600_000 : null, source, id);
            }
            return id;
        });
        logIt(true, 'queue', `${meeting.topic || meeting.uuid}: ${parts.length} file(s)`);
        app.hub?.publish('pipeline', 'zoom', { item_id: itemId });
        kick();
        return { item_id: itemId, queued: parts.length, skipped: false };
    }

    /* ───────── طابور التنزيل ───────── */
    let busy = false;
    const kick = () => { if (!cfg.noWorkers) setImmediate(() => processQueue().catch((e) => app.log({ level: 'warn', msg: `zoom queue: ${e.message}` }))); };
    async function download(url, token, dest) {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'Mari/1.0 (+KSU)' }, redirect: 'follow', signal: AbortSignal.timeout(6 * 3600_000) });
        if (!r.ok || !r.body) throw new ZoomError(`download HTTP ${r.status}`, 'zoom_download');
        const type = r.headers.get('content-type') || '';
        if (type.includes('text/html') || type.includes('application/json')) throw new ZoomError('download returned a page, not a file (token expired or missing scope)', 'zoom_download');
        await streamPipeline(Readable.fromWeb(r.body), fs.createWriteStream(dest));
        const size = fs.statSync(dest).size;
        if (!size) throw new ZoomError('empty file', 'zoom_download');
        return size;
    }
    /** يعالج الصفوف المستحقة واحداً تلو الآخر (التنزيلات كبيرة، والتوازي يأتي من مسار المعالجة بعدها). */
    async function processQueue({ limit = 20 } = {}) {
        if (busy) return 0;
        busy = true;
        let n = 0;
        try {
            for (;;) {
                if (n >= limit) break;
                const row = one(db, "SELECT * FROM zoom_imports WHERE status = 'queued' AND next_at <= ? ORDER BY id LIMIT 1", Date.now());
                if (!row) break;
                n++;
                await processRow(row);
            }
        } finally { busy = false; }
        return n;
    }
    async function processRow(row) {
        run(db, "UPDATE zoom_imports SET status = 'downloading', attempts = attempts + 1, updated_at = ? WHERE id = ?", now(), row.id);
        app.hub?.publish('pipeline', 'zoom', { id: row.id });
        const tmp = path.join(cfg.mediaDir, 'uploads', `zoom-${row.id}.part`);
        try {
            const item = row.item_id && one(db, 'SELECT id FROM items WHERE id = ?', row.item_id);
            if (!item) throw new ZoomError('record was deleted', 'gone');
            // رمز التنزيل من الـ Webhook صالح 24 ساعة؛ بعده (أو للاستيراد اليدوي) نستخدم رمز OAuth
            const token = row.token_enc && row.token_expires > Date.now() ? app.decrypt(row.token_enc) : await accessToken();
            await download(row.download_url, token, tmp);
            const n = one(db, 'SELECT COUNT(*) n FROM zoom_imports WHERE meeting_uuid = ? AND id < ?', row.meeting_uuid, row.id).n;
            const label = `Zoom${n ? ` ${n + 1}` : ''} — ${(row.recording_type || 'mp4').replace(/_/g, ' ')}`;
            const asset = app.pipeline.ingest({ itemId: row.item_id, file: tmp, move: true, originalName: `${(row.topic || 'zoom').slice(0, 120)}.mp4`, ext: 'mp4', label });
            if (row.transcript_url) await attachTranscript(row, asset, token).catch((e) => logIt(false, 'transcript', e.message));
            run(db, "UPDATE zoom_imports SET status = 'done', asset_id = ?, error = NULL, token_enc = NULL, updated_at = ? WHERE id = ?", asset.id, now(), row.id);
            logIt(true, 'download', `${row.topic || row.meeting_uuid} → asset ${asset.id}`);
            await maybeDeleteFromZoom(row.meeting_uuid);
        } catch (e) {
            fs.rmSync(tmp, { force: true });
            const final = e.code === 'gone' || row.attempts + 1 >= MAX_ATTEMPTS;
            run(db, 'UPDATE zoom_imports SET status = ?, error = ?, next_at = ?, updated_at = ? WHERE id = ?', final ? 'failed' : 'queued', String(e.message).slice(0, 500), Date.now() + [60, 300, 1800][row.attempts] * 1000 || 0, now(), row.id);
            logIt(false, 'download', `${row.topic || row.meeting_uuid}: ${e.message}`);
        }
        app.hub?.publish('pipeline', 'zoom', { id: row.id });
    }
    /** نص Zoom (WebVTT) ← ترجمة مصاحبة ونص يدخل البحث، دون انتظار مزوّد الذكاء الاصطناعي. */
    async function attachTranscript(row, asset, token) {
        const r = await fetch(row.transcript_url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
        if (!r.ok) throw new Error(`transcript HTTP ${r.status}`);
        const vtt = await r.text();
        if (!/^WEBVTT/.test(vtt.trim())) throw new Error('transcript is not WebVTT');
        const cues = parseVtt(vtt);
        const dir = path.join(app.paths.renditionsDir(asset.uid), 'captions');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'zoom.vtt'), toVtt(cues));
        run(db, "UPDATE assets SET captions = 'captions/zoom.vtt', transcript = ?, transcript_state = 'done' WHERE id = ?", cues.map((c) => c.text).join('\n').slice(0, 2_000_000), asset.id);
        app.catalog.reindex(asset.item_id);
    }
    async function maybeDeleteFromZoom(meetingUuid) {
        const R = rules();
        if (!R.delete_after) return;
        if (one(db, "SELECT id FROM zoom_imports WHERE meeting_uuid = ? AND status != 'done'", meetingUuid)) return;
        try {
            await api('DELETE', `/meetings/${meetingPath(meetingUuid)}/recordings`, { query: { action: 'trash' } });
            logIt(true, 'trash', `moved to Zoom trash: ${meetingUuid}`);
        } catch (e) { logIt(false, 'trash', e.message); }
    }

    /* ───────── الاستيراد اليدوي ───────── */
    async function listRecordings({ from, to, host, next_page_token }) {
        const query = { from, to, page_size: 100, next_page_token };
        const j = host ? await api('GET', `/users/${encodeURIComponent(host)}/recordings`, { query }) : await api('GET', '/accounts/me/recordings', { query });
        const R = rules();
        const meetings = (j.meetings || []).map((m) => {
            const files = pickFiles(m, R);
            const imported = all(db, 'SELECT status, item_id FROM zoom_imports WHERE meeting_uuid = ?', m.uuid);
            return {
                uuid: m.uuid, id: m.id, topic: m.topic, host_email: m.host_email, start_time: m.start_time, duration: m.duration,
                total_size: m.total_size, parts: files.length, has_transcript: files.some((f) => f.transcript), types: [...new Set((m.recording_files || []).map((f) => f.recording_type).filter(Boolean))],
                status: imported.length ? (imported.every((x) => x.status === 'done') ? 'done' : imported.some((x) => x.status === 'failed') ? 'failed' : 'queued') : null,
                item_id: imported.find((x) => x.item_id)?.item_id || null, excluded: excluded(m, R),
            };
        });
        return { meetings, next_page_token: j.next_page_token || null };
    }
    async function importMeeting(uuid, actor) {
        const m = await api('GET', `/meetings/${meetingPath(uuid)}/recordings`);
        return enqueueMeeting(m, { source: 'manual', actor });
    }
    async function test() {
        const c = conf() || fail(409, 'zoom_off');
        await accessToken(c);
        const to = new Date().toISOString().slice(0, 10);
        const from = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
        const j = await api('GET', '/accounts/me/recordings', { query: { from, to, page_size: 1 }, c });
        return `token ok · ${j.total_records ?? (j.meetings || []).length} recording(s) in the last 7 days`;
    }

    return { accessToken, api, verifySignature, urlValidation, rules, excluded, pickFiles, enqueueMeeting, processQueue, kick, listRecordings, importMeeting, test, meetingPath };
}

export class ZoomError extends Error {
    constructor(message, code) { super(message); this.code = code; this.status = 502; }
}

/** مقاطع WebVTT من نص Zoom («00:00:01.000 --> 00:00:03.500» ثم «اسم المتحدث: النص»). */
export function parseVtt(vtt) {
    const cues = [];
    const t = (s) => { const p = s.trim().split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
    for (const block of String(vtt).replace(/\r/g, '').split(/\n\n+/)) {
        const lines = block.split('\n').filter(Boolean);
        const i = lines.findIndex((l) => l.includes('-->'));
        if (i < 0) continue;
        const [a, b] = lines[i].split('-->');
        const text = lines.slice(i + 1).join(' ').trim();
        if (text) cues.push({ start: t(a), end: t(b.split(' ').filter(Boolean)[0]), text });
    }
    return cues;
}

/** المسارات: الـ Webhook العام، الإعداد والاختبار، الاستعراض والاستيراد اليدوي، وسجل الاستيراد. */
export function registerZoom(r, app) {
    const { db } = app;
    const Z = app.zoom;

    r.post('/api/public/zoom/webhook', { public: true, raw: true, tag: 'zoom', summary: 'Webhook تسجيلات Zoom (recording.completed) مع تحقق التوقيع' }, async (ctx) => {
        const c = app.integrations.config('zoom');
        const raw = await readRaw(ctx.req, 2_000_000);
        let body;
        try { body = JSON.parse(raw); } catch { return send(ctx.res, 400, { error: 'bad_json' }); }
        if (!c) return send(ctx.res, 404, { error: 'zoom_off' });
        // تحقق Zoom من الرابط عند التفعيل وكل 72 ساعة
        if (body.event === 'endpoint.url_validation' && body.payload?.plainToken) {
            if (!c.secret_token) return send(ctx.res, 409, { error: 'zoom_secret' });
            app.integrations.logIt(c.__id, true, 'validate', 'endpoint.url_validation');
            return send(ctx.res, 200, Z.urlValidation(c, body.payload.plainToken));
        }
        if (!Z.verifySignature(c, raw, ctx.req.headers)) {
            app.integrations.logIt(c.__id, false, 'webhook', 'bad signature');
            return send(ctx.res, 401, { error: 'bad_signature' });
        }
        if (body.event === 'recording.completed') {
            // الرد خلال 3 ثوانٍ: الإدخال للطابور فقط، والتنزيل في الخلفية
            try { Z.enqueueMeeting(body.payload?.object || {}, { token: body.download_token || null, source: 'webhook' }); } catch (e) { app.integrations.logIt(c.__id, false, 'webhook', e.code || e.message); }
        }
        send(ctx.res, 200, { ok: true });
    });

    const needZoom = (ctx) => { if (!app.auth.can(ctx, 'integrations', 'update')) app.auth.need(ctx, 'items', 'create'); };
    r.get('/api/v1/zoom/status', { tag: 'zoom', summary: 'حالة التكامل وإحصاءات الاستيراد' }, (ctx) => {
        app.auth.need(ctx, 'items', 'view');
        const c = app.integrations.config('zoom');
        const counts = Object.fromEntries(all(db, 'SELECT status, COUNT(*) n FROM zoom_imports GROUP BY status').map((x) => [x.status, x.n]));
        return {
            configured: !!c, oauth: !!(c?.account_id && c?.client_id && c?.client_secret), webhook: !!c?.secret_token, rules_ok: !!(c?.collection_id),
            webhook_url: `${app.cfg.publicUrl}/api/public/zoom/webhook`, scopes: ZOOM_SCOPES, delete_scope: ZOOM_DELETE_SCOPE, recording_types: RECORDING_TYPES, counts,
        };
    });
    r.get('/api/v1/zoom/recordings', { tag: 'zoom', summary: 'تسجيلات Zoom السحابية في فترة (حتى 30 يوماً)' }, async (ctx) => {
        needZoom(ctx);
        const to = String(ctx.query.to || new Date().toISOString().slice(0, 10));
        const from = String(ctx.query.from || new Date(Date.parse(to) - 30 * 86400_000).toISOString().slice(0, 10));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || Date.parse(to) - Date.parse(from) > 31 * 86400_000 || Date.parse(to) < Date.parse(from)) fail(422, 'invalid', { errors: [{ field: 'from', code: 'date' }] });
        return Z.listRecordings({ from, to, host: String(ctx.query.host || '').trim() || null, next_page_token: ctx.query.next_page_token });
    });
    r.post('/api/v1/zoom/import', { tag: 'zoom', summary: 'استيراد اجتماعات محددة (uuids)' }, async (ctx) => {
        needZoom(ctx);
        const uuids = [].concat((await readJson(ctx.req)).uuids || []).map(String).slice(0, 50);
        const out = [];
        for (const u of uuids) {
            try { out.push({ uuid: u, ...(await Z.importMeeting(u, app.auth.actorOf(ctx))) }); } catch (e) { out.push({ uuid: u, error: e.code || 'zoom_api', message: e.message }); }
        }
        app.audit.record(app.auth.actorOf(ctx), 'zoom.import', 'zoom', null, null, { count: uuids.length });
        return { rows: out };
    });
    r.get('/api/v1/zoom/imports', { tag: 'zoom', summary: 'سجل الاستيراد من Zoom' }, (ctx) => {
        app.auth.need(ctx, 'items', 'view');
        const st = String(ctx.query.status || '');
        const size = Math.min(Number(ctx.query.size) || 50, 200);
        const page = Math.max(Number(ctx.query.page) || 1, 1);
        const w = st ? 'WHERE z.status = ?' : '';
        const args = st ? [st] : [];
        return {
            rows: all(db, `SELECT z.id, z.meeting_uuid, z.topic, z.host_email, z.start_time, z.duration, z.recording_type, z.file_size, z.source, z.status, z.attempts, z.error, z.item_id, z.asset_id, z.created_at, z.updated_at, i.title_ar, a.state asset_state
                FROM zoom_imports z LEFT JOIN items i ON i.id = z.item_id LEFT JOIN assets a ON a.id = z.asset_id ${w} ORDER BY z.id DESC LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size),
            total: one(db, `SELECT COUNT(*) n FROM zoom_imports z ${w}`, ...args).n, page, size,
        };
    });
    r.post('/api/v1/zoom/imports/:id/retry', { tag: 'zoom', summary: 'إعادة محاولة تنزيل فاشل' }, (ctx) => {
        needZoom(ctx);
        const row = one(db, "SELECT * FROM zoom_imports WHERE id = ? AND status = 'failed'", Number(ctx.params.id)) || fail(404, 'not_found');
        run(db, "UPDATE zoom_imports SET status = 'queued', attempts = 0, next_at = 0, error = NULL WHERE id = ?", row.id);
        Z.kick();
        return { ok: true };
    });
}

function readRaw(req, limit) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too_big'), { status: 413, code: 'too_big' })); req.destroy(); } else chunks.push(c); });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

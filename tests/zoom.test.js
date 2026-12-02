// مرئي — تكامل تسجيلات Zoom على خادم Zoom وهمي: OAuth (Server-to-Server)، تحقق الـ Webhook وتوقيعه،
// قواعد الاستيراد، التنزيل إلى مسار المعالجة، نص Zoom كترجمة مصاحبة، منع التكرار، الحذف من السحابة، والاستيراد اليدوي.
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, client, login, makeUser, one, all } from './helpers.js';
import { parseVtt } from '../server/services/zoom.js';

const SECRET = 'zoom-secret-token';
const VTT = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.500\nد. سارة: مرحباً بكم في محاضرة الفيزياء الفلكية\n\n2\n00:00:04.000 --> 00:00:06.000\nد. سارة: نبدأ بالثقوب السوداء\n';

let S, admin, zoom, lectures, state;
function zoomServer() {
    state = { calls: [], deleted: [], failDownloads: 0, meetings: {} };
    const srv = http.createServer(async (req, res) => {
        const u = new URL(req.url, 'http://x');
        state.calls.push(`${req.method} ${u.pathname}`);
        const j = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        if (u.pathname === '/oauth/token') {
            const ok = req.headers.authorization === `Basic ${Buffer.from('cid:csecret').toString('base64')}` && u.searchParams.get('account_id') === 'acc1';
            return ok ? j(200, { access_token: 'oauth-token', expires_in: 3600 }) : j(400, { reason: 'Invalid client_id or client_secret' });
        }
        const auth = req.headers.authorization;
        if (u.pathname.startsWith('/dl/')) {
            if (auth !== 'Bearer webhook-dl-token' && auth !== 'Bearer oauth-token') return j(401, { message: 'unauthorized' });
            if (state.failDownloads > 0) { state.failDownloads--; return j(500, { message: 'boom' }); }
            if (u.pathname.endsWith('.vtt')) { res.writeHead(200, { 'Content-Type': 'text/vtt' }); return res.end(VTT); }
            res.writeHead(200, { 'Content-Type': 'video/mp4' });
            return res.end(Buffer.alloc(4096, 1));
        }
        if (auth !== 'Bearer oauth-token') return j(401, { code: 124, message: 'Invalid access token.' });
        if (u.pathname === '/v2/accounts/me/recordings' || u.pathname.startsWith('/v2/users/')) return j(200, { total_records: Object.keys(state.meetings).length, meetings: Object.values(state.meetings), next_page_token: '' });
        const m = u.pathname.match(/^\/v2\/meetings\/(.+)\/recordings$/);
        if (m) {
            const uuid = decodeURIComponent(decodeURIComponent(m[1]));
            if (req.method === 'DELETE') { state.deleted.push({ uuid, action: u.searchParams.get('action') }); res.writeHead(204); return res.end(); }
            return state.meetings[uuid] ? j(200, state.meetings[uuid]) : j(404, { code: 3301, message: 'This recording does not exist.' });
        }
        j(404, { message: 'nope' });
    });
    return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, url: `http://127.0.0.1:${srv.address().port}` })));
}
const meeting = (uuid, extra = {}) => ({
    uuid, id: 912345678, topic: 'PHYS101 — المحاضرة الخامسة', host_email: 'lecturer@ksu.edu.sa', start_time: '2026-12-01T08:00:00Z', duration: 54, total_size: 10_000,
    recording_files: [
        { id: `${uuid}-gal`, recording_start: '2026-12-01T08:00:00Z', file_type: 'MP4', recording_type: 'gallery_view', file_size: 4096, status: 'completed', download_url: `${zoom.url}/dl/${uuid}-gal.mp4` },
        { id: `${uuid}-spk`, recording_start: '2026-12-01T08:00:00Z', file_type: 'MP4', recording_type: 'shared_screen_with_speaker_view', file_size: 4096, status: 'completed', download_url: `${zoom.url}/dl/${uuid}-spk.mp4` },
        { id: `${uuid}-m4a`, recording_start: '2026-12-01T08:00:00Z', file_type: 'M4A', recording_type: 'audio_only', file_size: 1000, status: 'completed', download_url: `${zoom.url}/dl/${uuid}.m4a` },
        { id: `${uuid}-vtt`, recording_start: '2026-12-01T08:00:00Z', file_type: 'TRANSCRIPT', recording_type: 'audio_transcript', file_size: 300, status: 'completed', download_url: `${zoom.url}/dl/${uuid}.vtt` },
        { id: `${uuid}-p2`, recording_start: '2026-12-01T08:40:00Z', file_type: 'MP4', recording_type: 'speaker_view', file_size: 4096, status: 'completed', download_url: `${zoom.url}/dl/${uuid}-p2.mp4` },
    ],
    ...extra,
});
const signed = (body, ts = Math.floor(Date.now() / 1000), secret = SECRET) => {
    const raw = JSON.stringify(body);
    return { raw, headers: { 'Content-Type': 'application/json', 'x-zm-request-timestamp': String(ts), 'x-zm-signature': `v0=${crypto.createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}` } };
};
const hook = (body, opts) => { const s = signed(body, opts?.ts, opts?.secret); return fetch(`${S.base}/api/public/zoom/webhook`, { method: 'POST', headers: s.headers, body: s.raw }); };

beforeAll(async () => {
    zoom = await zoomServer();
    S = await startServer();
    lectures = one(S.db, "SELECT id FROM collections WHERE slug = 'lectures'").id;
    makeUser(S.app, 'admin@ksu.edu.sa', 'super_admin');
    admin = await login(S.base, 'admin@ksu.edu.sa');
    const r = await admin.post('/api/v1/integrations', { kind: 'zoom', name: 'Zoom', config: {
        api_base: `${zoom.url}/v2`, oauth_base: zoom.url, account_id: 'acc1', client_id: 'cid', client_secret: 'csecret', secret_token: SECRET,
        collection_id: lectures, access_level: 'course', course_pattern: '([A-Z]{2,4}\\d{3})', title_template: '{topic} — {date}', min_minutes: 5,
        recording_types: ['shared_screen_with_speaker_view', 'speaker_view', 'gallery_view'], import_transcript: true, auto_review: true, delete_after: true,
    } });
    expect(r.status).toBe(200);
    expect(r.data.config).toMatchObject({ client_secret: '••••••', secret_token: '••••••' });
});
afterAll(() => { S.close(); zoom.srv.close(); });

describe('Webhook Zoom', () => {
    it('تحقق الرابط: encryptedToken = HMAC(secret, plainToken)', async () => {
        const r = await fetch(`${S.base}/api/public/zoom/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'endpoint.url_validation', payload: { plainToken: 'abc123' } }) });
        expect(await r.json()).toEqual({ plainToken: 'abc123', encryptedToken: crypto.createHmac('sha256', SECRET).update('abc123').digest('hex') });
        const logs = await admin.get(`/api/v1/integrations/${one(S.db, "SELECT id FROM integrations WHERE kind = 'zoom'").id}/logs`);
        expect(logs.data.rows.some((l) => l.action === 'validate')).toBe(true);
    });
    it('يرفض توقيعاً خاطئاً أو قديماً', async () => {
        expect((await hook({ event: 'recording.completed', payload: { object: meeting('bad') } }, { secret: 'wrong' })).status).toBe(401);
        expect((await hook({ event: 'recording.completed', payload: { object: meeting('old') } }, { ts: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
        expect(one(S.db, "SELECT id FROM zoom_imports WHERE meeting_uuid IN ('bad','old')")).toBeFalsy();
    });
    it('recording.completed ← سجل بالقواعد، ثم تنزيل الأجزاء بالنوع المفضّل، ونص Zoom ترجمة مصاحبة', async () => {
        const r = await hook({ event: 'recording.completed', download_token: 'webhook-dl-token', payload: { object: meeting('m1==') } });
        expect(r.status).toBe(200);
        const rows = all(S.db, 'SELECT * FROM zoom_imports WHERE meeting_uuid = ? ORDER BY id', 'm1==');
        expect(rows.map((x) => x.recording_type)).toEqual(['shared_screen_with_speaker_view', 'speaker_view']); // جزءان، والأفضل من الأول
        expect(rows[0].transcript_url).toContain('.vtt');
        expect(rows[0].token_enc).not.toContain('webhook-dl-token');
        const item = one(S.db, 'SELECT * FROM items WHERE id = ?', rows[0].item_id);
        expect(item).toMatchObject({ collection_id: lectures, access_level: 'course', course_code: 'PHYS101', workflow: 'in_review' });
        expect(item.title_ar).toMatch(/^PHYS101 — المحاضرة الخامسة — /);
        expect(item.catalog_number).toBe('ZM-912345678-20261201-0800');

        await S.app.zoom.processQueue();
        const done = all(S.db, 'SELECT * FROM zoom_imports WHERE meeting_uuid = ? ORDER BY id', 'm1==');
        expect(done.every((x) => x.status === 'done' && x.asset_id && !x.token_enc)).toBe(true);
        const assets = all(S.db, 'SELECT * FROM assets WHERE item_id = ? ORDER BY id', item.id);
        expect(assets).toHaveLength(2);
        expect(assets[0].size).toBe(4096);
        expect(fs.existsSync(S.app.paths.original(assets[0].uid, 'mp4'))).toBe(true);
        expect(one(S.db, "SELECT COUNT(*) n FROM jobs WHERE type = 'probe' AND asset_id = ?", assets[0].id).n).toBe(1); // دخل مسار المعالجة
        // النص: ترجمة مصاحبة + بحث
        expect(assets[0]).toMatchObject({ captions: 'captions/zoom.vtt', transcript_state: 'done' });
        expect(fs.readFileSync(path.join(S.app.paths.renditionsDir(assets[0].uid), 'captions/zoom.vtt'), 'utf8')).toContain('00:00:01.000 --> 00:00:03.500');
        expect(one(S.db, "SELECT rowid FROM items_fts WHERE items_fts MATCH ? AND rowid = ?", '"الفلكيه"', item.id)).toBeTruthy();
        // نُقل من سحابة Zoom إلى السلة بعد اكتمال كل الأجزاء
        expect(state.deleted).toEqual([{ uuid: 'm1==', action: 'trash' }]);
        // التنزيل استخدم رمز الـ Webhook لا OAuth
        expect(state.calls.filter((c) => c === 'POST /oauth/token').length).toBeLessThanOrEqual(1);
    });
    it('الإشعار المكرر لا يكرر شيئاً، والقواعد تستبعد القصير', async () => {
        await hook({ event: 'recording.completed', download_token: 'webhook-dl-token', payload: { object: meeting('m1==') } });
        expect(one(S.db, 'SELECT COUNT(*) n FROM zoom_imports WHERE meeting_uuid = ?', 'm1==').n).toBe(2);
        await hook({ event: 'recording.completed', payload: { object: meeting('short', { duration: 2 }) } });
        expect(one(S.db, "SELECT id FROM zoom_imports WHERE meeting_uuid = 'short'")).toBeFalsy();
    });
    it('فشل التنزيل يُعاد لاحقاً ثم ينجح', async () => {
        state.failDownloads = 1;
        await hook({ event: 'recording.completed', download_token: 'webhook-dl-token', payload: { object: meeting('m2', { recording_files: meeting('m2').recording_files.slice(1, 2) }) } });
        await S.app.zoom.processQueue();
        let row = one(S.db, "SELECT * FROM zoom_imports WHERE meeting_uuid = 'm2'");
        expect(row).toMatchObject({ status: 'queued', attempts: 1 });
        expect(row.error).toContain('500');
        S.db.prepare("UPDATE zoom_imports SET next_at = 0 WHERE meeting_uuid = 'm2'").run();
        await S.app.zoom.processQueue();
        row = one(S.db, "SELECT * FROM zoom_imports WHERE meeting_uuid = 'm2'");
        expect(row.status).toBe('done');
    });
});

describe('الاستيراد اليدوي والحالة', () => {
    it('اختبار الاتصال بـ OAuth', async () => {
        const id = one(S.db, "SELECT id FROM integrations WHERE kind = 'zoom'").id;
        const r = await admin.post(`/api/v1/integrations/${id}/test`);
        expect(r.data.ok).toBe(true);
        expect(r.data.message).toMatch(/^token ok/);
    });
    it('عرض تسجيلات الحساب مع حالة الاستيراد، ثم استيراد اجتماع (UUID يُرمَّز مرتين)', async () => {
        state.meetings = { 'm1==': meeting('m1=='), '/slashy//uuid': meeting('/slashy//uuid', { topic: 'لقاء عام', duration: 30 }) };
        const list = await admin.get('/api/v1/zoom/recordings?from=2026-11-15&to=2026-12-02');
        const byUuid = Object.fromEntries(list.data.meetings.map((m) => [m.uuid, m]));
        expect(byUuid['m1=='].status).toBe('done');
        expect(byUuid['/slashy//uuid']).toMatchObject({ status: null, parts: 2, has_transcript: true });
        const imp = await admin.post('/api/v1/zoom/import', { uuids: ['/slashy//uuid'] });
        expect(imp.data.rows[0]).toMatchObject({ queued: 2, skipped: false });
        expect(state.calls).toContain(`GET /v2/meetings/${encodeURIComponent(encodeURIComponent('/slashy//uuid'))}/recordings`);
        const item = one(S.db, 'SELECT * FROM items WHERE id = ?', imp.data.rows[0].item_id);
        expect(item).toMatchObject({ access_level: 'members', course_code: null }); // لا رمز مقرر ← منسوبو الجامعة
        await S.app.zoom.processQueue();
        expect(one(S.db, "SELECT COUNT(*) n FROM zoom_imports WHERE meeting_uuid = '/slashy//uuid' AND status = 'done'").n).toBe(2);
    });
    it('فترة أطول من 31 يوماً مرفوضة، والحالة والسجل متاحان', async () => {
        expect((await admin.get('/api/v1/zoom/recordings?from=2026-01-01&to=2026-12-01')).status).toBe(422);
        const st = await admin.get('/api/v1/zoom/status');
        expect(st.data).toMatchObject({ configured: true, oauth: true, webhook: true, rules_ok: true });
        expect(st.data.counts.done).toBeGreaterThanOrEqual(5);
        const log = await admin.get('/api/v1/zoom/imports');
        expect(log.data.rows[0]).toHaveProperty('asset_state');
    });
    it('مفاتيح خاطئة تظهر رسالة Zoom', async () => {
        const id = one(S.db, "SELECT id FROM integrations WHERE kind = 'zoom'").id;
        await admin.put(`/api/v1/integrations/${id}`, { config: { client_secret: 'wrong' } });
        const r = await admin.post(`/api/v1/integrations/${id}/test`);
        expect(r.data).toMatchObject({ ok: false, message: 'Invalid client_id or client_secret' });
        await admin.put(`/api/v1/integrations/${id}`, { config: { client_secret: 'csecret' } });
    });
    it('دون صلاحية لا استيراد', async () => {
        makeUser(S.app, 'student@ksu.edu.sa');
        const s = await login(S.base, 'student@ksu.edu.sa');
        expect((await s.post('/api/v1/zoom/import', { uuids: ['x'] })).status).toBe(403);
        expect((await client(S.base).get('/api/v1/zoom/status')).status).toBe(401);
    });
});

describe('قراءة نص Zoom', () => {
    it('WebVTT بأرقام ومتحدثين', () => {
        expect(parseVtt(VTT)).toEqual([{ start: 1, end: 3.5, text: 'د. سارة: مرحباً بكم في محاضرة الفيزياء الفلكية' }, { start: 4, end: 6, text: 'د. سارة: نبدأ بالثقوب السوداء' }]);
    });
});

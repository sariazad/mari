// مرئي — اختبارات التكاملات بخوادم وهمية محلية: مفاتيح API، Webhooks موقّعة، الهوية الموحدة OIDC (توقيع RS256 حقيقي)،
// الذكاء الاصطناعي (اقتراح الوصف + التفريغ الصوتي ← ترجمة مصاحبة وبحث في الكلام)، موجز التقويم، وإخفاء الأسرار.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, client, login, makeUser, one, run } from './helpers.js';
import { ldapEscape, coursesFromGroups, toVtt } from '../server/services/integrations.js';
import { openDb } from '../server/db.js';

/** خادم HTTP وهمي يسجّل الطلبات ويرد حسب المسار. */
function mock(handler) {
    const calls = [];
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = Buffer.concat(chunks);
        calls.push({ method: req.method, url: req.url, headers: req.headers, body });
        const out = await handler(req, body, calls);
        res.writeHead(out?.status || 200, { 'Content-Type': 'application/json', ...(out?.headers || {}) });
        res.end(typeof out?.body === 'string' ? out.body : JSON.stringify(out?.body ?? {}));
    });
    return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, calls, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}
const waitFor = async (fn, ms = 5000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); } };

let S, admin, editor, archivist, logs;
let lectures;
beforeAll(async () => {
    logs = [];
    S = await startServer({ log: (o) => logs.push(o) });
    lectures = one(S.db, "SELECT id FROM collections WHERE slug = 'lectures'").id;
    makeUser(S.app, 'admin@ksu.edu.sa', 'super_admin');
    makeUser(S.app, 'editor@ksu.edu.sa', 'editor');
    makeUser(S.app, 'archivist@ksu.edu.sa', 'archivist');
    [admin, editor, archivist] = await Promise.all(['admin', 'editor', 'archivist'].map((u) => login(S.base, `${u}@ksu.edu.sa`)));
});
afterAll(() => S.close());

const addIntegration = async (kind, config, name = kind) => {
    const r = await admin.post('/api/v1/integrations', { kind, name, config });
    expect(r.status).toBe(200);
    return r.data;
};
const newItem = async (body = {}) => (await admin.post('/api/v1/items', { collection_id: lectures, title_ar: 'محاضرة', ...body })).data;
const publish = async (id, access = { access_level: 'public' }) => {
    await admin.put(`/api/v1/items/${id}`, access);
    for (const to of ['in_review', 'approved', 'published']) expect((await admin.post(`/api/v1/items/${id}/workflow`, { to })).status).toBe(200);
};

describe('إدارة التكاملات', () => {
    it('للمدير فقط افتراضياً', async () => {
        expect((await editor.get('/api/v1/integrations')).status).toBe(403);
        expect((await admin.get('/api/v1/integrations')).data.kinds).toContain('ai');
    });
    it('الأسرار مشفّرة ولا تُعاد، والقيمة المخفية عند الحفظ لا تمسح السر', async () => {
        const it = await addIntegration('smtp', { host: 'smtp.example', port: '587', user: 'u', password: 'S3cret!' });
        expect(it.config.password).toBe('••••••');
        expect(JSON.stringify(one(S.db, 'SELECT config_enc FROM integrations WHERE id = ?', it.id))).not.toContain('S3cret');
        await admin.put(`/api/v1/integrations/${it.id}`, { config: { password: '••••••', host: 'smtp2.example' } });
        const cfg = S.app.integrations.decode(one(S.db, 'SELECT * FROM integrations WHERE id = ?', it.id));
        expect(cfg).toMatchObject({ password: 'S3cret!', host: 'smtp2.example' });
        expect((await admin.post('/api/v1/integrations', { kind: 'smtp', config: {} })).status).toBe(409); // تكامل واحد لكل نوع (عدا Webhooks)
        await admin.del(`/api/v1/integrations/${it.id}`);
    });
    it('يرفض الروابط غير الصالحة', async () => {
        const r = await admin.post('/api/v1/integrations', { kind: 'webhook', config: { url: 'javascript:alert(1)' } });
        expect(r.data.errors[0]).toEqual({ field: 'url', code: 'url' });
    });
    it('طرق الدخول تعكس التكاملات المفعّلة', async () => {
        expect((await client(S.base).get('/api/v1/auth/methods')).data).toMatchObject({ ldap: false, oidc: false });
    });
});

describe('مفاتيح API', () => {
    it('مفتاح بدور «أخصائي أرشفة» يعمل بلا كوكي ولا CSRF، ويُلغى فوراً', async () => {
        const role = one(S.db, "SELECT id FROM roles WHERE key = 'archivist'").id;
        const k = await admin.post('/api/v1/api-keys', { name: 'HARMAN ingest', role_id: role });
        expect(k.data.key).toMatch(/^mrk_/);
        const H = { 'X-API-Key': k.data.key, 'Content-Type': 'application/json' };
        let r = await fetch(`${S.base}/api/v1/items`, { method: 'POST', headers: H, body: JSON.stringify({ collection_id: lectures, title_ar: 'من HARMAN' }) });
        expect(r.status).toBe(200);
        const item = await r.json();
        r = await fetch(`${S.base}/api/v1/items/${item.id}/workflow`, { method: 'POST', headers: H, body: JSON.stringify({ to: 'in_review' }) });
        expect(r.status).toBe(200);
        r = await fetch(`${S.base}/api/v1/items/${item.id}/workflow`, { method: 'POST', headers: H, body: JSON.stringify({ to: 'approved' }) });
        expect(r.status).toBe(403); // صلاحيات الدور لا أكثر
        expect(one(S.db, "SELECT actor FROM audit_log WHERE action = 'items.create' ORDER BY id DESC LIMIT 1").actor).toBe('api:HARMAN ingest');
        // رفع tus بالمفتاح نفسه
        const meta = `filename ${Buffer.from('a.mp4').toString('base64')},item ${Buffer.from(String(item.id)).toString('base64')}`;
        r = await fetch(`${S.base}/api/v1/tus`, { method: 'POST', headers: { 'X-API-Key': k.data.key, 'Tus-Resumable': '1.0.0', 'Upload-Length': '4', 'Upload-Metadata': meta } });
        expect(r.status).toBe(201);
        expect((await fetch(S.base + r.headers.get('location'), { method: 'HEAD', headers: { 'Tus-Resumable': '1.0.0', cookie: admin.cookie } })).status).toBe(403);
        expect(one(S.db, 'SELECT last_used FROM api_keys WHERE id = ?', k.data.id).last_used).toBeTruthy();
        await admin.del(`/api/v1/api-keys/${k.data.id}`);
        expect((await fetch(`${S.base}/api/v1/items`, { headers: H })).status).toBe(401);
        expect((await fetch(`${S.base}/api/v1/items`, { headers: { 'X-API-Key': 'mrk_wrong' } })).status).toBe(401);
    });
    it('لا يُنشأ مفتاح بصلاحيات مدير النظام', async () => {
        const role = one(S.db, "SELECT id FROM roles WHERE key = 'super_admin'").id;
        expect((await admin.post('/api/v1/api-keys', { name: 'x', role_id: role })).status).toBe(422);
    });
});

describe('Webhooks', () => {
    let hook, wh;
    beforeAll(async () => {
        hook = await mock(() => ({ status: 200 }));
        wh = await addIntegration('webhook', { url: `${hook.url}/mari`, events: ['item.published', 'item.workflow'] }, 'LMS');
    });
    afterAll(() => hook.close());

    it('أحداث النشر تصل موقّعة بـ HMAC، والأحداث غير المختارة لا تُرسل', async () => {
        expect(wh.config.secret).toBe('••••••');
        const it = await newItem({ title_ar: 'محاضرة منشورة للنظام' });
        await publish(it.id);
        const calls = await waitFor(() => (hook.calls.length >= 4 ? hook.calls : null));
        const events = calls.map((c) => c.headers['x-mari-event']);
        expect(events.filter((e) => e === 'item.workflow')).toHaveLength(3);
        expect(events).toContain('item.published');
        expect(events).not.toContain('item.created');
        const secret = S.app.integrations.decode(one(S.db, 'SELECT * FROM integrations WHERE id = ?', wh.id)).secret;
        const pub = calls.find((c) => c.headers['x-mari-event'] === 'item.published');
        expect(pub.headers['x-mari-signature']).toBe(`sha256=${crypto.createHmac('sha256', secret).update(pub.body).digest('hex')}`);
        const payload = JSON.parse(pub.body);
        expect(payload.data).toMatchObject({ id: it.id, uid: it.uid, access_level: 'public', url: `http://localhost/v/${it.uid}` });
    });
    it('الفشل يُعاد لاحقاً، ثم يظهر في السجل', async () => {
        const bad = await mock(() => ({ status: 500 }));
        const b = await addIntegration('webhook', { url: bad.url, events: ['item.created'] }, 'down');
        await newItem({ title_ar: 'سجل' });
        const d = await waitFor(() => one(S.db, "SELECT * FROM webhook_deliveries WHERE integration_id = ? AND attempts > 0", b.id));
        expect(d).toMatchObject({ status: 'pending', last_status: 500 });
        expect(d.next_at).toBeGreaterThan(Date.now() + 30_000);
        const lg = await admin.get(`/api/v1/integrations/${b.id}/logs`);
        expect(lg.data.deliveries[0].event).toBe('item.created');
        const test = await admin.post(`/api/v1/integrations/${b.id}/test`);
        expect(test.data).toMatchObject({ ok: false, message: 'HTTP 500' });
        bad.close();
    });
});

describe('الهوية الموحدة OIDC', () => {
    let idp, key, jwk;
    const sign = (claims, k = key) => {
        const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url');
        const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
        return `${h}.${p}.${crypto.sign('sha256', Buffer.from(`${h}.${p}`), k).toString('base64url')}`;
    };
    let claimsFor = () => ({});
    beforeAll(async () => {
        ({ privateKey: key } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }));
        jwk = { ...crypto.createPublicKey(key).export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
        idp = await mock((req, body) => {
            const base = `http://127.0.0.1:${idp.server.address().port}`;
            if (req.url.endsWith('/.well-known/openid-configuration')) return { body: { issuer: base, authorization_endpoint: `${base}/auth`, token_endpoint: `${base}/token`, jwks_uri: `${base}/jwks` } };
            if (req.url === '/jwks') return { body: { keys: [jwk] } };
            if (req.url === '/token') {
                const f = new URLSearchParams(body.toString());
                expect(f.get('code_verifier')).toBeTruthy();
                return { body: { id_token: sign({ iss: base, aud: 'mari', exp: Math.floor(Date.now() / 1000) + 300, ...claimsFor(f.get('code')) }) } };
            }
            return { status: 404 };
        });
        await addIntegration('oidc', { issuer: idp.url, client_id: 'mari', client_secret: 'x', default_role: 'member', courses_claim: 'courses', label: 'KSU SSO' });
    });
    afterAll(() => idp.close());

    const start = async (next = '') => {
        const r = await fetch(`${S.base}/auth/oidc/start${next ? `?next=${encodeURIComponent(next)}` : ''}`, { redirect: 'manual' });
        expect(r.status).toBe(302);
        const u = new URL(r.headers.get('location'));
        expect(u.searchParams.get('code_challenge_method')).toBe('S256');
        return { state: u.searchParams.get('state'), nonce: u.searchParams.get('nonce') };
    };

    it('دخول كامل: حساب جديد بالدور الافتراضي ومقرراته، ثم العودة للصفحة المطلوبة', async () => {
        expect((await client(S.base).get('/api/v1/auth/methods')).data).toMatchObject({ oidc: true, oidc_label: 'KSU SSO' });
        const { state, nonce } = await start('/v/abc');
        claimsFor = () => ({ nonce, email: 'Student@KSU.edu.sa', name: 'طالب تجريبي', preferred_username: 's1', courses: ['PHYS101', 'MATH201'] });
        const cb = await fetch(`${S.base}/auth/oidc/callback?code=c1&state=${state}`, { redirect: 'manual' });
        expect(cb.headers.get('location')).toBe('/v/abc');
        const c = client(S.base);
        c.cookie = cb.headers.get('set-cookie').split(';')[0];
        const me = await c.get('/api/v1/me');
        expect(me.data).toMatchObject({ email: 'student@ksu.edu.sa', source: 'oidc', staff: false });
        const uid = me.data.id;
        expect(one(S.db, "SELECT COUNT(*) n FROM course_members WHERE user_id = ? AND source = 'oidc'", uid).n).toBe(2);
        // الحالة تُستخدم مرة واحدة
        expect((await fetch(`${S.base}/auth/oidc/callback?code=c1&state=${state}`, { redirect: 'manual' })).headers.get('location')).toBe('/login?error=bad_state');
    });
    it('رمز بنوع جمهور خاطئ أو nonce مختلف أو توقيع آخر مرفوض', async () => {
        for (const bad of [(n) => ({ nonce: n, email: 'x@ksu.edu.sa', aud: 'other' }), () => ({ nonce: 'wrong', email: 'x@ksu.edu.sa' })]) {
            const { state, nonce } = await start();
            claimsFor = () => bad(nonce);
            const cb = await fetch(`${S.base}/auth/oidc/callback?code=c&state=${state}`, { redirect: 'manual' });
            expect(cb.headers.get('location')).toBe('/login?error=sso_failed');
        }
        const { privateKey: other } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
        const { state, nonce } = await start();
        const keep = key;
        key = other;
        claimsFor = () => ({ nonce, email: 'y@ksu.edu.sa' });
        const cb = await fetch(`${S.base}/auth/oidc/callback?code=c&state=${state}`, { redirect: 'manual' });
        key = keep;
        expect(cb.headers.get('location')).toBe('/login?error=sso_failed');
        expect(one(S.db, "SELECT id FROM users WHERE email IN ('x@ksu.edu.sa','y@ksu.edu.sa')")).toBeFalsy();
    });
});

describe('الذكاء الاصطناعي', () => {
    const ffmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
    let ai, item, asset;
    beforeAll(async () => {
        ai = await mock((req, body) => {
            if (req.url === '/v1/models') return { body: { data: [{ id: 'llm' }, { id: 'whisper' }] } };
            if (req.url === '/v1/chat/completions') {
                const prompt = JSON.parse(body).messages[0].content;
                expect(prompt).toContain('الجامعة والفضاء');
                return { body: { choices: [{ message: { content: '```json\n{"description_ar":"محاضرة عامة عن علوم الفضاء.","description_en":"A public lecture on space science.","keywords":["الفضاء","فلك"]}\n```' } }] } };
            }
            if (req.url === '/v1/audio/transcriptions') {
                expect(body.toString('latin1')).toContain('name="model"');
                return { body: { text: 'مرحبا بكم في محاضرة المجرات البعيدة', duration: 4, segments: [{ start: 0.2, end: 1.9, text: 'مرحبا بكم' }, { start: 2, end: 3.8, text: 'في محاضرة المجرات البعيدة' }] } };
            }
            return { status: 404 };
        });
        await addIntegration('ai', { provider: 'openai_compatible', base_url: `${ai.url}/v1`, model: 'llm', transcribe_model: 'whisper', transcribe_language: 'ar' });
        item = await newItem({ title_ar: 'الجامعة والفضاء' });
    });
    afterAll(() => ai.close());

    it('اختبار الاتصال يسرد النماذج', async () => {
        const row = one(S.db, "SELECT id FROM integrations WHERE kind = 'ai'");
        expect((await admin.post(`/api/v1/integrations/${row.id}/test`)).data).toMatchObject({ ok: true, message: 'connected (2 models)' });
        expect((await archivist.get('/api/v1/ai/status')).data).toEqual({ suggest: true, transcribe: true });
    });
    it('اقتراح الوصف يُعاد للمراجعة ولا يُحفظ', async () => {
        const r = await archivist.post(`/api/v1/items/${item.id}/ai/suggest`);
        expect(r.data).toEqual({ description_ar: 'محاضرة عامة عن علوم الفضاء.', description_en: 'A public lecture on space science.', keywords: ['الفضاء', 'فلك'] });
        expect(one(S.db, 'SELECT description_ar FROM items WHERE id = ?', item.id).description_ar).toBeNull();
    });
    it.skipIf(!ffmpeg)('التفريغ الصوتي: ترجمة مصاحبة WebVTT، والكلام يصبح قابلاً للبحث', async () => {
        const uid = 'asrasset000001';
        const src = S.app.paths.original(uid, 'mp4');
        fs.mkdirSync(path.dirname(src), { recursive: true });
        execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=4', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', src]);
        asset = Number(run(S.db, "INSERT INTO assets (uid, item_id, ext, state, has_audio, duration, playable_at, ready_at, label) VALUES (?, ?, 'mp4', 'ready', 1, 4, ?, ?, 'المحاضرة')", uid, item.id, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
        const r = await archivist.post(`/api/v1/assets/${asset}/transcribe`);
        expect(r.data.transcript_state).toBe('queued');
        S.app.cfg.noWorkers = false;
        await S.app.pipeline.drain(60_000);
        S.app.cfg.noWorkers = true;
        const a = one(S.db, 'SELECT * FROM assets WHERE id = ?', asset);
        expect(a.transcript_state).toBe('done');
        expect(a.state).toBe('ready');
        const vtt = fs.readFileSync(path.join(S.app.paths.renditionsDir(uid), a.captions), 'utf8');
        expect(vtt).toContain('00:00:02.000 --> 00:00:03.800');
        expect(vtt).toContain('في محاضرة المجرات البعيدة');
        await publish(item.id);
        const found = await client(S.base).get(`/api/public/search?q=${encodeURIComponent('المجرات البعيده')}`);
        expect(found.data.rows.map((x) => x.uid)).toContain(item.uid);
        const pub = await client(S.base).get(`/api/public/items/${item.uid}`);
        const cap = await fetch(S.base + pub.data.parts[0].media.captions);
        expect(cap.headers.get('content-type')).toContain('text/vtt');
        expect(await cap.text()).toMatch(/^WEBVTT/);
    });
    it('دون مزوّد مضبوط: رسالة واضحة', async () => {
        run(S.db, "UPDATE integrations SET enabled = 0 WHERE kind = 'ai'");
        expect((await archivist.post(`/api/v1/items/${item.id}/ai/suggest`)).data.error).toBe('ai_off');
        run(S.db, "UPDATE integrations SET enabled = 1 WHERE kind = 'ai'");
    });
});

describe('التقويم والإشعارات', () => {
    it('موجز ICS برمز سري لمواعيد النشر المجدولة', async () => {
        const cal = await addIntegration('calendar', {});
        const token = S.app.integrations.decode(one(S.db, 'SELECT * FROM integrations WHERE id = ?', cal.id)).feed_token;
        const it = await newItem({ title_ar: 'حفل مجدول', published_at: new Date(Date.now() + 86400_000).toISOString() });
        await admin.post(`/api/v1/items/${it.id}/workflow`, { to: 'in_review' });
        await admin.post(`/api/v1/items/${it.id}/workflow`, { to: 'approved' });
        const r = await fetch(`${S.base}/api/public/calendar/${token}.ics`);
        expect(r.headers.get('content-type')).toContain('text/calendar');
        const body = await r.text();
        expect(body).toContain('BEGIN:VCALENDAR');
        expect(body).toContain('حفل مجدول');
        expect((await fetch(`${S.base}/api/public/calendar/wrong.ics`)).status).toBe(404);
    });
    it('طلب المراجعة يُشعر من يملك الاعتماد (يُسجَّل حين لا يوجد SMTP)', async () => {
        logs.length = 0;
        const it = await newItem({ title_ar: 'بانتظار المحرر' });
        await archivist.post(`/api/v1/items/${it.id}/workflow`, { to: 'in_review' });
        const mails = await waitFor(() => { const m = logs.filter((l) => l.msg === 'mail.logged'); return m.length >= 2 ? m : null; });
        expect(mails.map((m) => m.to)).toEqual(expect.arrayContaining(['ad•••@ksu.edu.sa', 'ed•••@ksu.edu.sa']));
        expect(mails.every((m) => m.subject.includes('بانتظار المحرر'))).toBe(true);
    });
});

describe('أدوات مساعدة وترقية القاعدة', () => {
    it('هروب فلاتر LDAP واستخراج المقررات من المجموعات', () => {
        expect(ldapEscape('a*)(uid=*')).toBe('a\\2a\\29\\28uid=\\2a');
        expect(coursesFromGroups(['CN=COURSE-phys101,OU=Groups,DC=ksu', 'CN=Staff,DC=ksu'], '^CN=COURSE-([A-Z]+\\d+)')).toEqual(['PHYS101']);
        expect(coursesFromGroups(['x'], '(')).toBeUndefined();
    });
    it('ترجمة WebVTT', () => {
        expect(toVtt([{ start: 3661.5, end: 3662, text: 'a --> b' }])).toBe('WEBVTT\n\n1\n01:01:01.500 --> 01:01:02.000\na → b\n');
    });
    it('قاعدة قديمة تُرقّى: أعمدة جديدة ونوع مهمة التفريغ', () => {
        const file = path.join(S.dir, 'old.sqlite');
        const old = openDb(file);
        old.exec("DROP TABLE jobs; CREATE TABLE jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL CHECK (type IN ('probe','transcode','package','enrich')), asset_id INTEGER NOT NULL, payload TEXT NOT NULL DEFAULT '{}', state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 2, run_after INTEGER NOT NULL DEFAULT 0, started_at TEXT, finished_at TEXT, error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))); INSERT INTO jobs (type, asset_id) VALUES ('probe', 1);");
        old.close();
        const db = openDb(file);
        expect(db.prepare('SELECT COUNT(*) n FROM jobs').get().n).toBe(1);
        expect(() => db.prepare("INSERT INTO jobs (type, asset_id) VALUES ('transcribe', 1)").run()).not.toThrow();
        db.close();
    });
});

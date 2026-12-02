// مرئي — اختبارات تكامل الـ API على خادم حقيقي: الأمن، سياسة الوصول، سير العمل والنطاق، الحقول المخصصة،
// البحث العربي، روابط المشاركة، الرفع القابل للاستئناف (tus)، تقديم الوسائط الموقّعة، وسجل التدقيق.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { WebSocket } from 'ws';
import { startServer, client, login, makeUser, PASS, one, run } from './helpers.js';

let S, admin, editor, archivist, scoped, member, outsider;
let film, lectures, events;

beforeAll(async () => {
    S = await startServer();
    const db = S.db;
    film = one(db, "SELECT id FROM collections WHERE slug = 'film-library'").id;
    lectures = one(db, "SELECT id FROM collections WHERE slug = 'lectures'").id;
    events = one(db, "SELECT id FROM collections WHERE slug = 'events'").id;
    makeUser(S.app, 'admin@ksu.edu.sa', 'super_admin');
    makeUser(S.app, 'editor@ksu.edu.sa', 'editor');
    makeUser(S.app, 'archivist@ksu.edu.sa', 'archivist');
    makeUser(S.app, 'scoped@ksu.edu.sa', 'archivist', lectures);
    makeUser(S.app, 'student@ksu.edu.sa');
    makeUser(S.app, 'outsider@ksu.edu.sa');
    [admin, editor, archivist, scoped, member, outsider] = await Promise.all(['admin', 'editor', 'archivist', 'scoped', 'student', 'outsider'].map((u) => login(S.base, `${u}@ksu.edu.sa`)));
});
afterAll(() => S.close());

const newItem = async (c, body) => {
    const r = await c.post('/api/v1/items', { collection_id: lectures, title_ar: 'محاضرة', ...body });
    if (r.status !== 200) throw new Error(JSON.stringify(r.data));
    return r.data;
};
const publish = async (id, access = {}) => {
    if (Object.keys(access).length) await admin.put(`/api/v1/items/${id}`, access);
    for (const to of ['in_review', 'approved', 'published']) expect((await admin.post(`/api/v1/items/${id}/workflow`, { to })).status).toBe(200);
};

describe('المصادقة والأمن', () => {
    it('يرفض الطلبات دون دخول', async () => {
        expect((await client(S.base).get('/api/v1/items')).status).toBe(401);
    });
    it('حماية CSRF: الطلبات المعدِّلة تتطلب الترويسة', async () => {
        const r = await admin.post('/api/v1/items', { collection_id: film, title_ar: 'x' }, { 'x-requested-with': '' });
        expect(r.status).toBe(403);
        expect(r.data.error).toBe('csrf');
    });
    it('قفل الحساب بعد 5 محاولات فاشلة، وفكّه من المدير', async () => {
        const id = makeUser(S.app, 'lock@ksu.edu.sa');
        const c = client(S.base);
        for (let i = 0; i < 5; i++) expect((await c.post('/api/v1/auth/login', { login: 'lock@ksu.edu.sa', password: 'wrong' })).status).toBe(401);
        expect((await c.post('/api/v1/auth/login', { login: 'lock@ksu.edu.sa', password: PASS })).status).toBe(423);
        expect((await admin.post(`/api/v1/users/${id}/unlock`)).status).toBe(200);
        expect((await c.post('/api/v1/auth/login', { login: 'lock@ksu.edu.sa', password: PASS })).status).toBe(200);
    });
    it('ترويسات الأمان تسمح بتشغيل HLS (blob) فقط من نفس الأصل', async () => {
        const csp = (await client(S.base).get('/healthz')).headers.get('content-security-policy');
        expect(csp).toContain("default-src 'self'");
        expect(csp).toContain("media-src 'self' blob:");
        expect(csp).toContain("worker-src 'self' blob:");
    });
    it('المنسوب بلا دور ليس من الفريق ولا يصل للوحة التحكم', async () => {
        const me = await member.get('/api/v1/me');
        expect(me.data.staff).toBe(false);
        expect((await member.get('/api/v1/items')).status).toBe(403);
        expect((await member.get('/api/v1/dashboard')).status).toBe(403);
    });
    it('تغيير كلمة المرور بكلمة خاطئة لا يُنهي الجلسة', async () => {
        const r = await member.post('/api/v1/auth/password', { current: 'nope', next: 'Another-Pass-2026!' });
        expect(r.data.error).toBe('bad_password');
        expect((await member.get('/api/v1/me')).status).toBe(200);
    });
    it('لا تكرار للدور نفسه بنطاق «الكل»', () => {
        const u = one(S.db, "SELECT id FROM users WHERE email = 'admin@ksu.edu.sa'").id;
        expect(() => run(S.db, "INSERT INTO user_roles (user_id, role_id, scope_type) VALUES (?, (SELECT id FROM roles WHERE key = 'super_admin'), 'all')", u)).toThrow();
    });
});

describe('سياسة الوصول في البوابة', () => {
    it('المواد العامة المنشورة تظهر للجميع، والمسودة لا تظهر', async () => {
        const anon = client(S.base);
        const home = await anon.get('/api/public/home');
        expect(home.status).toBe(200);
        expect(home.data.latest.length).toBeGreaterThan(0);
        const draft = await newItem(admin, { title_ar: 'مسودة سرية', access_level: 'public' });
        expect((await anon.get(`/api/public/items/${draft.uid}`)).status).toBe(401);
        expect((await member.get(`/api/public/items/${draft.uid}`)).status).toBe(403);
        // الفريق يعاين قبل النشر
        const preview = await admin.get(`/api/public/items/${draft.uid}`);
        expect(preview.status).toBe(200);
        expect(preview.data.workflow).toBe('draft');
        expect(preview.data.can_edit).toBe(true);
    });
    it('«منسوبو الجامعة»: يلزم الدخول، ويظهر في القوائم بعده فقط', async () => {
        const it = await newItem(admin, { title_ar: 'لقاء المنسوبين السنوي' });
        await publish(it.id, { access_level: 'members' });
        expect((await client(S.base).get(`/api/public/items/${it.uid}`)).status).toBe(401);
        expect((await member.get(`/api/public/items/${it.uid}`)).status).toBe(200);
        const q = encodeURIComponent('لقاء المنسوبين');
        expect((await client(S.base).get(`/api/public/search?q=${q}`)).data.total).toBe(0);
        expect((await member.get(`/api/public/search?q=${q}`)).data.total).toBe(1);
    });
    it('«طلاب مقرر»: المسجلون في المقرر فقط', async () => {
        const it = await newItem(admin, { title_ar: 'محاضرة الفيزياء 101', course_code: 'PHYS101' });
        await publish(it.id, { access_level: 'course' });
        expect((await member.get(`/api/public/items/${it.uid}`)).status).toBe(403);
        run(S.db, 'INSERT INTO course_members (course_code, user_id) VALUES (?, (SELECT id FROM users WHERE email = ?))', 'PHYS101', 'student@ksu.edu.sa');
        expect((await member.get(`/api/public/items/${it.uid}`)).status).toBe(200);
        expect((await outsider.get(`/api/public/items/${it.uid}`)).status).toBe(403);
    });
    it('«أشخاص محددون»: القائمة تُدار من صفحة السجل', async () => {
        const it = await newItem(admin, { title_ar: 'مقابلة خاصة' });
        await publish(it.id, { access_level: 'people' });
        expect((await member.get(`/api/public/items/${it.uid}`)).status).toBe(403);
        const sid = one(S.db, "SELECT id FROM users WHERE email = 'student@ksu.edu.sa'").id;
        expect((await editor.put(`/api/v1/items/${it.id}/people`, { user_ids: [sid] })).status).toBe(200);
        expect((await member.get(`/api/public/items/${it.uid}`)).status).toBe(200);
        expect((await outsider.get(`/api/public/items/${it.uid}`)).status).toBe(403);
    });
    it('رابط مشاركة: يفتح لحامله دون دخول، ويتوقف عند الإلغاء', async () => {
        const it = await newItem(admin, { title_ar: 'تسجيل لضيف' });
        await publish(it.id, { access_level: 'link' });
        expect((await archivist.post(`/api/v1/items/${it.id}/shares`, { expires_at: new Date(Date.now() + 86400_000).toISOString() })).status).toBe(403);
        const sh = await editor.post(`/api/v1/items/${it.id}/shares`, { label: 'ضيف', expires_at: new Date(Date.now() + 86400_000).toISOString() });
        expect(sh.status).toBe(200);
        const guest = client(S.base);
        expect((await guest.get(`/api/public/items/${it.uid}`)).status).toBe(401);
        const open = await guest.get(new URL(sh.data.url).pathname);
        expect(open.status).toBe(302);
        expect(open.headers.get('location')).toBe(`/v/${it.uid}`);
        expect((await guest.get(`/api/public/items/${it.uid}`)).status).toBe(200);
        // لا يظهر في القوائم ولا البحث
        expect((await guest.get(`/api/public/search?q=${encodeURIComponent('تسجيل لضيف')}`)).data.total).toBe(0);
        expect((await editor.del(`/api/v1/shares/${sh.data.id}`)).status).toBe(200);
        expect((await guest.get(`/api/public/items/${it.uid}`)).status).toBe(401);
        const again = await client(S.base).get(new URL(sh.data.url).pathname);
        expect(again.headers.get('location')).toBe('/?share=expired');
    });
    it('نافذة النشر: مجدول للمستقبل أو منتهٍ لا يظهر', async () => {
        const it = await newItem(admin, { title_ar: 'مجدول' });
        await publish(it.id, { access_level: 'public', published_at: new Date(Date.now() + 3600_000).toISOString() });
        expect((await client(S.base).get(`/api/public/items/${it.uid}`)).status).toBe(401);
        await admin.put(`/api/v1/items/${it.id}`, { published_at: new Date(Date.now() - 7200_000).toISOString(), expires_at: new Date(Date.now() - 3600_000).toISOString() });
        expect((await client(S.base).get(`/api/public/items/${it.uid}`)).status).toBe(401);
        expect((await admin.put(`/api/v1/items/${it.id}`, { published_at: new Date().toISOString(), expires_at: new Date(Date.now() - 60_000).toISOString() })).data.errors[0]).toEqual({ field: 'expires_at', code: 'after_start' });
    });
});

describe('البحث العربي', () => {
    it('يتجاهل التشكيل ويوحّد التاء المربوطة والهمزات، ويطابق البادئة', async () => {
        const anon = client(S.base);
        for (const q of ['الدرعيه', 'الدِّرعيّة', 'افتتاح المدين']) {
            const r = await anon.get(`/api/public/search?q=${encodeURIComponent(q)}`);
            expect(r.data.rows.map((x) => x.catalog_number)).toContain('FL-0002');
        }
    });
    it('يبحث في قيم الحقول المخصصة', async () => {
        const it = await newItem(admin, { collection_id: film, title_ar: 'شريط بلا عنوان', custom: { tape_format: 'U-matic' } });
        await publish(it.id, { access_level: 'public' });
        const r = await client(S.base).get('/api/public/search?q=U-matic');
        expect(r.data.rows.map((x) => x.uid)).toContain(it.uid);
    });
});

describe('الفهرسة وسير العمل والنطاق', () => {
    it('الحقول المخصصة تُتحقق حسب تعريف المجموعة', async () => {
        const c = await admin.put(`/api/v1/collections/${events}`, { field_schema: [{ key: 'venue', label_ar: 'المكان', type: 'text', required: true }, { key: 'year', label_ar: 'السنة', type: 'year' }] });
        expect(c.status).toBe(200);
        const bad = await admin.post('/api/v1/items', { collection_id: events, title_ar: 'حفل', custom: { year: 'abc' } });
        expect(bad.status).toBe(422);
        expect(bad.data.errors).toEqual(expect.arrayContaining([{ field: 'custom.venue', code: 'required' }, { field: 'custom.year', code: 'number' }]));
        const ok = await admin.post('/api/v1/items', { collection_id: events, title_ar: 'حفل', custom: { venue: 'المسرح الكبير', year: 1999, junk: 1 } });
        expect(JSON.parse(ok.data.custom)).toEqual({ venue: 'المسرح الكبير', year: 1999 });
        const badSchema = await admin.put(`/api/v1/collections/${events}`, { field_schema: [{ key: 'Bad Key', label_ar: 'x' }] });
        expect(badSchema.status).toBe(422);
        expect(badSchema.data.errors[0].field).toBe('field_schema.0');
    });
    it('سير العمل: الأرشفة ترسل للمراجعة ولا تعتمد؛ المحرر يعتمد وينشر؛ لا قفز', async () => {
        const it = await newItem(archivist, {});
        expect(it.workflow).toBe('draft');
        expect((await archivist.post(`/api/v1/items/${it.id}/workflow`, { to: 'published' })).status).toBe(403);
        expect((await editor.post(`/api/v1/items/${it.id}/workflow`, { to: 'published' })).status).toBe(409);
        expect((await archivist.post(`/api/v1/items/${it.id}/workflow`, { to: 'in_review' })).status).toBe(200);
        expect((await archivist.post(`/api/v1/items/${it.id}/workflow`, { to: 'approved' })).status).toBe(403);
        expect((await editor.post(`/api/v1/items/${it.id}/workflow`, { to: 'approved' })).status).toBe(200);
        const pub = await editor.post(`/api/v1/items/${it.id}/workflow`, { to: 'published' });
        expect(pub.data.workflow).toBe('published');
        expect(pub.data.published_at).toBeTruthy();
    });
    it('النطاق: أخصائي مجموعة «المحاضرات» لا يرى غيرها', async () => {
        const list = await scoped.get('/api/v1/items?size=200');
        expect(list.status).toBe(200);
        expect(list.data.rows.every((r) => r.collection_id === lectures)).toBe(true);
        const filmItem = one(S.db, 'SELECT id FROM items WHERE collection_id = ?', film).id;
        expect((await scoped.get(`/api/v1/items/${filmItem}`)).status).toBe(403);
        expect((await scoped.post('/api/v1/items', { collection_id: film, title_ar: 'x' })).status).toBe(403);
        expect((await scoped.post('/api/v1/items', { collection_id: lectures, title_ar: 'محاضرة ضمن النطاق' })).status).toBe(200);
    });
    it('حذف مجموعة فيها سجلات مرفوض', async () => {
        expect((await admin.del(`/api/v1/collections/${film}`)).data.error).toBe('has_items');
    });
    it('لوحة المؤشرات ضمن النطاق', async () => {
        const d = await scoped.get('/api/v1/dashboard');
        expect(d.status).toBe(200);
        expect(d.data.collections.map((c) => c.id)).toEqual([lectures]);
        expect(d.data.items.total).toBe(one(S.db, 'SELECT COUNT(*) n FROM items WHERE collection_id = ?', lectures).n);
    });
    it('لوحة المؤشرات والبحث الشامل', async () => {
        const d = await admin.get('/api/v1/dashboard');
        expect(d.status).toBe(200);
        expect(d.data.items.total).toBeGreaterThan(4);
        expect(d.data.collections.length).toBe(3);
        const s = await admin.get(`/api/v1/search?q=${encodeURIComponent('FL-000')}`);
        expect(s.data.items.length).toBeGreaterThan(0);
    });
});

describe('الرفع القابل للاستئناف (tus)', () => {
    const meta = (o) => Object.entries(o).map(([k, v]) => `${k} ${Buffer.from(String(v)).toString('base64')}`).join(',');
    const H = (c, extra = {}) => ({ 'x-requested-with': 'mari', 'tus-resumable': '1.0.0', cookie: c.cookie, ...extra });

    it('رفع على جزأين مع الاستئناف، ثم ينشأ الملف ويُجدول للمعالجة', async () => {
        const it = await newItem(archivist, {});
        const data = Buffer.alloc(300_000, 7);
        let r = await fetch(`${S.base}/api/v1/tus`, { method: 'POST', headers: H(archivist, { 'upload-length': String(data.length), 'upload-metadata': meta({ filename: 'tape-01.mp4', item: it.id, label: 'الشريط 1' }) }) });
        expect(r.status).toBe(201);
        const loc = r.headers.get('location');
        r = await fetch(S.base + loc, { method: 'PATCH', headers: H(archivist, { 'upload-offset': '0', 'content-type': 'application/offset+octet-stream' }), body: data.subarray(0, 100_000) });
        expect(r.status).toBe(204);
        // مستخدم آخر لا يستأنف رفع غيره
        expect((await fetch(S.base + loc, { method: 'HEAD', headers: H(editor) })).status).toBe(403);
        r = await fetch(S.base + loc, { method: 'HEAD', headers: H(archivist) });
        expect(r.headers.get('upload-offset')).toBe('100000');
        // إزاحة خاطئة
        expect((await fetch(S.base + loc, { method: 'PATCH', headers: H(archivist, { 'upload-offset': '5', 'content-type': 'application/offset+octet-stream' }), body: data.subarray(5, 10) })).status).toBe(409);
        r = await fetch(S.base + loc, { method: 'PATCH', headers: H(archivist, { 'upload-offset': '100000', 'content-type': 'application/offset+octet-stream' }), body: data.subarray(100_000) });
        expect(r.status).toBe(204);
        expect(r.headers.get('upload-offset')).toBe(String(data.length));
        const files = await archivist.get(`/api/v1/items/${it.id}/files`);
        expect(files.data.rows).toHaveLength(1);
        expect(files.data.rows[0]).toMatchObject({ label: 'الشريط 1', original_name: 'tape-01.mp4', size: data.length });
        const a = one(S.db, 'SELECT * FROM assets WHERE item_id = ?', it.id);
        expect(a.state).toBe('uploaded');
        expect(fs.existsSync(S.app.paths.original(a.uid, 'mp4'))).toBe(true);
        expect(one(S.db, "SELECT COUNT(*) n FROM jobs WHERE asset_id = ? AND type = 'probe'", a.id).n).toBe(1);
        // لا يُحذف السجل وله ملفات
        expect((await admin.del(`/api/v1/items/${it.id}`)).data.error).toBe('has_files');
    });
    it('يرفض الامتدادات غير المدعومة ومن لا يملك التعديل', async () => {
        const it = await newItem(admin, {});
        expect((await fetch(`${S.base}/api/v1/tus`, { method: 'POST', headers: H(admin, { 'upload-length': '10', 'upload-metadata': meta({ filename: 'virus.exe', item: it.id }) }) })).status).toBe(415);
        expect((await fetch(`${S.base}/api/v1/tus`, { method: 'POST', headers: H(member, { 'upload-length': '10', 'upload-metadata': meta({ filename: 'a.mp4', item: it.id }) }) })).status).toBe(403);
        expect((await fetch(`${S.base}/api/v1/tus`, { method: 'POST', headers: H(admin, { 'upload-length': '10', 'upload-metadata': meta({ filename: 'a.mp4', item: it.id }), 'x-requested-with': '' }) })).status).toBe(403);
    });
});

describe('تقديم الوسائط الموقّعة', () => {
    const uid = 'testasset000001';
    beforeAll(() => {
        const dir = path.join(S.app.paths.renditionsDir(uid), 'cmaf');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'master.m3u8'), '#EXTM3U\n');
        fs.writeFileSync(path.join(dir, 'seg.m4s'), Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256)));
    });
    it('رابط صالح يخدم الملف مع دعم Range', async () => {
        const u = S.app.delivery.url(uid, 'cmaf/seg.m4s');
        let r = await fetch(S.base + u);
        expect(r.status).toBe(200);
        expect(r.headers.get('cache-control')).toContain('immutable');
        r = await fetch(S.base + u, { headers: { range: 'bytes=10-19' } });
        expect(r.status).toBe(206);
        expect(r.headers.get('content-range')).toBe('bytes 10-19/1000');
        expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
        r = await fetch(S.base + S.app.delivery.url(uid, 'cmaf/master.m3u8'));
        expect(r.headers.get('content-type')).toBe('application/vnd.apple.mpegurl');
        expect(r.headers.get('cache-control')).toBe('no-cache');
    });
    it('رمز مزوّر أو لملف آخر أو منتهٍ مرفوض، ولا خروج من المجلد', async () => {
        const u = S.app.delivery.url(uid, 'cmaf/seg.m4s');
        expect((await fetch(S.base + u.replace(/\/media\/[^/]+\//, '/media/AAAAAAAAAAAAAAAAAAAAAA/'))).status).toBe(403);
        expect((await fetch(S.base + u.replace(uid, 'otherasset00001'))).status).toBe(403);
        const old = Math.floor(Date.now() / 1000) - 10;
        const { mediaToken } = await import('../server/security.js');
        expect((await fetch(`${S.base}/media/${mediaToken(S.app.keys.media, uid, old)}/${old}/${uid}/cmaf/seg.m4s`))).toHaveProperty('status', 410);
        expect((await fetch(S.base + S.app.delivery.url(uid, 'cmaf/../../../../etc/passwd'))).status).toBeGreaterThanOrEqual(400);
        expect((await fetch(S.base + S.app.delivery.url(uid, 'cmaf/missing.m4s'))).status).toBe(404);
    });
});

describe('التحديث اللحظي وسجل التدقيق', () => {
    it('WebSocket يرفض غير المسجلين ويقيّد قنوات السجلات بالنطاق', async () => {
        const ws = (cookie) => new WebSocket(S.base.replace('http', 'ws') + '/ws', { headers: cookie ? { cookie, origin: S.base } : { origin: S.base } });
        const anon = ws();
        const code = await new Promise((r) => { anon.on('close', (c) => r(c)); anon.on('error', () => r('error')); anon.on('unexpected-response', (_, res) => r(res.statusCode)); });
        expect([401, 4001, 'error']).toContain(code);
        const filmItem = one(S.db, 'SELECT id FROM items WHERE collection_id = ?', film).id;
        const lecItem = one(S.db, 'SELECT id FROM items WHERE collection_id = ?', lectures).id;
        const s = ws(scoped.cookie);
        await new Promise((r) => s.on('open', r));
        s.send(JSON.stringify({ type: 'sub', channels: [`item:${filmItem}`, `item:${lecItem}`, 'pipeline', 'dashboard'] }));
        const sub = await new Promise((r) => s.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'subscribed') r(x.channels); }));
        expect(sub).toContain(`item:${lecItem}`);
        expect(sub).toContain('dashboard');
        expect(sub).not.toContain(`item:${filmItem}`);
        expect(sub).not.toContain('pipeline'); // القناة العامة تحمل ملفات كل المجموعات
        s.close();
    });
    it('السلسلة سليمة وكل العمليات مسجّلة، ولا يمكن التعديل', async () => {
        const v = await admin.get('/api/v1/audit/verify');
        expect(v.data.ok).toBe(true);
        const r = await admin.get('/api/v1/audit?action=items');
        expect(r.data.rows.some((x) => x.action === 'items.workflow')).toBe(true);
        expect(() => run(S.db, 'UPDATE audit_log SET actor = ? WHERE id = 1', 'x')).toThrow();
        expect(() => run(S.db, 'DELETE FROM audit_log WHERE id = 1')).toThrow();
        expect((await editor.get('/api/v1/audit')).status).toBe(200);
        expect((await archivist.get('/api/v1/audit')).status).toBe(403);
    });
    it('وثيقة OpenAPI', async () => {
        const r = await client(S.base).get('/api/openapi.json');
        expect(r.data.openapi).toMatch(/^3\./);
        expect(Object.keys(r.data.paths)).toEqual(expect.arrayContaining(['/api/v1/items/{id}/workflow', '/api/public/items/{uid}', '/api/v1/tus']));
    });
});

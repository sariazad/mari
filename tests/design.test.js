// مرئي — اختبارات المصطلحات القابلة للتخصيص، نصوص الواجهة المعدّلة، وتصميم صفحات القنوات والرئيسية.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, client, login, makeUser, one, run } from './helpers.js';
import { fillTerms, normalizeTerms, arDefinite } from '../shared/terms.js';
import { normalizeDesign, applyPreset, defaultDesign, designForAudit, parseDesign } from '../shared/page-design.js';
import ar from '../web/src/core/i18n/ar.js';

// صورة PNG صغيرة صالحة (1×1)
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('المصطلحات', () => {
    it('الافتراضي: قناة/فيديو مع الأفعال حسب الجنس', () => {
        const T = normalizeTerms(null);
        expect(T.preset).toBe('channels');
        expect(fillTerms(ar.nav.collections, T, 'ar')).toBe('القنوات');
        expect(fillTerms(ar.nav.items, T, 'ar')).toBe('الفيديوهات');
        expect(fillTerms(ar.item.delete_confirm, T, 'ar')).toBe('سيُحذف الفيديو نهائياً. هل تتابع؟');
        expect(fillTerms(ar.coll.delete_confirm, T, 'ar')).toBe('ستُحذف القناة. هل تتابع؟');
        expect(fillTerms(ar.coll.new, T, 'ar')).toBe('قناة جديدة');
        expect(fillTerms('{Items} · {the_coll}', T, 'en')).toBe('Videos · channel');
    });
    it('قالب «مجموعات/سجلات» يعيد الصيغ القديمة', () => {
        const T = normalizeTerms({ preset: 'collections' });
        expect(fillTerms(ar.items.new, T, 'ar')).toBe('سجل جديد');
        expect(fillTerms(ar.coll.new, T, 'ar')).toBe('مجموعة جديدة');
        expect(fillTerms(ar.errors.has_items, T, 'ar')).toBe('لا يمكن حذف مجموعة فيها سجلات');
    });
    it('مصطلحات خاصة: اشتقاق «ال» وتنظيف المدخلات وتجاهلها خارج «custom»', () => {
        const T = normalizeTerms({ preset: 'custom', coll: { ar: { one: 'منصة', many: 'منصات', gender: 'f' }, en: { one: 'hub', many: 'hubs' } }, item: { ar: { one: '<b>عرض{x}</b>', many: 'عروض', gender: 'm' } } });
        expect(T.coll.ar.the_many).toBe('المنصات');
        expect(T.item.ar.one).toBe('bعرضx/b');
        expect(T.item.en.one).toBe('video');
        expect(normalizeTerms({ preset: 'series', coll: { ar: { one: 'x' } } }).coll.ar.one).toBe('سلسلة');
        expect(arDefinite('المكتبة')).toBe('المكتبة');
    });
});

describe('مخطط التصميم', () => {
    it('يرفض القيم غير الصالحة ويكمل الأقسام', () => {
        const d = normalizeDesign({ layout: 'x', theme: { primary: 'red', radius: 99, font: 'Comic' }, background: { image: 'data:text/html;base64,AAAA' }, sections: [{ key: 'grid', on: true }, { key: 'grid' }, { key: 'evil' }], custom: { url: 'javascript:alert(1)' }, hero: { title_ar: '<script>' } });
        expect(d.layout).toBe('banner');
        expect(d.theme.primary).toBe('');
        expect(d.theme.radius).toBe(28);
        expect(d.theme.font).toBe('inherit');
        expect(d.background.image).toBeNull();
        expect(d.sections.map((s) => s.key)).toEqual(['about', 'featured', 'custom', 'grid']);
        expect(d.custom.url).toBe('');
        expect(d.hero.title_ar).toBe('script');
        expect(parseDesign('{broken', 'home').sections.map((s) => s.key)).toEqual(['hero', 'assigned', 'channels', 'featured', 'latest', 'custom']);
    });
    it('القالب يغيّر المظهر ويحفظ المحتوى', () => {
        const d = applyPreset({ ...defaultDesign(), hero: { title_ar: 'عنوان', cover: PNG } }, 'cinema');
        expect(d.preset).toBe('cinema');
        expect(d.theme.mode).toBe('dark');
        expect(d.cards.style).toBe('overlay');
        expect(d.hero.title_ar).toBe('عنوان');
        expect(d.hero.cover).toBe(PNG);
        expect(designForAudit(d).hero.cover).toMatch(/^\[image/);
    });
});

let S, admin, editor, archivist, anon, lectures, events;
beforeAll(async () => {
    S = await startServer();
    lectures = one(S.db, "SELECT id FROM collections WHERE slug = 'lectures'").id;
    events = one(S.db, "SELECT id FROM collections WHERE slug != 'lectures' ORDER BY id LIMIT 1").id;
    makeUser(S.app, 'admin@ksu.edu.sa', 'super_admin');
    makeUser(S.app, 'editor@ksu.edu.sa', 'editor', lectures);
    makeUser(S.app, 'archivist@ksu.edu.sa', 'archivist');
    [admin, editor, archivist] = await Promise.all(['admin', 'editor', 'archivist'].map((u) => login(S.base, `${u}@ksu.edu.sa`)));
    anon = client(S.base);
});
afterAll(() => S.close());

describe('الإعدادات: المصطلحات والنصوص', () => {
    it('الهوية العامة تحمل المصطلحات والنصوص المعدّلة', async () => {
        let r = await anon.get('/api/public/branding');
        expect(r.data.terms.coll.ar.one).toBe('قناة');
        r = await admin.put('/api/v1/settings/terms', { preset: 'library' });
        expect(r.status).toBe(200);
        expect(r.data.value.terms.item.ar.many).toBe('مواد');
        r = await admin.put('/api/v1/settings/labels', { ar: { 'nav.dashboard': 'الرئيسية', 'nav.items': '' }, en: { 'portal.hero': 'Our <b>archive</b>' } });
        expect(r.status).toBe(200);
        r = await anon.get('/api/public/branding');
        expect(r.data.labels.ar).toEqual({ 'nav.dashboard': 'الرئيسية' });
        expect(r.data.labels.en['portal.hero']).toBe('Our archive');
        expect(r.data.terms.preset).toBe('library');
    });
    it('يرفض المفاتيح غير الصالحة ومن لا يملك الصلاحية', async () => {
        expect((await admin.put('/api/v1/settings/labels', { ar: { 'bad key!': 'x' } })).status).toBe(422);
        expect((await editor.put('/api/v1/settings/terms', { preset: 'channels' })).status).toBe(403);
    });
    it('رسائل البريد تستخدم المصطلحات', async () => {
        await admin.put('/api/v1/settings/terms', { preset: 'channels' });
        const { fillTerms: f } = await import('../shared/terms.js');
        expect(f('{item?أُرسل|أُرسلت} {the_item}', S.app.terms(), 'ar')).toBe('أُرسل الفيديو');
    });
});

describe('تصميم صفحة القناة', () => {
    it('الحفظ والقراءة مع صلاحية النطاق', async () => {
        const uid = one(S.db, 'SELECT uid FROM items WHERE collection_id = ? LIMIT 1', lectures)?.uid;
        const otherUid = one(S.db, 'SELECT uid FROM items WHERE collection_id = ? LIMIT 1', events)?.uid;
        let r = await editor.get(`/api/v1/collections/${lectures}/design`);
        expect(r.status).toBe(200);
        expect(r.data.can_edit).toBe(true);
        expect(r.data.design.sections.length).toBe(4);
        r = await editor.put(`/api/v1/collections/${lectures}/design`, { design: { preset: 'academic', layout: 'split', theme: { primary: '#123456', mode: 'dark' }, hero: { cover: PNG, logo: PNG }, featured: { uid: otherUid || 'zzzzzz' }, sections: [{ key: 'featured', on: true }, { key: 'grid', on: true }] } });
        expect(r.status).toBe(200);
        expect(r.data.design.featured.uid).toBe('');
        if (uid) { r = await editor.put(`/api/v1/collections/${lectures}/design`, { design: { ...r.data.design, featured: { uid } } }); expect(r.data.design.featured.uid).toBe(uid); }
        expect((await editor.put(`/api/v1/collections/${events}/design`, { design: {} })).status).toBe(403);
        expect((await archivist.put(`/api/v1/collections/${lectures}/design`, { design: {} })).status).toBe(403);
        const audit = one(S.db, "SELECT after FROM audit_log WHERE action = 'collections.design' ORDER BY id DESC LIMIT 1");
        expect(audit.after).toContain('[image');
        expect(audit.after).not.toContain('base64');
    });
    it('البوابة: التصميم بروابط صور قابلة للتخزين المؤقت، والقالب على صفحة المشاهدة', async () => {
        const slug = one(S.db, 'SELECT slug FROM collections WHERE id = ?', lectures).slug;
        const r = await anon.get(`/api/public/collections/${slug}`);
        expect(r.status).toBe(200);
        expect(r.data.design.layout).toBe('split');
        expect(r.data.design.hero.cover).toMatch(new RegExp(`^/api/public/design-image/c${lectures}/cover\\?v=[0-9a-f]{10}$`));
        expect(JSON.stringify(r.data)).not.toContain('base64');
        const img = await anon.get(r.data.design.hero.cover);
        expect(img.status).toBe(200);
        expect(img.headers.get('content-type')).toBe('image/png');
        expect(img.headers.get('cache-control')).toContain('immutable');
        expect((await anon.get(`/api/public/design-image/c${lectures}/bg`)).status).toBe(404);
        expect((await anon.get('/api/public/design-image/../etc/cover')).status).toBe(404);
        const pub = one(S.db, "SELECT uid FROM items WHERE collection_id = ? AND workflow = 'published' AND access_level = 'public' LIMIT 1", lectures);
        if (pub) {
            const w = await anon.get(`/api/public/items/${pub.uid}`);
            expect(w.data.collection.theme).toMatchObject({ primary: '#123456', mode: 'dark' });
        }
    });
    it('القناة المخفية تظهر للفريق فقط (للمعاينة)', async () => {
        run(S.db, 'UPDATE collections SET listed = 0 WHERE id = ?', events);
        const slug = one(S.db, 'SELECT slug FROM collections WHERE id = ?', events).slug;
        expect((await anon.get(`/api/public/collections/${slug}`)).status).toBe(404);
        expect((await admin.get(`/api/public/collections/${slug}`)).status).toBe(200);
        run(S.db, 'UPDATE collections SET listed = 1 WHERE id = ?', events);
    });
});

describe('تصميم الصفحة الرئيسية', () => {
    it('يُحفظ ويظهر في /api/public/home مع ألوان كل قناة', async () => {
        let r = await admin.put('/api/v1/settings/home_design', { preset: 'vivid', channels: { style: 'covers' }, grid: { page_size: 12, sort: 'oldest' }, background: { kind: 'image', image: PNG } });
        expect(r.status).toBe(200);
        r = await anon.get('/api/public/home');
        expect(r.data.design.preset).toBe('vivid');
        expect(r.data.design.channels.style).toBe('covers');
        expect(r.data.design.background.image).toMatch(/^\/api\/public\/design-image\/home\/bg\?v=/);
        expect(r.data.latest.length).toBeLessThanOrEqual(12);
        const ch = r.data.collections.find((c) => c.id === lectures);
        expect(ch.theme.primary).toBe('#123456');
        expect(ch.cover).toMatch(/design-image/);
        expect((await anon.get('/api/public/design-image/home/bg')).status).toBe(200);
        r = await admin.get('/api/v1/settings');
        expect(r.data.home_design.preset).toBe('vivid');
        expect(r.data.terms.preset).toBe('channels');
    });
});

// مرئي — البوابة العامة: الصفحة الرئيسية، المجموعات، صفحة المشاهدة، البحث العربي، وروابط المشاركة.
// الوصول: عام · منسوبو الجامعة · مقرر · أشخاص محددون · رابط مشاركة. المسودات والمجدولة والمنتهية لا تظهر إلا للفريق.
import { one, all, run } from '../db.js';
import { fail, cookies } from '../http.js';
import { sha256 } from '../security.js';
import { ftsQuery } from '../../shared/arabic.js';

const SHARE_COOKIE = 'mr_share';

export function makePortal(app) {
    const { db } = app;

    const live = (alias = 'i') => `${alias}.workflow = 'published' AND (${alias}.published_at IS NULL OR ${alias}.published_at <= ?) AND (${alias}.expires_at IS NULL OR ${alias}.expires_at > ?)`;
    const nowArgs = () => { const n = new Date().toISOString(); return [n, n]; };
    const listableLevels = (ctx) => (ctx.actor ? ['public', 'members'] : ['public']);
    // ما أُسند للمستخدم: فيديو بعينه (أشخاص محددون)، مقرر هو فيه، أو قناة كاملة أُسندت له
    const mineSql = (alias) => `((${alias}.access_level = 'people' AND EXISTS (SELECT 1 FROM item_people ip WHERE ip.item_id = ${alias}.id AND ip.user_id = ?))
        OR (${alias}.access_level = 'course' AND ${alias}.course_code IS NOT NULL AND EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_code = ${alias}.course_code AND cm.user_id = ?))
        OR EXISTS (SELECT 1 FROM collection_people cp WHERE cp.collection_id = ${alias}.collection_id AND cp.user_id = ?))`;

    /**
     * شرط ما يظهر في القوائم والبحث: منشور ضمن نافذته، وإما عام/للمنسوبين في قناة ظاهرة،
     * أو مُسند لهذا المستخدم (فيديو أو مقرر أو قناة) حتى لو كانت قناته مخفية.
     */
    function listable(ctx, alias = 'i') {
        const lv = listableLevels(ctx);
        const open = `(${alias}.access_level IN (${lv.map(() => '?').join(',')}) AND c.listed = 1)`;
        const uid = ctx.actor?.userId;
        if (!uid) return { sql: `${live(alias)} AND ${open}`, args: [...nowArgs(), ...lv] };
        return { sql: `${live(alias)} AND (${open} OR ${mineSql(alias)})`, args: [...nowArgs(), ...lv, uid, uid, uid] };
    }
    /** المُسند للمستخدم فقط (لقسم «مُسند لك» في الرئيسية). */
    function assigned(ctx, alias = 'i') {
        const uid = ctx.actor?.userId;
        if (!uid) return null;
        return { sql: `${live(alias)} AND ${mineSql(alias)}`, args: [...nowArgs(), uid, uid, uid] };
    }
    const channelAssigned = (ctx, collectionId) => !!ctx.actor?.userId && !!one(db, 'SELECT 1 x FROM collection_people WHERE collection_id = ? AND user_id = ?', collectionId, ctx.actor.userId);

    function shareGrants(req) {
        try { return JSON.parse(Buffer.from(cookies(req)[SHARE_COOKIE] || '', 'base64url').toString('utf8') || '{}'); } catch { return {}; }
    }
    function hasShare(ctx, item) {
        const token = shareGrants(ctx.req)[item.id];
        if (!token) return false;
        return !!one(db, 'SELECT id FROM share_links WHERE item_id = ? AND token_hash = ? AND revoked = 0 AND expires_at > ?', item.id, sha256(token), new Date().toISOString());
    }

    /** هل يشاهد الطالب هذا السجل؟ الفريق يرى كل شيء ضمن نطاقه (للمعاينة قبل النشر). */
    function canView(ctx, item) {
        if (app.auth.can(ctx, 'items', 'view', { collectionId: item.collection_id })) return true;
        const n = new Date().toISOString();
        const isLive = item.workflow === 'published' && (!item.published_at || item.published_at <= n) && (!item.expires_at || item.expires_at > n);
        if (!isLive) return false;
        if (hasShare(ctx, item)) return true;
        const uid = ctx.actor?.userId;
        if (uid && channelAssigned(ctx, item.collection_id)) return true;
        switch (item.access_level) {
            case 'public': return true;
            case 'members': return !!uid;
            case 'course': return !!uid && !!item.course_code && !!one(db, 'SELECT 1 x FROM course_members WHERE course_code = ? AND user_id = ?', item.course_code, uid);
            case 'people': return !!uid && !!one(db, 'SELECT 1 x FROM item_people WHERE item_id = ? AND user_id = ?', item.id, uid);
            default: return false;
        }
    }

    /** بطاقة سجل للقوائم: الغلاف والمدة من أول ملف قابل للتشغيل. */
    function card(i) {
        const a = one(db, 'SELECT uid, poster, duration FROM assets WHERE item_id = ? AND playable_at IS NOT NULL ORDER BY position, id LIMIT 1', i.id);
        return {
            uid: i.uid, title_ar: i.title_ar, title_en: i.title_en, catalog_number: i.catalog_number, collection_ar: i.c_ar, collection_en: i.c_en,
            published_at: i.published_at, duration: a?.duration ?? null, poster: a?.poster ? app.delivery.url(a.uid, a.poster) : null,
        };
    }

    function items(ctx, { where = '', args = [], order = 'COALESCE(i.published_at, i.updated_at) DESC', page = 1, size = 24, join = '', only = null }) {
        const L = only === 'assigned' ? assigned(ctx) : listable(ctx);
        if (!L) return { rows: [], total: 0, page: 1, size: 0 };
        const w = `WHERE ${L.sql}${where ? ` AND ${where}` : ''}`;
        const base = `FROM items i JOIN collections c ON c.id = i.collection_id ${join} ${w}`;
        size = Math.min(Math.max(Number(size) || 24, 1), 60);
        page = Math.max(Number(page) || 1, 1);
        const rows = all(db, `SELECT i.*, c.name_ar c_ar, c.name_en c_en ${base} ORDER BY ${order} LIMIT ? OFFSET ?`, ...L.args, ...args, size, (page - 1) * size);
        return { rows: rows.map(card), total: one(db, `SELECT COUNT(*) n ${base}`, ...L.args, ...args).n, page, size };
    }

    return { canView, listable, assigned, channelAssigned, items, card, shareGrants, SHARE_COOKIE };
}

export function registerPortal(r, app) {
    const { db } = app;
    const P = app.portal;

    const SORT_SQL = { newest: 'COALESCE(i.published_at, i.updated_at) DESC', oldest: 'COALESCE(i.published_at, i.updated_at) ASC', title: 'i.title_ar COLLATE NOCASE ASC', catalog: 'i.catalog_number IS NULL, i.catalog_number ASC' };
    /** بطاقة المادة المميّزة إن كانت متاحة لهذا الزائر (وإلا لا تظهر). */
    const featuredCard = (ctx, uid, collectionId) => {
        if (!uid) return null;
        const where = collectionId ? 'i.uid = ? AND i.collection_id = ?' : 'i.uid = ?';
        const r = P.items(ctx, { where, args: collectionId ? [uid, collectionId] : [uid], size: 1 }).rows[0];
        if (!r) return null;
        const d = one(db, 'SELECT description_ar, description_en FROM items WHERE uid = ?', uid);
        return { ...r, description_ar: d?.description_ar || '', description_en: d?.description_en || '' };
    };

    r.get('/api/public/home', { public: true, tag: 'portal', summary: 'الصفحة الرئيسية: تصميمها، القنوات، المميّز، وأحدث المواد' }, (ctx) => {
        const L = P.listable(ctx);
        const uid = ctx.actor?.userId;
        const design = app.design.homeDesign();
        const collections = all(db, `SELECT c.id, c.slug, c.name_ar, c.name_en, c.description_ar, c.description_en, c.design,
            (SELECT COUNT(*) FROM items i WHERE i.collection_id = c.id AND ${L.sql}) items
            , ${uid ? 'EXISTS (SELECT 1 FROM collection_people cp WHERE cp.collection_id = c.id AND cp.user_id = ?)' : '0'} assigned
            FROM collections c WHERE c.listed = 1${uid ? ' OR EXISTS (SELECT 1 FROM collection_people cp2 WHERE cp2.collection_id = c.id AND cp2.user_id = ?)' : ''}
            ORDER BY assigned DESC, c.sort, c.name_ar`, ...L.args, ...(uid ? [uid, uid] : [])).map(({ design: raw, ...c }) => {
            const cd = app.design.publicDesign(app.design.channelDesign({ design: raw }), `c${c.id}`);
            return { ...c, assigned: !!c.assigned, theme: app.design.themeOf(cd), cover: cd.hero.cover, logo: cd.hero.logo, bg: cd.background };
        });
        return { design: app.design.publicDesign(design, 'home'), collections, featured: featuredCard(ctx, design.featured.uid), latest: P.items(ctx, { size: design.grid.page_size, order: SORT_SQL[design.grid.sort] }).rows,
            assigned: uid ? P.items(ctx, { only: 'assigned', size: 24 }) : null, signed_in: !!ctx.actor };
    });

    r.get('/api/public/collections/:slug', { public: true, tag: 'portal', summary: 'صفحة القناة: تصميمها وموادها (q للتصفية)' }, (ctx) => {
        const c = one(db, 'SELECT id, slug, name_ar, name_en, description_ar, description_en, listed, design FROM collections WHERE slug = ?', ctx.params.slug) || fail(404, 'not_found');
        // القناة المخفية يراها الفريق فقط (للمعاينة من المصمم)
        if (!c.listed && !P.channelAssigned(ctx, c.id) && !app.auth.can(ctx, 'collections', 'view', { collectionId: c.id })) fail(404, 'not_found');
        const design = app.design.channelDesign(c);
        const q = String(ctx.query.q || '').trim();
        const where = ['i.collection_id = ?'];
        const args = [c.id];
        if (q) { const like = `%${q.replace(/[%_]/g, '')}%`; where.push('(i.title_ar LIKE ? OR i.title_en LIKE ? OR i.catalog_number LIKE ?)'); args.push(like, like, like); }
        const { design: _raw, ...collection } = c;
        return { collection, design: app.design.publicDesign(design, `c${c.id}`), featured: q ? null : featuredCard(ctx, design.featured.uid, c.id),
            ...P.items(ctx, { where: where.join(' AND '), args, page: ctx.query.page, size: design.grid.page_size, order: SORT_SQL[design.grid.sort] }) };
    });

    r.get('/api/public/search', { public: true, tag: 'portal', summary: 'بحث عربي موحّد (يتجاهل التشكيل ويوحّد الهمزات والتاء المربوطة والألف المقصورة)' }, (ctx) => {
        const match = ftsQuery(String(ctx.query.q || '').slice(0, 200));
        if (!match) return { rows: [], total: 0, page: 1, size: 24 };
        return P.items(ctx, { join: 'JOIN items_fts f ON f.rowid = i.id', where: 'items_fts MATCH ?', args: [match], order: 'f.rank', page: ctx.query.page });
    });

    r.get('/api/public/items/:uid', { public: true, tag: 'portal', summary: 'صفحة المشاهدة: البيانات وروابط التشغيل الموقّعة' }, (ctx) => {
        const it = one(db, 'SELECT i.*, c.slug c_slug, c.name_ar c_ar, c.name_en c_en, c.field_schema, c.design c_design FROM items i JOIN collections c ON c.id = i.collection_id WHERE i.uid = ?', ctx.params.uid) || fail(404, 'not_found');
        if (!P.canView(ctx, it)) fail(ctx.actor ? 403 : 401, ctx.actor ? 'forbidden' : 'unauthenticated');
        const custom = JSON.parse(it.custom || '{}');
        const fields = JSON.parse(it.field_schema || '[]').filter((f) => custom[f.key] != null && custom[f.key] !== '').map((f) => ({ key: f.key, type: f.type, label_ar: f.label_ar, label_en: f.label_en, value: custom[f.key] }));
        const files = all(db, 'SELECT * FROM assets WHERE item_id = ? ORDER BY position, id', it.id);
        return {
            uid: it.uid, title_ar: it.title_ar, title_en: it.title_en, description_ar: it.description_ar, description_en: it.description_en,
            catalog_number: it.catalog_number, access_level: it.access_level, published_at: it.published_at, workflow: it.workflow,
            collection: { slug: it.c_slug, name_ar: it.c_ar, name_en: it.c_en, theme: (() => { const d = app.design.channelDesign({ design: it.c_design }); return d.watch_theme ? app.design.themeOf(d) : null; })() }, fields,
            parts: files.filter((a) => a.playable_at).map((a) => ({ uid: a.uid, label: a.label, duration: a.duration, ready: a.state === 'ready', media: app.delivery.urlsFor(a) })),
            processing: files.some((a) => !a.playable_at && a.state !== 'failed'),
            can_edit: app.auth.can(ctx, 'items', 'update', { collectionId: it.collection_id }), item_id: app.auth.can(ctx, 'items', 'view', { collectionId: it.collection_id }) ? it.id : undefined,
        };
    });

    /** رابط المشاركة: يحفظ الرمز في كوكي ويحوّل لصفحة المشاهدة. */
    r.get('/s/:token', { public: true, raw: true, tag: 'portal', summary: 'فتح رابط مشاركة' }, (ctx) => {
        if (app.limited('share:' + ctx.ip, 60, 60_000)) fail(429, 'slow_down');
        const s = one(db, 'SELECT s.*, i.uid FROM share_links s JOIN items i ON i.id = s.item_id WHERE s.token_hash = ? AND s.revoked = 0 AND s.expires_at > ?', sha256(ctx.params.token), new Date().toISOString());
        if (!s) { ctx.res.writeHead(302, { Location: '/?share=expired' }); return ctx.res.end(); }
        run(db, 'UPDATE share_links SET uses = uses + 1 WHERE id = ?', s.id);
        const grants = { ...P.shareGrants(ctx.req), [s.item_id]: ctx.params.token };
        const keep = Object.fromEntries(Object.entries(grants).slice(-20));
        const maxAge = Math.max(60, Math.floor((new Date(s.expires_at).getTime() - Date.now()) / 1000));
        ctx.res.writeHead(302, { Location: `/v/${s.uid}`, 'Set-Cookie': `${P.SHARE_COOKIE}=${Buffer.from(JSON.stringify(keep)).toString('base64url')}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}` });
        ctx.res.end();
    });
}

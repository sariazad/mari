// مرئي — تصميم الصفحات العامة: صفحة كل قناة (مجموعة) والصفحة الرئيسية.
// يُحفظ التصميم JSON مطبّعاً (shared/page-design.js)، والصور (الغلاف، الشعار، الخلفية) تُقدَّم للبوابة
// بروابط قابلة للتخزين المؤقت بدل تضمينها في كل استجابة.
import crypto from 'node:crypto';
import { one, all, run } from '../db.js';
import { fail, readJson } from '../http.js';
import { normalizeDesign, parseDesign, designForAudit } from '../../shared/page-design.js';

const IMAGE_FIELDS = { bg: ['background', 'image'], cover: ['hero', 'cover'], logo: ['hero', 'logo'] };
const shortHash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);

export function makeDesign(app) {
    const { db } = app;

    const channelDesign = (row) => parseDesign(row?.design, 'channel');
    const homeDesign = () => normalizeDesign(app.getSetting('home_design', null), 'home');

    /** نسخة للبوابة: كل صورة data: تصبح رابطاً ببصمة محتواها (تتغير البصمة إذا تغيّرت الصورة). */
    function publicDesign(design, target) {
        const d = JSON.parse(JSON.stringify(design));
        for (const [field, [a, b]] of Object.entries(IMAGE_FIELDS)) {
            const v = d[a]?.[b];
            if (v && v.startsWith('data:')) d[a][b] = `/api/public/design-image/${target}/${field}?v=${shortHash(v)}`;
        }
        return d;
    }
    /** ألوان القناة ومظهرها فقط (لصفحة المشاهدة وبطاقات الصفحة الرئيسية). */
    function themeOf(design) {
        const { mode, primary, accent, radius, font, tint } = design.theme;
        return { mode, primary, accent, radius, font, tint };
    }
    function imageOf(target, field) {
        const path = IMAGE_FIELDS[field];
        if (!path) return null;
        let design;
        if (target === 'home') design = homeDesign();
        else {
            const m = /^c(\d+)$/.exec(target);
            if (!m) return null;
            const row = one(db, 'SELECT design FROM collections WHERE id = ?', Number(m[1]));
            if (!row) return null;
            design = channelDesign(row);
        }
        const v = design[path[0]]?.[path[1]];
        const mm = v && /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(v);
        return mm ? { type: mm[1], data: Buffer.from(mm[2], 'base64') } : null;
    }
    return { channelDesign, homeDesign, publicDesign, themeOf, imageOf };
}

export function registerDesign(r, app) {
    const { db } = app;
    const D = app.design;
    const coll = (id) => one(db, 'SELECT id, slug, name_ar, name_en, description_ar, description_en, listed, design FROM collections WHERE id = ?', Number(id)) || fail(404, 'not_found');

    r.get('/api/v1/collections/:id/design', { tag: 'design', summary: 'تصميم صفحة القناة مع قائمة موادها (لاختيار المميّز)' }, (ctx) => {
        const c = coll(ctx.params.id);
        app.auth.need(ctx, 'collections', 'view', { collectionId: c.id });
        const items = all(db, "SELECT uid, title_ar, title_en, workflow FROM items WHERE collection_id = ? ORDER BY COALESCE(published_at, updated_at) DESC LIMIT 300", c.id);
        const { design, ...meta } = c;
        return { collection: meta, design: D.channelDesign(c), items, can_edit: app.auth.can(ctx, 'collections', 'update', { collectionId: c.id }) };
    });

    r.put('/api/v1/collections/:id/design', { tag: 'design', summary: 'حفظ تصميم صفحة القناة' }, async (ctx) => {
        const c = coll(ctx.params.id);
        app.auth.need(ctx, 'collections', 'update', { collectionId: c.id });
        const body = await readJson(ctx.req, 6_000_000);
        const next = normalizeDesign(body?.design ?? body, 'channel');
        if (next.featured.uid && !one(db, 'SELECT id FROM items WHERE uid = ? AND collection_id = ?', next.featured.uid, c.id)) next.featured.uid = '';
        run(db, 'UPDATE collections SET design = ? WHERE id = ?', JSON.stringify(next), c.id);
        app.audit.record(app.auth.actorOf(ctx), 'collections.design', 'collections', c.id, designForAudit(D.channelDesign(c)), designForAudit(next));
        app.hub?.publish('dashboard', 'design', { collection_id: c.id });
        return { ok: true, design: next };
    });

    r.get('/api/public/design-image/:target/:field', { public: true, raw: true, tag: 'design', summary: 'صور التصميم (غلاف، شعار، خلفية) بتخزين مؤقت طويل' }, (ctx) => {
        const img = D.imageOf(ctx.params.target, ctx.params.field) || fail(404, 'not_found');
        ctx.res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': img.data.length, 'Cache-Control': ctx.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
        ctx.res.end(img.data);
    });
}

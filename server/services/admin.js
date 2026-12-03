// مرئي — الدخول، المستخدمون والأدوار ومصفوفة الصلاحيات والجلسات، الإعدادات (الهوية البصرية، الأمن)،
// سجل التدقيق، البحث الشامل، ولوحة المؤشرات.
import { one, all, run, tx } from '../db.js';
import { fail, readJson } from '../http.js';
import { hashPassword, passwordProblems, randomToken } from '../security.js';
import { MODULE_KEYS, ACTIONS, SCOPES } from '../../shared/permissions.js';
import { coerce } from '../../shared/resources.js';
import { normalizeTerms } from '../../shared/terms.js';
import { normalizeDesign, designForAudit } from '../../shared/page-design.js';
import { dirSize } from '../media/paths.js';
import { IN_FLIGHT } from './pipeline.js';

export const BRANDING_DEFAULTS = {
    name_ar: 'مرئي', name_en: "Mar'i", tagline_ar: 'منصة الوسائط والأرشيف المرئي', tagline_en: 'Media & Visual Archive Platform',
    slogan_ar: 'جامعة الملك سعود', slogan_en: 'King Saud University',
    primary: '#0b5394', accent: '#c9a227', sidebar: '#0a2f4f', radius: 12, font: 'IBM Plex Sans Arabic', logo: null, default_lang: 'ar', calendar: 'both',
};
const FONTS = ['IBM Plex Sans Arabic', 'Tajawal', 'Tahoma', 'system-ui'];

export function registerAdmin(r, app) {
    const { db } = app;

    /* ───────── الدخول ───────── */
    r.post('/api/v1/auth/login', { public: true, tag: 'auth', summary: 'تسجيل الدخول' }, async (ctx) => {
        if (app.limited('login:' + ctx.ip, 15, 60_000)) fail(429, 'slow_down');
        return app.auth.login(ctx, await readJson(ctx.req, 5000));
    });
    r.get('/api/v1/auth/methods', { public: true, tag: 'auth', summary: 'طرق الدخول المفعّلة' }, () => {
        const o = app.integrations.config('oidc');
        return { ldap: !!app.integrations.config('ldap'), oidc: !!o, oidc_label: o?.label || null };
    });
    r.get('/auth/oidc/start', { public: true, raw: true, tag: 'auth', summary: 'بدء الدخول الموحد' }, async (ctx) => {
        let location;
        try { location = await app.auth.oidcStart(ctx); } catch (e) { location = `/login?error=${encodeURIComponent(e.code || 'sso_failed')}`; }
        ctx.res.writeHead(302, { Location: location });
        ctx.res.end();
    });
    r.get('/auth/oidc/callback', { public: true, raw: true, tag: 'auth', summary: 'عودة الدخول الموحد' }, async (ctx) => {
        try {
            const to = await app.auth.oidcCallback(ctx);
            ctx.res.writeHead(302, { Location: to, ...(ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {}) });
        } catch (e) { ctx.res.writeHead(302, { Location: `/login?error=${encodeURIComponent(e.code || 'sso_failed')}` }); }
        ctx.res.end();
    });
    r.post('/api/v1/auth/mfa/verify', { tag: 'auth', mfa: true, summary: 'التحقق برمز TOTP' }, async (ctx) => {
        if (app.limited('mfa:' + ctx.ip, 10, 60_000)) fail(429, 'slow_down');
        return app.auth.mfaVerify(ctx, (await readJson(ctx.req, 1000)).code);
    });
    r.post('/api/v1/auth/mfa/setup', { tag: 'auth', mfa: true, summary: 'بدء تفعيل التحقق الثنائي' }, (ctx) => {
        if (ctx.actor.mfaPending === 1) fail(403, 'mfa_required');
        return app.auth.mfaSetup(ctx);
    });
    r.post('/api/v1/auth/mfa/disable', { tag: 'auth', summary: 'إيقاف التحقق الثنائي' }, (ctx) => {
        run(db, 'UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE id = ?', ctx.actor.userId);
        app.audit.record(app.auth.actorOf(ctx), 'auth.mfa_disabled', 'users', ctx.actor.userId);
        return { ok: true };
    });
    r.post('/api/v1/auth/logout', { tag: 'auth', mfa: true }, (ctx) => { app.auth.logout(ctx); return { ok: true }; });
    r.post('/api/v1/auth/password', { tag: 'auth', summary: 'تغيير كلمة المرور' }, async (ctx) => {
        app.auth.changePassword(ctx, await readJson(ctx.req, 2000));
        return { ok: true };
    });
    r.get('/api/v1/me', { tag: 'auth', mfa: true, summary: 'المستخدم الحالي وصلاحياته' }, (ctx) => app.auth.me(ctx));
    r.put('/api/v1/me', { tag: 'auth' }, async (ctx) => {
        const b = await readJson(ctx.req);
        if (['ar', 'en'].includes(b.lang)) run(db, 'UPDATE users SET lang = ? WHERE id = ?', b.lang, ctx.actor.userId);
        return { ok: true };
    });
    /** للبوابة: هل الزائر مسجّل الدخول؟ (لا يتطلب جلسة) */
    r.get('/api/public/session', { public: true, tag: 'auth' }, (ctx) => (ctx.actor && !ctx.actor.mfaPending ? { name: ctx.actor.name, staff: app.auth.me(ctx).staff } : { name: null }));

    /* ───────── المستخدمون ───────── */
    const userView = (u) => ({
        id: u.id, name: u.name, email: u.email, username: u.username, source: u.source, status: u.status, mfa_enabled: !!u.mfa_enabled,
        last_login: u.last_login, created_at: u.created_at, locked: !!(u.locked_until && u.locked_until > Date.now()),
        roles: all(db, 'SELECT ur.id, ur.role_id, r.key, r.name_ar, r.name_en, ur.scope_type, ur.scope_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?', u.id),
    });
    r.get('/api/v1/users', { tag: 'users', summary: 'المستخدمون' }, (ctx) => {
        app.auth.need(ctx, 'users', 'view');
        const q = ctx.query;
        const where = [];
        const args = [];
        if (q.q) { where.push('(name LIKE ? OR email LIKE ? OR username LIKE ?)'); const l = `%${q.q}%`; args.push(l, l, l); }
        if (q.f_status) { where.push('status = ?'); args.push(q.f_status); }
        if (q.f_source) { where.push('source = ?'); args.push(q.f_source); }
        const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const size = Math.min(Number(q.size) || 25, 500);
        const page = Math.max(Number(q.page) || 1, 1);
        const sort = { name: 'name', email: 'email', last_login: 'last_login', status: 'status' }[q.sort] || 'id';
        return { rows: all(db, `SELECT * FROM users ${w} ORDER BY ${sort} ${q.dir === 'desc' ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size).map(userView), total: one(db, `SELECT COUNT(*) n FROM users ${w}`, ...args).n, page, size };
    });
    /** قائمة مختصرة لاختيار الأشخاص (لمن يعدّل السجلات). */
    r.get('/api/v1/people-options', { tag: 'users' }, (ctx) => {
        if (!app.auth.can(ctx, 'items', 'update')) app.auth.need(ctx, 'users', 'view');
        const l = `%${String(ctx.query.q || '').replace(/[%_]/g, '')}%`;
        return { rows: all(db, "SELECT id, name, email FROM users WHERE status = 'active' AND (name LIKE ? OR email LIKE ?) ORDER BY name LIMIT 30", l, l) };
    });
    const saveUser = async (ctx, id) => {
        app.auth.need(ctx, 'users', id ? 'update' : 'create');
        const b = await readJson(ctx.req);
        const before = id ? one(db, 'SELECT * FROM users WHERE id = ?', id) || fail(404, 'not_found') : null;
        const data = {};
        const errs = [];
        const put = (k, f) => { if (k in b) { try { data[k] = coerce({ key: k, ...f }, b[k]); } catch (e) { errs.push({ field: k, code: e.code }); } } };
        put('name', { type: 'text', req: 1 }); put('email', { type: 'email', req: 1 }); put('username', { type: 'text' });
        put('status', { type: 'select', opts: ['active', 'disabled'] });
        if (!id && !data.name) errs.push({ field: 'name', code: 'required' });
        if (!id && !data.email) errs.push({ field: 'email', code: 'required' });
        let tempPassword = null;
        if (b.password) {
            const p = passwordProblems(b.password);
            if (p.length) errs.push({ field: 'password', code: 'weak_password' });
            else { data.pass_hash = hashPassword(b.password); data.must_change_password = b.must_change ? 1 : 0; }
        } else if (!id) {
            tempPassword = `Mr-${randomToken(9)}9a`;
            data.pass_hash = hashPassword(tempPassword);
            data.must_change_password = 1;
        }
        if (errs.length) fail(422, 'invalid', { errors: errs });
        if (data.email && one(db, 'SELECT id FROM users WHERE email = ? AND id != ?', data.email, id || 0)) fail(422, 'invalid', { errors: [{ field: 'email', code: 'taken' }] });
        if (id === ctx.actor.userId && data.status === 'disabled') fail(409, 'self');
        let uid = id;
        tx(db, () => {
            const cols = Object.keys(data);
            if (id) { if (cols.length) run(db, `UPDATE users SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => data[c]), id); }
            else uid = Number(run(db, `INSERT INTO users (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => data[c])).lastInsertRowid);
            if (Array.isArray(b.roles)) {
                run(db, 'DELETE FROM user_roles WHERE user_id = ?', uid);
                for (const g of b.roles) {
                    const st = SCOPES.includes(g.scope_type) ? g.scope_type : 'all';
                    run(db, 'INSERT OR IGNORE INTO user_roles (user_id, role_id, scope_type, scope_id) VALUES (?,?,?,?)', uid, Number(g.role_id), st, st === 'all' ? null : Number(g.scope_id) || null);
                }
            }
        });
        if (id && (data.status === 'disabled' || b.password)) app.auth.revokeUserSessions(id);
        const after = userView(one(db, 'SELECT * FROM users WHERE id = ?', uid));
        app.audit.record(app.auth.actorOf(ctx), `users.${id ? 'update' : 'create'}`, 'users', uid, before ? userView(before) : null, after);
        return { ...after, temp_password: tempPassword };
    };
    r.post('/api/v1/users', { tag: 'users', summary: 'إضافة مستخدم (كلمة مرور مؤقتة تُعرض مرة واحدة)' }, (ctx) => saveUser(ctx, null));
    r.put('/api/v1/users/:id', { tag: 'users', summary: 'تعديل مستخدم وأدواره' }, (ctx) => saveUser(ctx, Number(ctx.params.id)));
    r.del('/api/v1/users/:id', { tag: 'users' }, (ctx) => {
        app.auth.need(ctx, 'users', 'delete');
        const u = one(db, 'SELECT * FROM users WHERE id = ?', Number(ctx.params.id)) || fail(404, 'not_found');
        if (u.id === ctx.actor.userId) fail(409, 'self');
        app.auth.revokeUserSessions(u.id);
        run(db, 'DELETE FROM users WHERE id = ?', u.id);
        app.audit.record(app.auth.actorOf(ctx), 'users.delete', 'users', u.id, userView(u), null);
        return { ok: true };
    });
    for (const [path, action, sql, revoke] of [
        ['unlock', 'users.unlock', 'UPDATE users SET locked_until = NULL, failed_attempts = 0 WHERE id = ?', false],
        ['reset-mfa', 'users.reset_mfa', 'UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE id = ?', true],
        ['logout', 'users.force_logout', null, true],
    ]) {
        r.post(`/api/v1/users/:id/${path}`, { tag: 'users' }, (ctx) => {
            app.auth.need(ctx, 'users', 'update');
            const id = Number(ctx.params.id);
            if (sql) run(db, sql, id);
            if (revoke) app.auth.revokeUserSessions(id);
            app.audit.record(app.auth.actorOf(ctx), action, 'users', id);
            return { ok: true };
        });
    }

    /* ───────── الأدوار ───────── */
    r.get('/api/v1/roles', { tag: 'users', summary: 'الأدوار ومصفوفة الصلاحيات' }, (ctx) => {
        app.auth.need(ctx, 'users', 'view');
        return { rows: all(db, 'SELECT r.*, (SELECT COUNT(*) FROM user_roles WHERE role_id = r.id) users FROM roles r ORDER BY r.id').map((x) => ({ ...x, permissions: JSON.parse(x.permissions) })), modules: MODULE_KEYS, actions: ACTIONS, scopes: SCOPES };
    });
    r.put('/api/v1/roles/:id', { tag: 'users', summary: 'تعديل صلاحيات دور' }, async (ctx) => {
        app.auth.need(ctx, 'users', 'update');
        const b = await readJson(ctx.req);
        const before = one(db, 'SELECT * FROM roles WHERE id = ?', Number(ctx.params.id)) || fail(404, 'not_found');
        if (before.key === 'super_admin') fail(409, 'protected');
        const perms = {};
        for (const [m, acts] of Object.entries(b.permissions || {})) {
            if (!MODULE_KEYS.includes(m)) continue;
            const list = [].concat(acts).filter((a) => ACTIONS.includes(a));
            if (list.length) perms[m] = list;
        }
        run(db, 'UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify(perms), before.id);
        app.audit.record(app.auth.actorOf(ctx), 'roles.update', 'roles', before.id, { permissions: JSON.parse(before.permissions) }, { permissions: perms });
        return { ok: true };
    });

    /* ───────── الإعدادات ───────── */
    r.get('/api/public/branding', { public: true, tag: 'settings', summary: 'الهوية البصرية (للواجهات)' }, () => app.publicBranding());
    r.get('/api/v1/settings', { tag: 'settings', summary: 'إعدادات النظام' }, (ctx) => {
        app.auth.need(ctx, 'settings', 'view');
        return { branding: app.publicBranding(), terms: app.terms(), labels: app.getSetting('labels', { ar: {}, en: {} }), home_design: normalizeDesign(app.getSetting('home_design', null), 'home'), security: { mfa_required_roles: [], ...app.getSetting('security', {}) }, fonts: FONTS,
            storage: { media_dir: app.cfg.mediaDir, scratch_dir: app.cfg.scratchDir, encoder: app.cfg.encoder, transcode_workers: app.cfg.workers.transcode } };
    });
    r.put('/api/v1/settings/:section', { tag: 'settings', summary: 'تعديل قسم: branding | terms | labels | home_design | security' }, async (ctx) => {
        app.auth.need(ctx, 'settings', 'update');
        const sec = ctx.params.section;
        const b = await readJson(ctx.req, sec === 'home_design' ? 6_000_000 : 1_000_000);
        const before = app.getSetting(sec, {});
        let next;
        if (sec === 'branding') {
            next = { ...before };
            for (const k of ['name_ar', 'name_en', 'tagline_ar', 'tagline_en', 'slogan_ar', 'slogan_en']) if (k in b) next[k] = String(b[k] || '').slice(0, 120);
            for (const k of ['primary', 'accent', 'sidebar']) if (k in b) next[k] = coerce({ key: k, type: 'color' }, b[k]);
            if ('radius' in b) next.radius = coerce({ key: 'radius', type: 'int', min: 0, max: 24 }, b.radius);
            if ('font' in b && FONTS.includes(b.font)) next.font = b.font;
            if ('default_lang' in b && ['ar', 'en'].includes(b.default_lang)) next.default_lang = b.default_lang;
            if ('calendar' in b && ['gregory', 'hijri', 'both'].includes(b.calendar)) next.calendar = b.calendar;
            if ('logo' in b) next.logo = b.logo ? coerce({ key: 'logo', type: 'image', maxKb: 300 }, b.logo) : null;
        } else if (sec === 'terms') {
            next = normalizeTerms(b);
        } else if (sec === 'labels') {
            // نصوص الواجهة المعدّلة: مفتاح القاموس ← النص الجديد، لكل لغة. القيمة الفارغة تعني الرجوع للأصل.
            next = { ar: {}, en: {} };
            for (const l of ['ar', 'en']) {
                const src = b[l] && typeof b[l] === 'object' ? b[l] : {};
                for (const [k, v] of Object.entries(src).slice(0, 3000)) {
                    if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,4}$/.test(k) || k.length > 80) fail(422, 'invalid', { errors: [{ field: `labels.${l}.${k}`, code: 'invalid' }] });
                    const val = String(v ?? '').replace(/<[^>]*>/g, '').slice(0, 600);
                    if (val.trim()) next[l][k] = val;
                }
            }
        } else if (sec === 'home_design') {
            next = normalizeDesign(b, 'home');
        } else if (sec === 'security') {
            next = { mfa_required_roles: [].concat(b.mfa_required_roles || []).map(String).slice(0, 20) };
        } else fail(404, 'not_found');
        app.setSetting(sec, next);
        if (sec === 'home_design') app.audit.record(app.auth.actorOf(ctx), 'settings.home_design', 'settings', sec, designForAudit(before), designForAudit(next));
        else app.audit.record(app.auth.actorOf(ctx), `settings.${sec}`, 'settings', sec, before, next);
        const visual = ['branding', 'terms', 'labels', 'home_design'].includes(sec);
        if (visual) app.hub?.publish('dashboard', 'branding', app.publicBranding());
        return { ok: true, value: visual ? app.publicBranding() : next };
    });

    /* ───────── سجل التدقيق ───────── */
    const auditQuery = (q) => {
        const where = [];
        const args = [];
        if (q.q) { where.push('(actor LIKE ? OR action LIKE ? OR entity_id = ?)'); args.push(`%${q.q}%`, `%${q.q}%`, q.q); }
        if (q.action) { where.push('action LIKE ?'); args.push(`${q.action}%`); }
        if (q.entity) { where.push('entity = ?'); args.push(q.entity); }
        if (q.from) { where.push('at >= ?'); args.push(new Date(q.from).toISOString()); }
        if (q.to) { where.push('at <= ?'); args.push(new Date(new Date(q.to).getTime() + 86400_000 - 1).toISOString()); }
        return { w: where.length ? `WHERE ${where.join(' AND ')}` : '', args };
    };
    r.get('/api/v1/audit', { tag: 'audit', summary: 'سجل التدقيق' }, (ctx) => {
        app.auth.need(ctx, 'audit', 'view');
        const { w, args } = auditQuery(ctx.query);
        const size = Math.min(Number(ctx.query.size) || 50, 500);
        const page = Math.max(Number(ctx.query.page) || 1, 1);
        return { rows: all(db, `SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size), total: one(db, `SELECT COUNT(*) n FROM audit_log ${w}`, ...args).n, page, size,
            actions: all(db, "SELECT DISTINCT substr(action, 1, instr(action, '.') - 1) a FROM audit_log").map((x) => x.a).filter(Boolean) };
    });
    r.get('/api/v1/audit/verify', { tag: 'audit', summary: 'التحقق من سلامة سلسلة التدقيق' }, (ctx) => { app.auth.need(ctx, 'audit', 'view'); return app.audit.verify(); });
    r.get('/api/v1/audit/export', { tag: 'audit', summary: 'تصدير سجل التدقيق' }, (ctx) => {
        app.auth.need(ctx, 'audit', 'export');
        const { w, args } = auditQuery(ctx.query);
        const rows = all(db, `SELECT id, at, actor, user_id, action, entity, entity_id, ip, before, after, hash FROM audit_log ${w} ORDER BY id DESC LIMIT 100000`, ...args);
        app.audit.record(app.auth.actorOf(ctx), 'audit.export', 'audit', null, null, { rows: rows.length });
        return { __file: app.exporter.file(ctx.query.format === 'xlsx' ? 'xlsx' : 'csv', 'audit', ['id', 'at', 'actor', 'user_id', 'action', 'entity', 'entity_id', 'ip', 'before', 'after', 'hash'].map((k) => ({ key: k, label: k })), rows, { rtl: false }) };
    });

    /* ───────── البحث الشامل (لوحة التحكم) ───────── */
    r.get('/api/v1/search', { tag: 'search', summary: 'بحث في السجلات والمجموعات' }, (ctx) => {
        const q = String(ctx.query.q || '').trim();
        const out = { items: [], collections: [] };
        if (q.length < 2) return out;
        const like = `%${q.replace(/[%_]/g, '')}%`;
        if (app.auth.can(ctx, 'items', 'view')) {
            const sc = app.resources.scopeWhere(ctx, app.resources.def('items'), 'items');
            out.items = all(db, `SELECT id, uid, title_ar, title_en, catalog_number, workflow FROM items WHERE (title_ar LIKE ? OR title_en LIKE ? OR catalog_number LIKE ?) ${sc.sql ? 'AND ' + sc.sql : ''} ORDER BY updated_at DESC LIMIT 8`, like, like, like, ...sc.args);
        }
        if (app.auth.can(ctx, 'collections', 'view')) out.collections = all(db, 'SELECT id, slug, name_ar, name_en FROM collections WHERE name_ar LIKE ? OR name_en LIKE ? LIMIT 5', like, like);
        return out;
    });

    /* ───────── لوحة المؤشرات ───────── */
    let storageCache = { at: 0, bytes: 0 };
    r.get('/api/v1/dashboard', { tag: 'dashboard', summary: 'مؤشرات الأرشيف ومسار المعالجة (ضمن نطاق المستخدم)' }, (ctx) => {
        app.auth.need(ctx, 'dashboard', 'view');
        // من صلاحيته مجموعة واحدة يرى أرقامها فقط
        const sc = app.resources.scopeWhere(ctx, app.resources.def('items'), 'items');
        const inScope = (alias) => (sc.sql ? `AND ${sc.sql.replace('collection_id', `${alias}.collection_id`)}` : '');
        const scopedCollections = sc.sql ? `WHERE ${sc.sql.replace('collection_id', 'c.id')}` : '';
        const A = sc.args;
        const whole = !sc.sql;
        if (whole && Date.now() - storageCache.at > 300_000) storageCache = { at: Date.now(), bytes: dirSize(app.cfg.mediaDir) };
        const n = new Date().toISOString();
        const items = one(db, `SELECT COUNT(*) total, SUM(workflow = 'published' AND (published_at IS NULL OR published_at <= ?) AND (expires_at IS NULL OR expires_at > ?)) live,
            SUM(workflow IN ('in_review','approved')) review, SUM(NOT EXISTS (SELECT 1 FROM assets a WHERE a.item_id = i.id)) no_files FROM items i WHERE 1 ${inScope('i')}`, n, n, ...A);
        const states = Object.fromEntries(all(db, `SELECT a.state, COUNT(*) n FROM assets a JOIN items i ON i.id = a.item_id WHERE 1 ${inScope('i')} GROUP BY a.state`, ...A).map((x) => [x.state, x.n]));
        return {
            items, states,
            in_flight: IN_FLIGHT.reduce((s, k) => s + (states[k] || 0), 0),
            hours: Math.round((one(db, `SELECT SUM(a.duration) s FROM assets a JOIN items i ON i.id = a.item_id WHERE a.state = 'ready' ${inScope('i')}`, ...A).s || 0) / 36) / 100,
            storage_bytes: whole ? storageCache.bytes : one(db, `SELECT SUM(a.size) s FROM assets a JOIN items i ON i.id = a.item_id WHERE 1 ${inScope('i')}`, ...A).s || 0,
            queue: one(db, "SELECT SUM(state = 'queued') queued, SUM(state = 'running') running FROM jobs"),
            collections: all(db, `SELECT c.id, c.name_ar, c.name_en, COUNT(i.id) items, SUM(EXISTS (SELECT 1 FROM assets a WHERE a.item_id = i.id AND a.state = 'ready')) digitized
                FROM collections c LEFT JOIN items i ON i.collection_id = c.id ${scopedCollections} GROUP BY c.id ORDER BY c.sort, c.name_ar`, ...A),
            recent: all(db, `SELECT t.at, t.to_state, t.reason, a.id asset_id, a.label, i.id item_id, i.title_ar, i.title_en FROM asset_transitions t JOIN assets a ON a.id = t.asset_id JOIN items i ON i.id = a.item_id WHERE 1 ${inScope('i')} ORDER BY t.id DESC LIMIT 12`, ...A),
            ingest_by_day: all(db, `SELECT substr(a.created_at, 1, 10) d, COUNT(*) n FROM assets a JOIN items i ON i.id = a.item_id WHERE a.created_at >= ? ${inScope('i')} GROUP BY d ORDER BY d`, new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10), ...A),
        };
    });
}

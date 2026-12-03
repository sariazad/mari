// مرئي — الخادم: HTTP + WebSocket + عمّال المعالجة في عملية واحدة، وSQLite تحفظ كل شيء.
// يُنشأ من createApp() (والاختبارات تستعمله مباشرة).
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { config as defaultConfig } from './config.js';
import { openDb, getSetting, setSetting, one, run } from './db.js';
import { Router, HttpError, send, rateLimiter, SECURITY_HEADERS, readJson } from './http.js';
import { keys as deriveKeys, encrypt, decrypt } from './security.js';
import { makeAudit } from './audit.js';
import { makeAuth } from './auth.js';
import { makeResources } from './resources.js';
import { makeExporter } from './exporter.js';
import { createHub } from './realtime.js';
import { can, scopeOf, DEFAULT_ROLES } from '../shared/permissions.js';
import { normalizeTerms } from '../shared/terms.js';
import { RESOURCES } from '../shared/resources.js';
import { makePaths } from './media/paths.js';
import { registerAdmin, BRANDING_DEFAULTS } from './services/admin.js';
import { makeCatalog, registerCatalog } from './services/catalog.js';
import { makePipeline, registerPipeline } from './services/pipeline.js';
import { makeDelivery } from './services/delivery.js';
import { registerUploads } from './services/uploads.js';
import { makePortal, registerPortal } from './services/portal.js';
import { makeDesign, registerDesign } from './services/design.js';
import { makeStorage, registerStorage } from './services/storage.js';
import { makeIntegrations, registerIntegrations } from './services/integrations.js';
import { makeNotify } from './services/notify.js';
import { makeZoom, registerZoom } from './services/zoom.js';
import { buildOpenApi } from './openapi.js';
import { seedDemo } from './seed.js';

export const VERSION = '1.0.0';

const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff',
    '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};
// الصفحات: البوابة العامة (/، /c/…، /v/…، /search)، الدخول، لوحة التحكم، التوثيق
const PAGES = [
    [/^\/$/, 'index.html'], [/^\/(c|v)\/[^/]+\/?$/, 'index.html'], [/^\/search\/?$/, 'index.html'],
    [/^\/login\/?$/, 'login.html'], [/^\/app(\/.*)?$/, 'app.html'], [/^\/docs\/?$/, 'docs.html'],
];

export function createApp(opts = {}) {
    const cfg = { ...defaultConfig, ...opts, workers: { ...defaultConfig.workers, ...(opts.workers || {}) } };
    const db = openDb(cfg.dbFile);
    const k = deriveKeys(cfg.secret);
    const limited = rateLimiter();
    const log = opts.log || ((o) => process.stdout.write(JSON.stringify({ t: new Date().toISOString(), ...o }) + '\n'));

    const app = {
        cfg, db, keys: k, limited, log,
        encrypt: (v) => encrypt(k.enc, v), decrypt: (v) => decrypt(k.enc, v),
        getSetting: (key, fb) => getSetting(db, key, fb), setSetting: (key, v) => setSetting(db, key, v),
        exporter: makeExporter(),
        publicBranding: () => ({ ...BRANDING_DEFAULTS, ...getSetting(db, 'branding', {}), terms: normalizeTerms(getSetting(db, 'terms', null)), labels: getSetting(db, 'labels', { ar: {}, en: {} }) }),
        terms: () => normalizeTerms(getSetting(db, 'terms', null)),
    };
    app.paths = makePaths(cfg);
    app.audit = makeAudit(db);
    app.auth = makeAuth(app);
    app.resources = makeResources(app);
    app.catalog = makeCatalog(app);
    app.delivery = makeDelivery(app);
    app.pipeline = makePipeline(app);
    app.design = makeDesign(app);
    app.storage = makeStorage(app);
    app.portal = makePortal(app);
    app.integrations = makeIntegrations(app);
    app.notify = makeNotify(app);
    app.zoom = makeZoom(app);

    bootstrap(app);

    /* ───────── المسارات ───────── */
    const r = new Router();
    registerAdmin(r, app);
    registerCatalog(r, app);
    registerPipeline(r, app);
    const pruneUploads = registerUploads(r, app);
    registerPortal(r, app);
    registerDesign(r, app);
    registerStorage(r, app);
    registerIntegrations(r, app);
    registerZoom(r, app);
    registerResourceRoutes(r, app);
    r.get('/api/openapi.json', { public: true, tag: 'docs' }, () => buildOpenApi(r, cfg));
    r.get('/healthz', { public: true, raw: true }, (ctx) => {
        one(db, 'SELECT 1 x');
        send(ctx.res, 200, { ok: true, uptime: Math.round(process.uptime()), version: VERSION });
    });

    /* ───────── معالجة الطلبات ───────── */
    async function handle(req, res) {
        const t0 = Date.now();
        const url = new URL(req.url, 'http://localhost');
        const ip = (cfg.trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '') || req.socket.remoteAddress || '';
        const ctx = { req, res, url, query: Object.fromEntries(url.searchParams), params: {}, ip, actor: null, setCookie: null };
        let status = 200;
        try {
            if (url.pathname.startsWith('/media/')) {
                if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'method_not_allowed');
                if (!app.delivery.serve(req, res, url.pathname)) throw new HttpError(404, 'not_found');
                return;
            }
            if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/s/') || url.pathname.startsWith('/auth/') || url.pathname === '/healthz') {
                const m = r.match(req.method, url.pathname);
                if (!m) throw new HttpError(404, 'not_found');
                if (m.notAllowed) throw new HttpError(405, 'method_not_allowed');
                ctx.params = m.params;
                if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/v1/tus') && limited('api:' + ip, 3000, 60_000)) throw new HttpError(429, 'slow_down');
                ctx.actor = app.auth.resolve(ctx);
                const o = m.route.opts;
                if (!o.public) {
                    if (!ctx.actor) throw new HttpError(401, 'unauthenticated');
                    if (ctx.actor.mfaPending && !o.mfa) throw new HttpError(403, ctx.actor.mfaPending === 1 ? 'mfa_required' : 'mfa_enroll_required');
                    // CSRF يخص الكوكيز؛ مفتاح API في ترويسة لا يُرسله المتصفح تلقائياً
                    if (ctx.actor.kind !== 'api' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-requested-with'] !== 'mari') throw new HttpError(403, 'csrf');
                } else if (ctx.actor?.mfaPending) ctx.actor = null; // جلسة لم تكمل التحقق الثنائي لا تفتح المحتوى
                const out = await m.route.handler(ctx);
                if (o.raw || res.headersSent) { status = res.statusCode; return; }
                const headers = ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {};
                if (out && out.__file) {
                    const f = out.__file;
                    res.writeHead(200, { 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${f.filename}"`, 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
                    return res.end(f.body);
                }
                send(res, 200, out ?? { ok: true }, headers);
                return;
            }
            if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed');
            serveStatic(req, res, url.pathname);
        } catch (e) {
            status = e instanceof HttpError ? e.status : /constraint/i.test(e.message || '') ? 409 : e.status || 500;
            const body = e instanceof HttpError || e.status ? { error: e.code || e.message, ...(e.errors ? { errors: e.errors } : {}), ...(e.until ? { until: e.until } : {}), ...(e.problems ? { problems: e.problems } : {}), ...(e.steps ? { steps: e.steps } : {}) }
                : status === 409 ? { error: 'conflict' } : { error: 'server_error' };
            if (status >= 500) log({ level: 'error', msg: e.message, stack: String(e.stack || '').split('\n').slice(0, 4).join(' | '), path: url.pathname });
            send(res, status, body, ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {});
        } finally {
            if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/v1/tus/')) {
                log({ m: req.method, p: url.pathname, s: res.statusCode || status, ms: Date.now() - t0, u: ctx.actor?.userId ?? null });
            }
        }
    }

    function serveStatic(req, res, pathname) {
        const dist = cfg.distDir;
        let file = null;
        for (const [rx, f] of PAGES) if (rx.test(pathname)) { file = path.join(dist, f); break; }
        if (!file) {
            const safe = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
            file = path.join(dist, safe);
            if (!file.startsWith(dist)) return send(res, 403, 'forbidden');
        }
        fs.stat(file, (err, st) => {
            if (err || !st.isFile()) {
                const nf = path.join(dist, '404.html');
                if (fs.existsSync(nf)) { res.writeHead(404, { 'Content-Type': MIME['.html'], ...SECURITY_HEADERS }); return fs.createReadStream(nf).pipe(res); }
                return send(res, 404, 'not found');
            }
            const ext = path.extname(file);
            const immutable = file.includes(`${path.sep}assets${path.sep}`);
            res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', 'Content-Length': st.size, ...SECURITY_HEADERS });
            if (req.method === 'HEAD') return res.end();
            fs.createReadStream(file).pipe(res);
        });
    }

    const tlsOpts = () => {
        const t = cfg.tls;
        return t.pfx ? { pfx: fs.readFileSync(t.pfx), passphrase: t.passphrase } : { cert: fs.readFileSync(t.cert), key: fs.readFileSync(t.key) };
    };
    const server = cfg.tls ? https.createServer(tlsOpts(), (req, res) => { handle(req, res); }) : http.createServer((req, res) => { handle(req, res); });
    server.headersTimeout = 60_000;
    server.requestTimeout = 0; // الرفع على أجزاء كبيرة قد يتجاوز أي مهلة ثابتة

    /* ───────── التحديث اللحظي ───────── */
    app.hub = createHub({
        server, log: (...a) => log({ level: 'warn', msg: a.join(' ') }),
        authorize(req) {
            const actor = app.auth.resolve({ req, ip: req.socket.remoteAddress });
            if (!actor || actor.mfaPending) return null;
            const g = actor.grants;
            return {
                kind: 'user', user: actor.user, grants: g,
                canSub(ch) {
                    if (ch === 'dashboard') return can(g, 'dashboard', 'view');
                    // قناة المسار تحمل كل الملفات؛ لمن نطاقه كل المجموعات فقط (صاحب النطاق المحدود يشترك بقنوات سجلاته)
                    if (ch === 'pipeline') return scopeOf(g, 'items', 'view').all || scopeOf(g, 'pipeline', 'view').all;
                    const m = ch.match(/^item:(\d+)$/);
                    if (m) {
                        const it = one(db, 'SELECT collection_id FROM items WHERE id = ?', Number(m[1]));
                        return !!it && can(g, 'items', 'view', { collectionId: it.collection_id });
                    }
                    return false;
                },
            };
        },
    });

    /* ───────── المهام الدورية والعمّال ───────── */
    const timers = [];
    const safe = async (fn) => { try { await fn(); } catch (e) { log({ level: 'error', msg: `scheduler: ${e.message}` }); } };
    if (!opts.noScheduler) {
        timers.push(setInterval(() => safe(pruneUploads), 3600_000));
        timers.push(setInterval(() => safe(() => app.integrations.deliverWebhooks()), 30_000));
        timers.push(setInterval(() => safe(() => (app.storage.paused ? null : app.zoom.processQueue())), 15_000));
        timers.push(setInterval(() => safe(() => app.storage.tick()), 5 * 60_000));
        timers.push(setInterval(() => safe(() => run(db, "DELETE FROM integration_logs WHERE at < datetime('now', '-90 days')")), 24 * 3600_000));
        timers.push(setInterval(() => safe(() => run(db, 'DELETE FROM sessions WHERE revoked = 1 OR last_seen < ?', Date.now() - 30 * 86400_000)), 6 * 3600_000));
    }
    // التخزين أولاً: إن كانت السياسة NFS يُركَّب قبل أن يكتب أي عامل
    app.ready = safe(() => app.storage.init());
    if (!opts.noWorkers && !cfg.noWorkers) app.pipeline.start();

    return {
        app, server, db, router: r,
        close() { timers.forEach(clearInterval); app.pipeline.stop(); app.hub.close(); server.close(); try { db.close(); } catch { /* ignore */ } },
    };
}

/** القيم الأساسية عند أول تشغيل: الأدوار، والبيانات التجريبية عند الطلب. */
function bootstrap(app) {
    const { db } = app;
    const names = { super_admin: ['مدير النظام', 'Super Admin'], editor: ['محرر', 'Editor'], archivist: ['أرشيفي', 'Archivist'], member: ['منسوب', 'Member'] };
    for (const role of DEFAULT_ROLES) {
        if (!one(db, 'SELECT id FROM roles WHERE key = ?', role.key)) run(db, 'INSERT INTO roles (key, name_ar, name_en, system, permissions) VALUES (?,?,?,1,?)', role.key, names[role.key][0], names[role.key][1], JSON.stringify(role.permissions));
    }
    if (app.cfg.seedDemo && !one(db, 'SELECT id FROM collections LIMIT 1')) {
        const n = seedDemo(app);
        app.log({ msg: 'demo data seeded', ...n });
    }
}

/** مسارات الـ CRUD العامة (تُسجّل أخيراً لتسبقها المسارات المخصصة). */
function registerResourceRoutes(r, app) {
    const R = app.resources;
    const names = Object.keys(RESOURCES);
    const res = (ctx) => { if (!names.includes(ctx.params.resource)) throw new HttpError(404, 'not_found'); return ctx.params.resource; };
    const body = (ctx) => readJson(ctx.req, 2_000_000);
    r.get('/api/v1/options/:resource', { tag: 'resources', summary: 'خيارات القوائم المنسدلة لمورد مرتبط' }, (ctx) => R.options(ctx, res(ctx)));
    r.get('/api/v1/:resource', { tag: 'resources', summary: 'قائمة مع بحث (q) وفلاتر (f_<حقل>) وترتيب (sort, dir) وترقيم (page, size)' }, (ctx) => R.list(ctx, res(ctx)));
    r.get('/api/v1/:resource/export', { tag: 'resources', summary: 'تصدير (format=xlsx|csv)' }, (ctx) => ({ __file: R.exportRows(ctx, res(ctx), ctx.query.format === 'csv' ? 'csv' : 'xlsx', ctx.query.labels ? JSON.parse(ctx.query.labels) : null) }));
    r.post('/api/v1/:resource', { tag: 'resources', summary: 'إنشاء' }, async (ctx) => R.create(ctx, res(ctx), await body(ctx)));
    r.get('/api/v1/:resource/:id', { tag: 'resources', summary: 'عرض' }, (ctx) => R.get(ctx, res(ctx), ctx.params.id));
    r.put('/api/v1/:resource/:id', { tag: 'resources', summary: 'تعديل' }, async (ctx) => R.update(ctx, res(ctx), ctx.params.id, await body(ctx)));
    r.del('/api/v1/:resource/:id', { tag: 'resources', summary: 'حذف' }, (ctx) => R.remove(ctx, res(ctx), ctx.params.id));
}

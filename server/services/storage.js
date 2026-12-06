// مرئي — تخزين الوسائط من الإعدادات، بنفس أسلوب صفحة Media Storage في HARMAN:
//   • السياسة: تخزين محلي فقط، أو تخزين شبكي فقط (NFS).
//   • عنوان خادم NFS ومجلده ← مرئي يركّب المجلد بنفسه (مساعد mari-nfs بصلاحية root عبر sudo) دون تعديل .env.
//   • «اختبار» يمر بخطوات واضحة: الوصول للخادم، التركيب، الكتابة والقراءة، المساحة، ووجود أرشيف سابق.
//   • مزامنة الأرشيف عند تغيير التخزين (نسخ الأصول ومقاطع البث للمكان الجديد ثم التحويل)، مع إيقاف المعالجة والرفع مؤقتاً.
//   • تنبيه بالبريد والرسائل النصية عندما تصل المساحة المتبقية للحد المضبوط (10–500 GB)، أو عند انقطاع التخزين.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fail, readJson } from '../http.js';
import { designForAudit } from '../../shared/page-design.js';

export const POLICIES = ['local', 'nfs'];
const GB = 1024 ** 3;
const MARKER = '.mari-storage';
const DATA_DIRS = ['originals', 'renditions'];
const SERVER_RX = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const FOLDER_RX = /^\/[A-Za-z0-9._/-]{0,250}$/;
export const DEFAULTS = { policy: 'local', server: '', folder: '', sync: false, warn_gb: 10 };

/** يتحقق من الإعداد ويُرجع نسخة نظيفة أو يرمي أخطاء الحقول. */
export function cleanStorage(b) {
    const errors = [];
    const s = { ...DEFAULTS };
    s.policy = POLICIES.includes(b?.policy) ? b.policy : (errors.push({ field: 'policy', code: 'invalid' }), 'local');
    s.server = String(b?.server ?? '').trim();
    s.folder = String(b?.folder ?? '').trim().replace(/\/+$/, '') || '';
    s.sync = !!b?.sync;
    const w = Number(b?.warn_gb ?? 10);
    if (!Number.isInteger(w) || w < 10 || w > 500) errors.push({ field: 'warn_gb', code: 'range' });
    else s.warn_gb = w;
    if (s.policy === 'nfs') {
        if (!s.server) errors.push({ field: 'server', code: 'required' }); else if (!SERVER_RX.test(s.server)) errors.push({ field: 'server', code: 'invalid' });
        if (!s.folder) errors.push({ field: 'folder', code: 'required' }); else if (!FOLDER_RX.test(s.folder) || s.folder.includes('..')) errors.push({ field: 'folder', code: 'invalid' });
    }
    if (errors.length) fail(422, 'invalid', { errors });
    return s;
}

/** يحوّل رسالة mount/sudo إلى رمز مفهوم مع تلميح في الواجهة. */
export function mountError(text) {
    const m = String(text || '').toLowerCase();
    if (/sudo|no such file or directory.*mari-nfs|enoent|not found.*helper|a password is required/.test(m) && !/mount\.nfs/.test(m)) return 'no_helper';
    if (/access denied|permission denied by server|not allowed/.test(m)) return 'access_denied';
    if (/no such file or directory/.test(m)) return 'no_folder';
    if (/operation not permitted|must be superuser|only root|permission denied/.test(m)) return 'no_permission';
    if (/timed out|timeout|no route|unreachable|connection refused|could not resolve|name or service not known/.test(m)) return 'unreachable';
    if (/bad server|bad folder/.test(m)) return 'invalid';
    return 'mount_failed';
}

export function makeStorage(app) {
    const { cfg } = app;
    const localDir = cfg.localMediaDir || cfg.mediaDir;
    cfg.localMediaDir = localDir;
    // Linux: نقطتا تركيب ثابتتان. Windows: «Client for NFS» يفتح المجلد بمسار UNC مباشرة (\\الخادم\المجلد) دون تركيب.
    const WIN = (cfg.nfs.platform || process.platform) === 'win32';
    const uncOf = (server, folder) => (cfg.nfs.uncPrefix ? path.join(cfg.nfs.uncPrefix, server, folder) : `\\\\${server}${folder.replace(/\//g, '\\')}`);
    const pathFor = (server, folder, t) => (WIN ? uncOf(server, folder) : path.join(cfg.nfs.mountRoot, t === 'test' ? 'mari-nfs-test' : 'mari-nfs'));
    const mainPath = () => { const s = settings(); return pathFor(s.server, s.folder, 'main'); };
    const state = { paused: false, reason: null, mounted: false, healthy: true, sync: null, lastWarnAt: 0, lastDownAt: 0, lastCheck: null };
    const settings = () => ({ ...DEFAULTS, ...app.getSetting('storage', {}) });
    const log = (msg, level = 'info') => app.log?.({ level, msg: `storage: ${msg}` });
    const publish = () => app.hub?.publish('dashboard', 'storage', status());

    /** يشغّل المساعد (sudo -n mari-nfs …) ويُرجع { ok, out, err }. */
    function helper(args, timeout = 40_000) {
        const [bin, argv] = cfg.nfs.sudo ? ['sudo', ['-n', cfg.nfs.helper, ...args]] : [cfg.nfs.helper, args];
        return new Promise((resolve) => {
            execFile(bin, argv, { timeout, env: { ...process.env, MARI_NFS_ROOT: cfg.nfs.mountRoot } }, (e, out, err) => resolve({ ok: !e, out: String(out || '').trim(), err: String(err || e?.message || '').trim() }));
        });
    }
    const nfsClientOk = () => {
        const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
        return ['nfsclnt.exe', 'mount.exe'].some((f) => fs.existsSync(path.join(sys, f)));
    };
    async function winOpen(server, folder) {
        if (!cfg.nfs.skipClientCheck && !nfsClientOk()) return { ok: false, err: 'Client for NFS is not installed', code: 'no_nfs_client' };
        const unc = uncOf(server, folder);
        const timeout = new Promise((r) => setTimeout(() => r({ ok: false, err: `timed out opening ${unc}`, code: 'unreachable' }), 25_000).unref?.());
        const open = fs.promises.readdir(unc).then(() => ({ ok: true }), (e) => ({ ok: false, err: `${e.code}: ${e.message}`,
            code: e.code === 'ENOENT' ? 'no_folder' : e.code === 'EACCES' || e.code === 'EPERM' ? 'access_denied' : 'mount_failed' }));
        return Promise.race([open, timeout]);
    }
    const mount = (server, folder, target) => (WIN ? winOpen(server, folder) : helper(['mount', server, folder, target]));
    const umount = (target) => (WIN ? Promise.resolve({ ok: true }) : helper(['umount', target]));
    const errCode = (m) => m.code || mountError(m.err);

    function reach(host, port = cfg.nfs.port, ms = 5000) {
        return new Promise((resolve) => {
            const t0 = Date.now();
            const sock = net.connect({ host, port });
            let local = null;
            const done = (ok, code) => { sock.destroy(); resolve({ ok, code, ms: Date.now() - t0, local }); };
            sock.setTimeout(ms, () => done(false, 'ETIMEDOUT'));
            sock.once('connect', () => { local = sock.localAddress?.replace(/^::ffff:/, '') || null; done(true); });
            sock.once('error', (e) => done(false, e.code));
        });
    }
    async function space(dir) {
        try { const s = await fs.promises.statfs(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
    }
    const hasArchive = (dir) => DATA_DIRS.some((d) => { try { return fs.readdirSync(path.join(dir, d)).length > 0; } catch { return false; } });
    const markerOk = (dir) => fs.existsSync(path.join(dir, MARKER));
    function prepare(dir, info) {
        for (const d of [...DATA_DIRS, 'uploads']) fs.mkdirSync(path.join(dir, d), { recursive: true });
        fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ app: 'mari', ...info, at: new Date().toISOString() }));
    }

    /** «اختبار»: خطوات مرئية بنتيجة كل خطوة. لا يغيّر التخزين الحالي. */
    async function test(input) {
        const s = cleanStorage({ ...input, policy: 'nfs' });
        const steps = [];
        const step = (key, ok, extra = {}) => { steps.push({ key, ok, ...extra }); return ok; };
        const r = await reach(s.server);
        if (!step('reach', r.ok, { ms: r.ms, local: r.local, code: r.ok ? null : r.code === 'ECONNREFUSED' ? 'no_nfs_service' : 'unreachable' })) return { ok: false, steps };
        // إن كان هذا الإعداد مركّباً الآن كتخزين أساسي نختبره في مكانه
        const cur = settings();
        const inUse = cur.policy === 'nfs' && cur.server === s.server && cur.folder === s.folder && state.mounted;
        const dir = pathFor(s.server, s.folder, inUse ? 'main' : 'test');
        if (!inUse) {
            const m = await mount(s.server, s.folder, 'test');
            if (!step('mount', m.ok, { code: m.ok ? null : errCode(m), detail: m.ok ? null : m.err.slice(0, 300) })) return { ok: false, steps };
        } else step('mount', true, { in_use: true });
        try {
            const f = path.join(dir, `.mari-test-${crypto.randomBytes(6).toString('hex')}`);
            const payload = crypto.randomBytes(64 * 1024);
            let wrote = false;
            try {
                const t0 = Date.now();
                fs.writeFileSync(f, payload);
                wrote = true;
                const back = fs.readFileSync(f);
                fs.unlinkSync(f);
                step('write', back.equals(payload), { ms: Date.now() - t0, code: back.equals(payload) ? null : 'mismatch' });
            } catch (e) {
                if (wrote) try { fs.unlinkSync(f); } catch { /* */ }
                step('write', false, { code: e.code === 'EROFS' ? 'read_only' : e.code === 'EACCES' || e.code === 'EPERM' ? 'not_writable' : 'io_error', detail: e.message, uid: process.getuid?.() });
            }
            const sp = await space(dir);
            step('space', !!sp && sp.free >= s.warn_gb * GB, { free: sp?.free ?? null, total: sp?.total ?? null, warn: !!sp && sp.free < s.warn_gb * GB });
            step('archive', true, { existing: hasArchive(dir) });
        } finally {
            if (!inUse) await umount('test');
        }
        const ok = steps.every((x) => x.ok || x.key === 'space');
        return { ok, steps };
    }

    /* ───────── المزامنة ───────── */
    function listFiles(root) {
        const out = [];
        const walk = (d) => {
            let es;
            try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
            for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.isFile()) out.push(f); }
        };
        for (const d of DATA_DIRS) walk(path.join(root, d));
        return out;
    }
    /** ينسخ ما ينقص (أو يختلف حجمه) فقط، فالمزامنة المتقطعة تكمل من حيث توقفت. القوائم آخراً. */
    async function syncDirs(from, to) {
        const files = listFiles(from).sort((a, b) => /\.(m3u8|mpd)$/.test(a) - /\.(m3u8|mpd)$/.test(b));
        const total = files.reduce((n, f) => n + fs.statSync(f).size, 0);
        state.sync = { files: files.length, done: 0, bytes: total, copied: 0, started: new Date().toISOString() };
        let last = 0;
        for (const f of files) {
            const dest = path.join(to, path.relative(from, f));
            const size = fs.statSync(f).size;
            let same = false;
            try { same = fs.statSync(dest).size === size; } catch { /* غير موجود */ }
            if (!same) {
                await fs.promises.mkdir(path.dirname(dest), { recursive: true });
                await fs.promises.copyFile(f, `${dest}.part`);
                await fs.promises.rename(`${dest}.part`, dest);
            }
            state.sync.done++;
            state.sync.copied += size;
            if (Date.now() - last > 1000) { last = Date.now(); publish(); }
        }
        return { files: files.length, bytes: total };
    }

    /**
     * يحفظ الإعداد. إن تغيّر مكان التخزين: يختبره أولاً (ويرفض إن فشل)، ثم يبدأ التحويل في الخلفية
     * (قد تستغرق المزامنة ساعات) ويُرجع فوراً؛ التقدم يصل عبر WebSocket و GET /api/v1/storage.
     */
    async function start(next, actor) {
        if (state.paused && state.reason !== 'unavailable') fail(409, 'storage_busy');
        const prev = settings();
        const sameTarget = prev.policy === next.policy && (next.policy === 'local' || (prev.server === next.server && prev.folder === next.folder));
        if (sameTarget) {
            app.setSetting('storage', next);
            await checkSpace(true);
            publish();
            return { switched: false };
        }
        if (next.policy === 'nfs') {
            const t = await test(next);
            if (!t.ok) fail(422, 'storage_test_failed', { steps: t.steps });
        }
        state.paused = true;
        state.reason = next.sync ? 'syncing' : 'switching';
        state.sync = next.sync ? { files: 0, done: 0, bytes: 0, copied: 0, started: new Date().toISOString() } : null;
        state.applyError = null;
        state.job = apply(prev, next, actor).catch((e) => { state.applyError = { code: e.code || 'failed', message: e.message, steps: e.steps || null, at: new Date().toISOString() }; log(`switch failed: ${e.message}`, 'error'); publish(); });
        publish();
        return { switched: true, started: true };
    }
    async function apply(prev, next, actor) {
        const from = cfg.mediaDir;
        try {
            await app.pipeline?.settle?.(15 * 60_000);
            let dest;
            if (next.policy === 'nfs') {
                // من NFS إلى NFS آخر: نركّب الجديد مؤقتاً على نقطة الاختبار للنسخ
                const viaTest = prev.policy === 'nfs' && state.mounted;
                const target = viaTest ? 'test' : 'main';
                const m = await mount(next.server, next.folder, target);
                if (!m.ok) fail(422, 'storage_test_failed', { steps: [{ key: 'mount', ok: false, code: errCode(m), detail: m.err.slice(0, 300) }] });
                dest = pathFor(next.server, next.folder, target);
                prepare(dest, { server: next.server, folder: next.folder });
                if (next.sync) await syncDirs(from, dest);
                if (viaTest) {
                    await umount('test');
                    await umount('main');
                    const m2 = await mount(next.server, next.folder, 'main');
                    if (!m2.ok) fail(422, 'storage_test_failed', { steps: [{ key: 'mount', ok: false, code: errCode(m2), detail: m2.err.slice(0, 300) }] });
                    dest = pathFor(next.server, next.folder, 'main');
                }
                state.mounted = true;
            } else {
                dest = localDir;
                prepare(dest, { local: true });
                if (next.sync) await syncDirs(from, dest);
            }
            cfg.mediaDir = dest;
            if (next.policy === 'local' && prev.policy === 'nfs') { await umount('main'); state.mounted = false; }
            app.setSetting('storage', next);
            if (state.sync) state.sync.finished = new Date().toISOString();
            app.audit.record(actor, 'storage.switch', 'settings', 'storage', designForAudit(prev), designForAudit({ ...next, synced: state.sync ? { files: state.sync.files, bytes: state.sync.bytes } : null }));
            log(`switched ${from} → ${dest}${next.sync ? ' (synced)' : ''}`);
            return { switched: true, synced: next.sync ? { files: state.sync.files, bytes: state.sync.bytes } : null };
        } catch (e) {
            if (state.sync) state.sync.error = e.message;
            throw e;
        } finally {
            state.paused = false;
            state.reason = null;
            state.healthy = true;
            await checkSpace(true);
            publish();
            setTimeout(() => { if (state.sync?.finished || state.sync?.error) { state.sync = null; publish(); } }, 30_000).unref?.();
        }
    }

    /* ───────── المراقبة ───────── */
    /** عند التشغيل: إن كانت السياسة NFS نركّبه قبل السماح بالكتابة (لا نكتب أبداً في مجلد التركيب الفارغ). */
    async function init() {
        const s = settings();
        if (s.policy !== 'nfs') { cfg.mediaDir = localDir; return; }
        cfg.mediaDir = mainPath();
        await ensureMounted();
    }
    async function ensureMounted() {
        const s = settings();
        if (s.policy !== 'nfs') return true;
        const dir = mainPath();
        // مركّب مسبقاً (من عملية الخادم، أو أمر cli داخل نفس الحاوية): لا نعيد التركيب
        if (!state.mounted && markerOk(dir)) state.mounted = true;
        if (state.mounted && markerOk(dir)) { if (state.paused && state.reason === 'unavailable') { state.paused = false; state.reason = null; state.healthy = true; publish(); } return true; }
        const m = await mount(s.server, s.folder, 'main');
        if (m.ok) {
            try { prepare(dir, { server: s.server, folder: s.folder }); } catch (e) { m.ok = false; m.err = e.message; }
        }
        state.mounted = m.ok;
        state.healthy = m.ok;
        state.paused = !m.ok;
        state.reason = m.ok ? null : 'unavailable';
        state.lastError = m.ok ? null : { code: errCode(m), detail: m.err.slice(0, 300), at: new Date().toISOString() };
        if (!m.ok) {
            log(`NFS ${s.server}:${s.folder} unavailable: ${m.err}`, 'error');
            if (Date.now() - state.lastDownAt > 6 * 3600_000) { state.lastDownAt = Date.now(); app.notify?.storage('down', { server: s.server, folder: s.folder, reason: state.lastError.code }); }
        } else log(`NFS ${s.server}:${s.folder} mounted`);
        publish();
        return m.ok;
    }
    /** المساحة المتبقية مقابل حد التنبيه — بريد ورسالة نصية مرة كل 24 ساعة كحد أقصى. */
    async function checkSpace(silent = false) {
        const s = settings();
        const sp = await space(cfg.mediaDir);
        state.lastCheck = { at: new Date().toISOString(), ...(sp || {}) };
        if (!sp) return null;
        const low = sp.free < s.warn_gb * GB;
        state.low = low;
        if (low && !silent && Date.now() - state.lastWarnAt > 24 * 3600_000) {
            state.lastWarnAt = Date.now();
            app.notify?.storage('low', { free_gb: (sp.free / GB).toFixed(1), total_gb: (sp.total / GB).toFixed(0), threshold: s.warn_gb, where: s.policy === 'nfs' ? `${s.server}:${s.folder}` : cfg.mediaDir });
            log(`low space: ${(sp.free / GB).toFixed(1)} GB free (threshold ${s.warn_gb} GB)`, 'warn');
        }
        return sp;
    }
    async function tick() {
        const s = settings();
        if (s.policy === 'nfs' && !(state.sync && !state.sync.finished)) {
            if (!markerOk(mainPath())) state.mounted = false;
            if (!state.mounted || state.reason === 'unavailable') await ensureMounted();
        }
        await checkSpace();
    }

    function status() {
        const s = settings();
        return {
            settings: s, policy: s.policy, root: cfg.mediaDir, local_dir: localDir, mount_point: s.policy === 'nfs' ? mainPath() : null, platform: WIN ? 'windows' : 'linux',
            mounted: s.policy === 'nfs' ? state.mounted : null, healthy: state.healthy, paused: state.paused, reason: state.reason,
            sync: state.sync, last_error: state.lastError || null, apply_error: state.applyError || null, space: state.lastCheck, low: !!state.low, uid: process.getuid?.() ?? null,
        };
    }

    const wait = () => state.job || Promise.resolve();
    return { init, test, start, wait, tick, status, checkSpace, ensureMounted, get paused() { return state.paused; }, pathFor, _state: state };
}

export function registerStorage(r, app) {
    const S = app.storage;
    r.get('/api/v1/storage', { tag: 'storage', summary: 'تخزين الوسائط: السياسة والحالة والمساحة' }, async (ctx) => {
        app.auth.need(ctx, 'settings', 'view');
        await S.checkSpace(true);
        return S.status();
    });
    r.post('/api/v1/storage/test', { tag: 'storage', summary: 'اختبار مجلد NFS: الوصول، التركيب، الكتابة، المساحة' }, async (ctx) => {
        app.auth.need(ctx, 'settings', 'update');
        if (app.limited('storage-test:' + ctx.ip, 10, 60_000)) fail(429, 'slow_down');
        return S.test(await readJson(ctx.req));
    });
    r.put('/api/v1/storage', { tag: 'storage', summary: 'حفظ إعدادات التخزين (يركّب ويزامن ويحوّل عند التغيير)' }, async (ctx) => {
        app.auth.need(ctx, 'settings', 'update');
        const next = cleanStorage(await readJson(ctx.req));
        const before = { ...DEFAULTS, ...app.getSetting('storage', {}) };
        const r2 = await S.start(next, app.auth.actorOf(ctx));
        if (!r2.switched) app.audit.record(app.auth.actorOf(ctx), 'settings.storage', 'settings', 'storage', before, next);
        return { ok: true, ...r2, status: S.status() };
    });
}

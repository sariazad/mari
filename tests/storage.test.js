// مرئي — اختبارات تخزين الوسائط من الإعدادات (مثل HARMAN): التحقق، «اختبار» بخطواته، التحويل مع المزامنة،
// إعادة التركيب بعد الانقطاع، إيقاف الرفع أثناء عدم التوفر، وتنبيه المساحة. التركيب بمساعد وهمي بنفس الواجهة.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, login, makeUser } from './helpers.js';
import { mountError, cleanStorage } from '../server/services/storage.js';

const FAKE = path.resolve('tests/fixtures/fake-nfs.sh');
const POSIX = process.platform !== 'win32';
let S, admin, editor, nfsPort, nfsServer, root;
beforeAll(async () => {
    if (!POSIX) return;
    nfsServer = net.createServer((s) => s.end());
    await new Promise((r) => nfsServer.listen(0, '127.0.0.1', r));
    nfsPort = nfsServer.address().port;
    S = await startServer({ config: (dir) => ({ nfs: { helper: FAKE, sudo: false, mountRoot: path.join(dir, 'mnt'), port: nfsPort } }) });
    root = path.join(S.dir, 'mnt');
    fs.mkdirSync(path.join(root, 'remote', 'mari-media'), { recursive: true });
    makeUser(S.app, 'admin@ksu.edu.sa', 'super_admin');
    makeUser(S.app, 'editor@ksu.edu.sa', 'editor');
    [admin, editor] = await Promise.all(['admin', 'editor'].map((u) => login(S.base, `${u}@ksu.edu.sa`)));
});
afterAll(() => { S?.close(); nfsServer?.close(); });

describe('التحقق ورسائل التركيب', () => {
    it('يحوّل رسائل mount.nfs لرموز مفهومة', () => {
        expect(mountError('mount.nfs: access denied by server while mounting 10.0.0.1:/x')).toBe('access_denied');
        expect(mountError('mount.nfs: mounting x:/y failed, reason given by server: No such file or directory')).toBe('no_folder');
        expect(mountError('mount.nfs: Connection timed out')).toBe('unreachable');
        expect(mountError('mount: /mnt/mari-nfs: permission denied.')).toBe('no_permission');
        expect(mountError('mount.nfs: Operation not permitted')).toBe('no_permission');
        expect(mountError('sudo: a password is required')).toBe('no_helper');
        expect(mountError('spawn sudo ENOENT')).toBe('no_helper');
    });
    it('يرفض القيم غير الصالحة', () => {
        expect(() => cleanStorage({ policy: 'nfs', server: '', folder: '' })).toThrow();
        expect(() => cleanStorage({ policy: 'nfs', server: '1.2.3.4;rm', folder: '/x' })).toThrow();
        expect(() => cleanStorage({ policy: 'nfs', server: '1.2.3.4', folder: '/a/../etc' })).toThrow();
        expect(() => cleanStorage({ policy: 'local', warn_gb: 5 })).toThrow();
        expect(cleanStorage({ policy: 'nfs', server: '10.190.32.69', folder: '/DeskAlerts-media/', warn_gb: 10 })).toMatchObject({ folder: '/DeskAlerts-media' });
    });
});

describe.skipIf(!POSIX)('اختبار مجلد NFS', () => {
    it('خطوات النجاح', async () => {
        const r = await admin.post('/api/v1/storage/test', { server: '127.0.0.1', folder: '/mari-media' });
        expect(r.status).toBe(200);
        expect(r.data.ok).toBe(true);
        expect(r.data.steps.map((s) => s.key)).toEqual(['reach', 'mount', 'write', 'space', 'archive']);
        expect(r.data.steps.find((s) => s.key === 'archive').existing).toBe(false);
        expect(fs.readdirSync(path.join(root, 'remote', 'mari-media'))).toEqual([]);
        expect(fs.lstatSync(path.join(root, 'mari-nfs-test')).isSymbolicLink()).toBe(false);
    });
    it('الخادم يرفض / المجلد غير موجود — والصلاحية مطلوبة', async () => {
        let r = await admin.post('/api/v1/storage/test', { server: 'localhost', folder: '/mari-media' });
        expect(r.data.ok).toBe(false);
        expect(r.data.steps.at(-1)).toMatchObject({ key: 'mount', ok: false, code: 'access_denied' });
        r = await admin.post('/api/v1/storage/test', { server: '127.0.0.1', folder: '/missing' });
        expect(r.data.steps.at(-1)).toMatchObject({ key: 'mount', code: 'no_folder' });
        expect((await editor.post('/api/v1/storage/test', { server: '127.0.0.1', folder: '/mari-media' })).status).toBe(403);
        expect((await admin.post('/api/v1/storage/test', { server: '127.0.0.1', folder: 'relative' })).status).toBe(422);
    });
});

describe.skipIf(!POSIX)('التحويل والمزامنة', () => {
    it('من المحلي إلى NFS مع مزامنة الأرشيف', async () => {
        const local = S.app.cfg.mediaDir;
        const f = path.join(local, 'renditions', 'abcdefgh12', 'cmaf', 'master.m3u8');
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, '#EXTM3U');
        fs.mkdirSync(path.join(local, 'originals', 'abcdefgh12'), { recursive: true });
        fs.writeFileSync(path.join(local, 'originals', 'abcdefgh12', 'source.mp4'), Buffer.alloc(200_000, 1));
        const r = await admin.put('/api/v1/storage', { policy: 'nfs', server: '127.0.0.1', folder: '/mari-media', sync: true, warn_gb: 10 });
        expect(r.status).toBe(200);
        expect(r.data.switched).toBe(true);
        expect(r.data.status.paused).toBe(true);
        // أثناء التحويل يُرفض بدء رفع جديد
        await S.app.storage.wait();
        const st = (await admin.get('/api/v1/storage')).data;
        expect(st.paused).toBe(false);
        expect(st.mounted).toBe(true);
        expect(st.root).toBe(path.join(root, 'mari-nfs'));
        expect(st.sync).toMatchObject({ files: 2, done: 2 });
        const remote = path.join(root, 'remote', 'mari-media');
        expect(fs.readFileSync(path.join(remote, 'renditions', 'abcdefgh12', 'cmaf', 'master.m3u8'), 'utf8')).toBe('#EXTM3U');
        expect(fs.statSync(path.join(remote, 'originals', 'abcdefgh12', 'source.mp4')).size).toBe(200_000);
        expect(fs.existsSync(path.join(remote, '.mari-storage'))).toBe(true);
        expect(S.app.paths.original('abcdefgh12', 'mp4')).toBe(path.join(root, 'mari-nfs', 'originals', 'abcdefgh12', 'source.mp4'));
        const t = await admin.post('/api/v1/storage/test', { server: '127.0.0.1', folder: '/mari-media' });
        expect(t.data.steps.find((s) => s.key === 'mount').in_use).toBe(true);
        expect(t.data.steps.find((s) => s.key === 'archive').existing).toBe(true);
    });
    it('بعد انقطاع التركيب: يتوقف الرفع، ثم يعيد التركيب تلقائياً', async () => {
        const remote = path.join(root, 'remote', 'mari-media');
        const notices = [];
        const orig = S.app.notify.storage;
        S.app.notify.storage = (kind, p) => notices.push([kind, p]);
        fs.renameSync(remote, `${remote}-gone`);
        await S.app.storage.tick();
        expect(S.app.storage.paused).toBe(true);
        expect(S.app.storage.status().last_error.code).toBe('no_folder');
        expect(notices[0][0]).toBe('down');
        const up = await admin.raw('POST', '/api/v1/tus', undefined, { 'upload-length': '10', 'tus-resumable': '1.0.0' });
        expect(up.status).toBe(503);
        fs.renameSync(`${remote}-gone`, remote);
        await S.app.storage.tick();
        expect(S.app.storage.paused).toBe(false);
        S.app.notify.storage = orig;
    });
    it('تنبيه المساحة المنخفضة مرة واحدة', async () => {
        const notices = [];
        const orig = S.app.notify.storage;
        S.app.notify.storage = (kind, p) => notices.push([kind, p]);
        await admin.put('/api/v1/storage', { policy: 'nfs', server: '127.0.0.1', folder: '/mari-media', sync: false, warn_gb: 500 });
        const free = (await fs.promises.statfs(S.app.cfg.mediaDir)).bavail * (await fs.promises.statfs(S.app.cfg.mediaDir)).bsize;
        await S.app.storage.tick();
        await S.app.storage.tick();
        const low = free < 500 * 1024 ** 3;
        expect(notices.filter(([k]) => k === 'low').length).toBe(low ? 1 : 0);
        expect(S.app.storage.status().low).toBe(low);
        S.app.notify.storage = orig;
    });
    it('العودة للتخزين المحلي تفك التركيب', async () => {
        const r = await admin.put('/api/v1/storage', { policy: 'local', sync: false, warn_gb: 10 });
        expect(r.data.switched).toBe(true);
        await S.app.storage.wait();
        const st = S.app.storage.status();
        expect(st.root).toBe(st.local_dir);
        expect(fs.lstatSync(path.join(root, 'mari-nfs')).isSymbolicLink()).toBe(false);
        expect(S.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'storage.switch'").get().n).toBe(2);
    });
});

// برنامج التشغيل على Windows («Client for NFS» بمسار UNC) — يُختبر على كل الأنظمة بمجلد محلي بدل \\الخادم\المجلد
describe('Windows: NFS بمسار UNC', () => {
    let W, wadmin, wport, wsrv, unc;
    beforeAll(async () => {
        wsrv = net.createServer((s) => s.end());
        await new Promise((r) => wsrv.listen(0, '127.0.0.1', r));
        wport = wsrv.address().port;
        W = await startServer({ config: (dir) => ({ nfs: { platform: 'win32', skipClientCheck: true, uncPrefix: path.join(dir, 'unc'), port: wport, mountRoot: path.join(dir, 'mnt') } }) });
        unc = path.join(W.dir, 'unc', '127.0.0.1', 'mari-media');
        fs.mkdirSync(unc, { recursive: true });
        makeUser(W.app, 'admin@ksu.edu.sa', 'super_admin');
        wadmin = await login(W.base, 'admin@ksu.edu.sa');
    });
    afterAll(() => { W?.close(); wsrv?.close(); });
    it('الاختبار والتحويل والمراقبة', async () => {
        let r = await wadmin.post('/api/v1/storage/test', { server: '127.0.0.1', folder: '/missing' });
        expect(r.data.steps.at(-1)).toMatchObject({ key: 'mount', code: 'no_folder' });
        r = await wadmin.post('/api/v1/storage/test', { server: '127.0.0.1', folder: '/mari-media' });
        expect(r.data.ok).toBe(true);
        fs.mkdirSync(path.join(W.app.cfg.mediaDir, 'originals', 'winuid0001'), { recursive: true });
        fs.writeFileSync(path.join(W.app.cfg.mediaDir, 'originals', 'winuid0001', 'source.mp4'), 'x');
        r = await wadmin.put('/api/v1/storage', { policy: 'nfs', server: '127.0.0.1', folder: '/mari-media', sync: true, warn_gb: 10 });
        expect(r.data.switched).toBe(true);
        await W.app.storage.wait();
        const st = W.app.storage.status();
        expect(st.platform).toBe('windows');
        expect(st.root).toBe(unc);
        expect(fs.readFileSync(path.join(unc, 'originals', 'winuid0001', 'source.mp4'), 'utf8')).toBe('x');
        fs.renameSync(unc, `${unc}-gone`);
        W.app.notify.storage = () => {};
        await W.app.storage.tick();
        expect(W.app.storage.paused).toBe(true);
        fs.renameSync(`${unc}-gone`, unc);
        await W.app.storage.tick();
        expect(W.app.storage.paused).toBe(false);
    });
});

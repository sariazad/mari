// مرئي — أدوات الاختبار: خادم حقيقي على منفذ عشوائي بقاعدة في الذاكرة ومجلد وسائط مؤقت، وعميل HTTP بالكوكيز.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { seedDemo } from '../server/seed.js';
import { hashPassword } from '../server/security.js';
import { one, run, all } from '../server/db.js';

export const PASS = 'Test-Pass-2026!x';

export async function startServer({ seed = true, workers = false, log = () => {}, config = {} } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mari-test-'));
    const inst = createApp({
        dbFile: ':memory:', dataDir: dir, mediaDir: path.join(dir, 'media'), scratchDir: path.join(dir, 'scratch'),
        secret: 'test-secret-'.padEnd(64, 'x'), seedDemo: false, noWorkers: !workers, noScheduler: true, log, publicUrl: 'http://localhost', x264Preset: 'ultrafast', ...(typeof config === 'function' ? config(dir) : config),
    });
    if (seed) seedDemo(inst.app);
    await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${inst.server.address().port}`;
    const close = () => { inst.close(); fs.rmSync(dir, { recursive: true, force: true }); };
    return { ...inst, db: inst.app.db, base, dir, close };
}

/** مستخدم بكلمة مرور معروفة ودور (اختياري) بنطاق كل المجموعات أو مجموعة واحدة. */
export function makeUser(app, email, role = null, collectionId = null) {
    const id = Number(run(app.db, 'INSERT INTO users (name, email, pass_hash) VALUES (?,?,?)', email.split('@')[0], email, hashPassword(PASS)).lastInsertRowid);
    if (role) run(app.db, 'INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) VALUES (?, (SELECT id FROM roles WHERE key = ?), ?, ?)', id, role, collectionId ? 'collection' : 'all', collectionId);
    return id;
}

export function client(base) {
    let cookie = '';
    async function call(method, p, body, extra = {}) {
        const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-requested-with': 'mari', ...(cookie ? { cookie } : {}), ...extra }, body: body !== undefined ? JSON.stringify(body) : undefined });
        for (const sc of res.headers.getSetCookie?.() || []) {
            const kv = sc.split(';')[0];
            const name = kv.split('=')[0];
            cookie = [...cookie.split('; ').filter((c) => c && !c.startsWith(`${name}=`)), kv].join('; ');
        }
        const type = res.headers.get('content-type') || '';
        const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
        return { status: res.status, data, headers: res.headers };
    }
    return {
        get: (p, e) => call('GET', p, undefined, e), post: (p, b, e) => call('POST', p, b ?? {}, e), put: (p, b, e) => call('PUT', p, b ?? {}, e), del: (p, e) => call('DELETE', p, undefined, e),
        raw: call, get cookie() { return cookie; }, set cookie(v) { cookie = v; },
    };
}

export async function login(base, email) {
    const c = client(base);
    const r = await c.post('/api/v1/auth/login', { login: email, password: PASS });
    if (r.status !== 200) throw new Error(`login ${email}: ${r.status} ${JSON.stringify(r.data)}`);
    return c;
}
export { one, run, all };

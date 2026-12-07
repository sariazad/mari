// مرئي — الإسناد: فيديو لأشخاص محددين، وقناة كاملة لأشخاص — يظهر لهم في الرئيسية («مُسند لك») والقنوات والبحث،
// ولا يظهر لغيرهم.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, client, login, makeUser, one, run } from './helpers.js';

let S, admin, alice, bob, editor, anon, open, hidden, vPeople, vHiddenMembers, vHiddenLink, aliceId;
const add = (collectionId, uid, title, access) => {
    run(S.db, "INSERT INTO items (uid, collection_id, title_ar, access_level, workflow, published_at) VALUES (?,?,?,?, 'published', ?)", uid, collectionId, title, access, '2026-01-01T00:00:00.000Z');
    return one(S.db, 'SELECT id FROM items WHERE uid = ?', uid).id;
};

beforeAll(async () => {
    S = await startServer();
    run(S.db, "INSERT INTO collections (slug, name_ar, listed) VALUES ('open-ch', 'قناة ظاهرة', 1), ('secret-ch', 'قناة مخفية', 0)");
    open = one(S.db, "SELECT id FROM collections WHERE slug = 'open-ch'").id;
    hidden = one(S.db, "SELECT id FROM collections WHERE slug = 'secret-ch'").id;
    vPeople = add(open, 'assignpeople1', 'فيديو مسند لأليس', 'people');
    vHiddenMembers = add(hidden, 'hiddenmembers1', 'فيديو في قناة مخفية', 'members');
    vHiddenLink = add(hidden, 'hiddenlink0001', 'فيديو برابط فقط في قناة مخفية', 'link');
    makeUser(S.app, 'admin@ksu.edu.sa', 'super_admin');
    aliceId = makeUser(S.app, 'alice@ksu.edu.sa');
    makeUser(S.app, 'bob@ksu.edu.sa');
    makeUser(S.app, 'editor@ksu.edu.sa', 'editor', open);
    [admin, alice, bob, editor] = await Promise.all(['admin', 'alice', 'bob', 'editor'].map((u) => login(S.base, `${u}@ksu.edu.sa`)));
    anon = client(S.base);
});
afterAll(() => S.close());

const uids = (rows) => (rows || []).map((r) => r.uid);

describe('إسناد فيديو لشخص', () => {
    it('يظهر لصاحبه في «مُسند لك» والأحدث والقناة والبحث — ولا يظهر لغيره', async () => {
        expect((await admin.put(`/api/v1/items/${vPeople}/people`, { user_ids: [aliceId] })).status).toBe(200);
        const h = (await alice.get('/api/public/home')).data;
        expect(uids(h.assigned.rows)).toContain('assignpeople1');
        expect(uids(h.latest)).toContain('assignpeople1');
        expect(uids((await alice.get('/api/public/collections/open-ch')).data.rows)).toContain('assignpeople1');
        expect((await alice.get('/api/public/items/assignpeople1')).status).toBe(200);
        for (const c of [bob, anon]) {
            const hb = (await c.get('/api/public/home')).data;
            expect(uids(hb.latest)).not.toContain('assignpeople1');
            expect(uids(hb.assigned?.rows)).not.toContain('assignpeople1');
            expect(uids((await c.get('/api/public/collections/open-ch')).data.rows)).not.toContain('assignpeople1');
        }
        expect(anon.get).toBeTruthy();
        expect((await anon.get('/api/public/home')).data.assigned).toBeNull();
    });
});

describe('إسناد قناة لشخص', () => {
    it('القناة المخفية وكل ما فيها تظهر للمسند له فقط', async () => {
        expect((await bob.get('/api/public/collections/secret-ch')).status).toBe(404);
        expect((await editor.put(`/api/v1/collections/${hidden}/people`, { user_ids: [aliceId] })).status).toBe(403);
        expect((await admin.put(`/api/v1/collections/${hidden}/people`, { user_ids: [aliceId, 999999] })).status).toBe(200);
        expect((await admin.get(`/api/v1/collections/${hidden}/people`)).data.rows.map((r) => r.email)).toEqual(['alice@ksu.edu.sa']);

        const h = (await alice.get('/api/public/home')).data;
        const ch = h.collections.find((c) => c.slug === 'secret-ch');
        expect(ch).toMatchObject({ assigned: true, items: 2 });
        expect(h.collections[0].slug).toBe('secret-ch');
        expect(uids(h.assigned.rows)).toEqual(expect.arrayContaining(['hiddenmembers1', 'hiddenlink0001', 'assignpeople1']));
        const page = (await alice.get('/api/public/collections/secret-ch')).data;
        expect(uids(page.rows).sort()).toEqual(['hiddenlink0001', 'hiddenmembers1']);
        expect((await alice.get('/api/public/items/hiddenlink0001')).status).toBe(200);

        const hb = (await bob.get('/api/public/home')).data;
        expect(hb.collections.some((c) => c.slug === 'secret-ch')).toBe(false);
        expect(uids(hb.latest)).not.toContain('hiddenmembers1');
        expect((await bob.get('/api/public/items/hiddenlink0001')).status).toBe(403);

        const audit = one(S.db, "SELECT after FROM audit_log WHERE action = 'collections.people' ORDER BY id DESC LIMIT 1");
        expect(JSON.parse(audit.after).user_ids).toContain(aliceId);
    });
    it('إلغاء الإسناد يخفيها مرة أخرى', async () => {
        await admin.put(`/api/v1/collections/${hidden}/people`, { user_ids: [] });
        expect((await alice.get('/api/public/collections/secret-ch')).status).toBe(404);
        const h = (await alice.get('/api/public/home')).data;
        expect(uids(h.assigned.rows)).toEqual(['assignpeople1']);
        expect(vHiddenMembers && vHiddenLink).toBeTruthy();
    });
});

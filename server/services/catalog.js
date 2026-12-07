// مرئي — الفهرسة: المجموعات (بحقولها المخصصة) والسجلات (السجل الأرشيفي منفصل عن الملف، وقد يوجد بلا ملف)،
// سير العمل والاعتماد، الوصول للأشخاص، روابط المشاركة، وفهرس البحث العربي (FTS5).
import { one, all, run, tx } from '../db.js';
import { fail, readJson } from '../http.js';
import { newUid, randomToken, sha256 } from '../security.js';
import { cleanSchema, cleanValues, searchableText } from '../../shared/fields.js';
import { normalizeArabic } from '../../shared/arabic.js';
import { WORKFLOW_NEXT, NEEDS_APPROVE } from '../../shared/resources.js';

export function makeCatalog(app) {
    const { db } = app;
    const R = app.resources;
    const nowIso = () => new Date().toISOString();
    const schemaOf = (collectionId) => JSON.parse(one(db, 'SELECT field_schema FROM collections WHERE id = ?', collectionId)?.field_schema || '[]');

    /* ───────── المجموعات ───────── */
    R.hooks.collections = {
        beforeSave(ctx, data, before, body) {
            if ('field_schema' in body) {
                try { data.field_schema = JSON.stringify(cleanSchema(body.field_schema)); } catch (e) { fail(422, 'invalid', { errors: [{ field: e.field || 'field_schema', code: e.code || 'json' }] }); }
            }
        },
        afterSave(ctx, row, before) {
            if (before && (before.name_ar !== row.name_ar || before.name_en !== row.name_en)) for (const i of all(db, 'SELECT id FROM items WHERE collection_id = ?', row.id)) reindex(i.id);
        },
        beforeDelete(ctx, row) { if (one(db, 'SELECT id FROM items WHERE collection_id = ? LIMIT 1', row.id)) fail(409, 'has_items'); },
        decorate: (rows) => rows.map((c) => ({ ...c, items_count: one(db, 'SELECT COUNT(*) n FROM items WHERE collection_id = ?', c.id).n, fields_count: JSON.parse(c.field_schema || '[]').length })),
    };

    /* ───────── السجلات ───────── */
    R.hooks.items = {
        beforeSave(ctx, data, before, body) {
            data.updated_at = nowIso();
            const collectionId = data.collection_id ?? before?.collection_id;
            if (!before) {
                data.uid = newUid();
                data.workflow = 'draft';
                data.created_by = ctx.actor?.userId ?? null;
                if (!data.access_level) data.access_level = one(db, 'SELECT default_access FROM collections WHERE id = ?', collectionId)?.default_access || 'members';
            }
            if ('custom' in body || !before || data.collection_id !== undefined) {
                const raw = typeof body.custom === 'string' ? JSON.parse(body.custom || '{}') : body.custom ?? (before ? JSON.parse(before.custom || '{}') : {});
                data.custom = JSON.stringify(cleanValues(schemaOf(collectionId), raw));
            }
            if (data.expires_at && (data.published_at ?? before?.published_at) && data.expires_at <= (data.published_at ?? before.published_at)) fail(422, 'invalid', { errors: [{ field: 'expires_at', code: 'after_start' }] });
        },
        afterSave(ctx, row, before) { reindex(row.id); app.hub?.publish(`item:${row.id}`, 'item', { id: row.id }); if (!before) app.notify?.itemCreated(row.id); },
        beforeDelete(ctx, row) { if (one(db, 'SELECT id FROM assets WHERE item_id = ? LIMIT 1', row.id)) fail(409, 'has_files'); },
        afterDelete(row) { run(db, 'DELETE FROM items_fts WHERE rowid = ?', row.id); },
        decorate: (rows) => {
            if (!rows.length) return rows;
            const ids = rows.map((r) => r.id);
            const stats = new Map(all(db, `SELECT item_id, COUNT(*) n, SUM(state = 'ready') ready, SUM(state = 'failed') failed FROM assets WHERE item_id IN (${ids.map(() => '?').join(',')}) GROUP BY item_id`, ...ids).map((s) => [s.item_id, s]));
            return rows.map((r) => ({ ...r, files: stats.get(r.id)?.n || 0, files_ready: stats.get(r.id)?.ready || 0, files_failed: stats.get(r.id)?.failed || 0 }));
        },
    };

    /** فهرس البحث: نص موحّد من العنوانين والوصف ورقم الفهرسة وقيم الحقول المخصصة واسم المجموعة. */
    function reindex(itemId) {
        const i = one(db, 'SELECT i.*, c.name_ar c_ar, c.name_en c_en, c.field_schema FROM items i JOIN collections c ON c.id = i.collection_id WHERE i.id = ?', itemId);
        run(db, 'DELETE FROM items_fts WHERE rowid = ?', itemId);
        if (!i) return;
        // الكلام المفرَّغ من الملفات يدخل الفهرس: البحث يجد ما قيل في التسجيل لا ما كُتب عنه فقط
        const spoken = all(db, 'SELECT transcript FROM assets WHERE item_id = ? AND transcript IS NOT NULL', itemId).map((x) => x.transcript).join(' ');
        const body = normalizeArabic([i.title_ar, i.title_en, i.catalog_number, i.description_ar, i.description_en, searchableText(JSON.parse(i.field_schema || '[]'), JSON.parse(i.custom || '{}')), i.c_ar, i.c_en, spoken].filter(Boolean).join(' '));
        run(db, 'INSERT INTO items_fts (rowid, body) VALUES (?, ?)', itemId, body);
    }
    function reindexAll() {
        run(db, 'DELETE FROM items_fts');
        for (const r of all(db, 'SELECT id FROM items')) reindex(r.id);
    }

    function itemFor(ctx, id, action = 'view') {
        const it = one(db, 'SELECT * FROM items WHERE id = ?', Number(id)) || fail(404, 'not_found');
        app.auth.need(ctx, 'items', action, { collectionId: it.collection_id });
        return it;
    }

    /** انتقال سير العمل: المراجعة والإرجاع بصلاحية التعديل، والاعتماد والنشر بصلاحية الاعتماد. */
    function setWorkflow(ctx, id, to) {
        const it = itemFor(ctx, id, NEEDS_APPROVE.includes(to) ? 'approve' : 'update');
        if (!(WORKFLOW_NEXT[it.workflow] || []).includes(to)) fail(409, 'transition');
        const published_at = to === 'published' && !it.published_at ? nowIso() : it.published_at;
        run(db, 'UPDATE items SET workflow = ?, published_at = ?, updated_at = ? WHERE id = ?', to, published_at, nowIso(), it.id);
        app.audit.record(app.auth.actorOf(ctx), 'items.workflow', 'items', it.id, { workflow: it.workflow }, { workflow: to, published_at });
        app.hub?.publish(`item:${it.id}`, 'item', { id: it.id });
        app.notify?.workflow(it.id, it.workflow, to, ctx.actor?.userId ?? null);
        return R.get(ctx, 'items', it.id);
    }

    return { reindex, reindexAll, itemFor, setWorkflow, schemaOf };
}

export function registerCatalog(r, app) {
    const { db } = app;
    const C = app.catalog;

    r.post('/api/v1/items/:id/workflow', { tag: 'items', summary: 'نقل السجل في سير العمل: draft → in_review → approved → published' }, async (ctx) => C.setWorkflow(ctx, ctx.params.id, String((await readJson(ctx.req, 1000)).to || '')));

    r.get('/api/v1/items/:id/files', { tag: 'items', summary: 'ملفات السجل وحالتها' }, (ctx) => {
        const it = C.itemFor(ctx, ctx.params.id);
        return { rows: all(db, 'SELECT * FROM assets WHERE item_id = ? ORDER BY position, id', it.id).map((a) => ({ ...app.pipeline.summary(a), position: a.position, poster: a.poster ? app.delivery.url(a.uid, a.poster) : null })) };
    });

    r.get('/api/v1/items/:id/people', { tag: 'items', summary: 'الأشخاص المسموح لهم (مستوى «أشخاص محددون»)' }, (ctx) => {
        const it = C.itemFor(ctx, ctx.params.id);
        return { rows: all(db, 'SELECT u.id, u.name, u.email FROM item_people p JOIN users u ON u.id = p.user_id WHERE p.item_id = ? ORDER BY u.name', it.id) };
    });
    r.put('/api/v1/items/:id/people', { tag: 'items' }, async (ctx) => {
        const it = C.itemFor(ctx, ctx.params.id, 'update');
        const ids = [...new Set([].concat((await readJson(ctx.req)).user_ids || []).map(Number).filter(Number.isInteger))].slice(0, 500);
        tx(db, () => {
            run(db, 'DELETE FROM item_people WHERE item_id = ?', it.id);
            for (const u of ids) if (one(db, 'SELECT id FROM users WHERE id = ?', u)) run(db, 'INSERT INTO item_people (item_id, user_id) VALUES (?,?)', it.id, u);
        });
        app.audit.record(app.auth.actorOf(ctx), 'items.people', 'items', it.id, null, { user_ids: ids });
        return { ok: true };
    });

    // إسناد قناة كاملة لأشخاص: يرونها في البوابة (حتى لو مخفية) مع كل ما يُنشر فيها
    const collFor = (ctx, id, action) => {
        const c = one(db, 'SELECT id FROM collections WHERE id = ?', Number(id)) || fail(404, 'not_found');
        app.auth.need(ctx, 'collections', action, { collectionId: c.id });
        return c;
    };
    r.get('/api/v1/collections/:id/people', { tag: 'collections', summary: 'الأشخاص المسندة لهم القناة' }, (ctx) => {
        const c = collFor(ctx, ctx.params.id, 'view');
        return { rows: all(db, 'SELECT u.id, u.name, u.email FROM collection_people p JOIN users u ON u.id = p.user_id WHERE p.collection_id = ? ORDER BY u.name', c.id) };
    });
    r.put('/api/v1/collections/:id/people', { tag: 'collections', summary: 'إسناد القناة لأشخاص (يستبدل القائمة)' }, async (ctx) => {
        const c = collFor(ctx, ctx.params.id, 'update');
        const ids = [...new Set([].concat((await readJson(ctx.req)).user_ids || []).map(Number).filter(Number.isInteger))].slice(0, 2000);
        const before = all(db, 'SELECT user_id FROM collection_people WHERE collection_id = ?', c.id).map((x) => x.user_id);
        tx(db, () => {
            run(db, 'DELETE FROM collection_people WHERE collection_id = ?', c.id);
            for (const u of ids) if (one(db, 'SELECT id FROM users WHERE id = ?', u)) run(db, 'INSERT INTO collection_people (collection_id, user_id) VALUES (?,?)', c.id, u);
        });
        app.audit.record(app.auth.actorOf(ctx), 'collections.people', 'collections', c.id, { user_ids: before }, { user_ids: ids });
        return { ok: true };
    });

    r.get('/api/v1/items/:id/shares', { tag: 'items', summary: 'روابط المشاركة' }, (ctx) => {
        const it = C.itemFor(ctx, ctx.params.id);
        return { rows: all(db, 'SELECT id, label, expires_at, revoked, uses, created_at FROM share_links WHERE item_id = ? ORDER BY id DESC', it.id) };
    });
    r.post('/api/v1/items/:id/shares', { tag: 'items', summary: 'إنشاء رابط مشاركة بتاريخ انتهاء (يُعرض الرابط مرة واحدة)' }, async (ctx) => {
        const it = C.itemFor(ctx, ctx.params.id, 'approve');
        const b = await readJson(ctx.req, 2000);
        const exp = new Date(b.expires_at);
        if (Number.isNaN(exp.getTime()) || exp.getTime() <= Date.now()) fail(422, 'invalid', { errors: [{ field: 'expires_at', code: 'date' }] });
        const token = randomToken(24);
        const id = Number(run(db, 'INSERT INTO share_links (item_id, token_hash, label, expires_at, created_by) VALUES (?,?,?,?,?)', it.id, sha256(token), String(b.label || '').slice(0, 120) || null, exp.toISOString(), ctx.actor.userId).lastInsertRowid);
        app.audit.record(app.auth.actorOf(ctx), 'items.share', 'items', it.id, null, { share_id: id, expires_at: exp.toISOString() });
        app.notify?.shareCreated(it.id, { id, label: b.label || null, expires_at: exp.toISOString() });
        return { id, url: `${app.cfg.publicUrl}/s/${token}` };
    });
    r.del('/api/v1/shares/:id', { tag: 'items', summary: 'إلغاء رابط مشاركة' }, (ctx) => {
        const s = one(db, 'SELECT * FROM share_links WHERE id = ?', Number(ctx.params.id)) || fail(404, 'not_found');
        C.itemFor(ctx, s.item_id, 'approve');
        run(db, 'UPDATE share_links SET revoked = 1 WHERE id = ?', s.id);
        app.audit.record(app.auth.actorOf(ctx), 'items.share_revoke', 'items', s.item_id, null, { share_id: s.id });
        return { ok: true };
    });

    r.get('/api/v1/items/:id/history', { tag: 'items', summary: 'سجل التدقيق الخاص بالسجل' }, (ctx) => {
        const it = C.itemFor(ctx, ctx.params.id);
        return { rows: all(db, "SELECT id, at, actor, action, before, after FROM audit_log WHERE (entity = 'items' AND entity_id = ?) OR (entity = 'assets' AND entity_id IN (SELECT CAST(id AS TEXT) FROM assets WHERE item_id = ?)) ORDER BY id DESC LIMIT 100", String(it.id), it.id) };
    });
}

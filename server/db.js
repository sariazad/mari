// مرئي — قاعدة بيانات SQLite المدمجة في Node (node:sqlite): لا شيء يحتاج بناءً على الخادم.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    name_ar TEXT NOT NULL,
    name_en TEXT,
    system INTEGER NOT NULL DEFAULT 0,
    permissions TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    username TEXT UNIQUE COLLATE NOCASE,
    source TEXT NOT NULL DEFAULT 'local' CHECK (source IN ('local','ldap','oidc')),
    pass_hash TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    mfa_secret TEXT,
    mfa_enabled INTEGER NOT NULL DEFAULT 0,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    lang TEXT NOT NULL DEFAULT 'ar',
    last_login TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    scope_type TEXT NOT NULL DEFAULT 'all' CHECK (scope_type IN ('all','collection')),
    scope_id INTEGER,
    UNIQUE (user_id, role_id, scope_type, scope_id)
);
-- UNIQUE أعلاه لا يمنع التكرار حين scope_id = NULL؛ هذا الفهرس يمنعه
DELETE FROM user_roles WHERE id NOT IN (SELECT MIN(id) FROM user_roles GROUP BY user_id, role_id, scope_type, COALESCE(scope_id, 0));
CREATE UNIQUE INDEX IF NOT EXISTS user_roles_one ON user_roles (user_id, role_id, scope_type, COALESCE(scope_id, 0));

CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ip TEXT, ua TEXT,
    mfa_pending INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0
);

-- ───────── الفهرسة: المجموعة والسجل (قد يوجد السجل بلا ملف: شريط لم يُرقمن بعد) ─────────
CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name_ar TEXT NOT NULL,
    name_en TEXT,
    description_ar TEXT,
    description_en TEXT,
    field_schema TEXT NOT NULL DEFAULT '[]',
    default_access TEXT NOT NULL DEFAULT 'members',
    listed INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    design TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT NOT NULL UNIQUE,
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE RESTRICT,
    catalog_number TEXT,
    title_ar TEXT NOT NULL,
    title_en TEXT,
    description_ar TEXT,
    description_en TEXT,
    custom TEXT NOT NULL DEFAULT '{}',
    rights TEXT NOT NULL DEFAULT 'unknown',
    access_level TEXT NOT NULL DEFAULT 'members' CHECK (access_level IN ('public','members','course','people','link')),
    course_code TEXT,
    workflow TEXT NOT NULL DEFAULT 'draft' CHECK (workflow IN ('draft','in_review','approved','published')),
    published_at TEXT,
    expires_at TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (collection_id, catalog_number)
);
CREATE INDEX IF NOT EXISTS items_listing ON items (workflow, access_level, published_at);

CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(body, tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE IF NOT EXISTS item_people (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (item_id, user_id)
);

-- إسناد قناة لأشخاص: يرون القناة (حتى لو مخفية) وكل ما يُنشر فيها، في البوابة والبحث
CREATE TABLE IF NOT EXISTS collection_people (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (collection_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_people_user ON collection_people(user_id);
CREATE INDEX IF NOT EXISTS idx_item_people_user ON item_people(user_id);

CREATE TABLE IF NOT EXISTS course_members (
    course_code TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT 'manual',
    PRIMARY KEY (course_code, user_id)
);

CREATE TABLE IF NOT EXISTS share_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    label TEXT,
    expires_at TEXT NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    uses INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────── الملفات ومسار المعالجة ─────────
CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT NOT NULL UNIQUE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    label TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'uploaded' CHECK (state IN ('uploaded','probing','transcoding','packaging','enriching','ready','failed')),
    failure_reason TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    original_name TEXT,
    ext TEXT NOT NULL,
    size INTEGER,
    sha256 TEXT,
    probe TEXT,
    duration REAL,
    width INTEGER,
    height INTEGER,
    dar REAL,
    fps REAL,
    interlaced INTEGER NOT NULL DEFAULT 0,
    has_audio INTEGER NOT NULL DEFAULT 1,
    preview_packaged INTEGER NOT NULL DEFAULT 0,
    poster TEXT,
    sprite_vtt TEXT,
    captions TEXT,
    transcript TEXT,
    transcript_state TEXT,
    playable_at TEXT,
    ready_at TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS assets_item ON assets (item_id, position);
CREATE INDEX IF NOT EXISTS assets_state ON assets (state);

CREATE TABLE IF NOT EXISTS asset_transitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    from_state TEXT,
    to_state TEXT NOT NULL,
    reason TEXT,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS renditions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    height INTEGER NOT NULL,
    width INTEGER NOT NULL,
    kbps INTEGER NOT NULL,
    encoder TEXT,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','done','failed')),
    progress INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    UNIQUE (asset_id, height)
);

-- طابور المهام: يعمل داخل نفس العملية، وكل مهمة تشغّل ffmpeg/packager كعملية فرعية.
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK (type IN ('probe','transcode','package','enrich','transcribe')),
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    payload TEXT NOT NULL DEFAULT '{}',
    state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 2,
    run_after INTEGER NOT NULL DEFAULT 0,
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs (state, type, run_after, id);

CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    api_key_id INTEGER,
    label TEXT,
    filename TEXT NOT NULL,
    ext TEXT NOT NULL,
    length INTEGER NOT NULL,
    offset INTEGER NOT NULL DEFAULT 0,
    asset_id INTEGER,
    created_at INTEGER NOT NULL,
    completed_at INTEGER
);

-- ───────── التكاملات ─────────
CREATE TABLE IF NOT EXISTS integrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('smtp','sms','ldap','oidc','calendar','webhook','ai','zoom')),
    name TEXT NOT NULL,
    config_enc TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown','ok','error','disabled')),
    last_sync TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS integration_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    integration_id INTEGER NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
    ok INTEGER NOT NULL,
    action TEXT NOT NULL,
    message TEXT,
    at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    integration_id INTEGER NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
    event TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    last_status INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS webhook_due ON webhook_deliveries (status, next_at);
CREATE TABLE IF NOT EXISTS zoom_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id TEXT NOT NULL UNIQUE,
    meeting_uuid TEXT NOT NULL,
    meeting_id TEXT,
    topic TEXT,
    host_email TEXT,
    start_time TEXT,
    duration INTEGER,
    recording_type TEXT,
    file_size INTEGER,
    download_url TEXT NOT NULL,
    transcript_url TEXT,
    token_enc TEXT,
    token_expires INTEGER,
    source TEXT NOT NULL DEFAULT 'webhook' CHECK (source IN ('webhook','manual')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','downloading','done','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS zoom_imports_meeting ON zoom_imports (meeting_uuid);
CREATE INDEX IF NOT EXISTS zoom_imports_queue ON zoom_imports (status, next_at);
CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL,
    created_by INTEGER,
    last_used TEXT,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- سجل التدقيق: إضافة فقط. سلسلة تجزئة تكشف أي عبث، والمشغّلات تمنع التعديل والحذف.
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    user_id INTEGER,
    actor TEXT,
    action TEXT NOT NULL,
    entity TEXT,
    entity_id TEXT,
    before TEXT,
    after TEXT,
    ip TEXT,
    prev_hash TEXT,
    hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_entity ON audit_log (entity, entity_id);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
`;

export function openDb(file = config.dbFile) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    // مهلة الانتظار أولاً: عملية أخرى (الخادم وهو يبدأ، أو أمر CLI) قد تمسك القفل لحظياً
    db.exec('PRAGMA busy_timeout = 15000;');
    if (file !== ':memory:' && db.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal') db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    migrate(db);
    db.exec(SCHEMA);
    return db;
}

/** ترقية قاعدة قائمة: أعمدة جديدة، وتوسيع قيود CHECK (يتطلب إعادة بناء الجدول في SQLite). */
function migrate(db) {
    const exists = (t) => !!db.prepare("SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    const addCol = (t, c, def) => { if (exists(t) && !cols(t).includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
    addCol('assets', 'captions', 'TEXT');
    addCol('assets', 'transcript', 'TEXT');
    addCol('assets', 'transcript_state', 'TEXT');
    addCol('course_members', 'source', "TEXT NOT NULL DEFAULT 'manual'");
    addCol('collections', 'design', 'TEXT');
    addCol('uploads', 'api_key_id', 'INTEGER');
    // التكاملات: إضافة نوع zoom إلى قيد CHECK (إعادة بناء مع إبقاء مراجع الجداول التابعة باسمها)
    const integ = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'integrations'").get();
    if (integ && !integ.sql.includes("'zoom'")) {
        db.exec('PRAGMA foreign_keys = OFF; BEGIN');
        db.exec(`${integ.sql.replace(/CREATE TABLE "?integrations"?/, 'CREATE TABLE integrations_new').replace("'ai')", "'ai','zoom')")};
            INSERT INTO integrations_new SELECT * FROM integrations; DROP TABLE integrations; ALTER TABLE integrations_new RENAME TO integrations;`);
        db.exec('COMMIT');
    }
    const jobs = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jobs'").get();
    if (jobs && !jobs.sql.includes("'transcribe'")) {
        db.exec('BEGIN');
        db.exec(`ALTER TABLE jobs RENAME TO jobs_old; ${jobs.sql.replace("'enrich')", "'enrich','transcribe')")};
            INSERT INTO jobs SELECT * FROM jobs_old; DROP TABLE jobs_old;`);
        db.exec('COMMIT');
    }
}

/** تنفيذ داخل معاملة (تدعم التداخل عبر SAVEPOINT). */
let depth = 0;
export function tx(db, fn) {
    const sp = `sp${depth}`;
    db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    depth++;
    try {
        const r = fn();
        depth--;
        db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
        return r;
    } catch (e) {
        depth--;
        db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
    }
}

export const one = (db, sql, ...a) => db.prepare(sql).get(...a) || null;
export const all = (db, sql, ...a) => db.prepare(sql).all(...a);
export const run = (db, sql, ...a) => db.prepare(sql).run(...a);

export function getSetting(db, key, fallback = null) {
    const r = one(db, 'SELECT value FROM settings WHERE key = ?', key);
    if (!r) return fallback;
    try { return JSON.parse(r.value); } catch { return fallback; }
}
export function setSetting(db, key, value) {
    run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

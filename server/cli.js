// مرئي — أوامر الإدارة:
//   node server/cli.js admin <email> "<الاسم>"        إنشاء مدير النظام إن لم يوجد فقط (آمن للتكرار، لا يغيّر كلمة مرور قائمة)
//   node server/cli.js reset-password <email>          كلمة مرور مؤقتة جديدة لحساب قائم (صريحاً)
//   node server/cli.js seed-demo                       مجموعات وسجلات تجريبية
//   node server/cli.js demo-video [seconds]            فيديو تجريبي يمر بكل مراحل المعالجة
//   node server/cli.js ingest <file> <item id> [label] إدخال ملف من القرص (مثل تصديرات HARMAN)
//   node server/cli.js verify-audit                    التحقق من سلسلة التدقيق
//   node server/cli.js reindex                         إعادة بناء فهرس البحث
//   node server/cli.js backup <dir> [keep=14]          نسخة متسقة من قاعدة البيانات (الوسائط تُنسخ من خادم التخزين)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import { one, run } from './db.js';
import { hashPassword, randomToken } from './security.js';
import { extOf } from './media/paths.js';
import { run as exec } from './media/run.js';
import { seedDemo, demoItem } from './seed.js';

const [cmd, ...args] = process.argv.slice(2);
const needsWorkers = cmd === 'demo-video' || cmd === 'ingest';
const { app, close } = createApp({ noScheduler: true, noWorkers: true, log: () => {} });
const { db } = app;
const cli = { name: 'cli' };

try {
    switch (cmd) {
        case 'admin': {
            // آمن للتكرار: يُنشئ مدير النظام إن لم يوجد فقط، ولا يمس كلمة مرور حساب قائم
            const [email, name = 'مدير النظام'] = args; // i18n-ok
            if (!email) throw new Error('usage: admin <email> [name]');
            const role = one(db, "SELECT id FROM roles WHERE key = 'super_admin'");
            const u = one(db, 'SELECT id FROM users WHERE email = ?', email.toLowerCase());
            if (u) {
                run(db, "INSERT OR IGNORE INTO user_roles (user_id, role_id, scope_type) VALUES (?, ?, 'all')", u.id, role.id);
                console.log(`${email}: exists — password unchanged (to reset: node server/cli.js reset-password ${email})`);
                break;
            }
            const pw = `Mr-${randomToken(9)}9a`;
            const id = Number(run(db, 'INSERT INTO users (name, email, pass_hash, must_change_password) VALUES (?,?,?,1)', name, email.toLowerCase(), hashPassword(pw)).lastInsertRowid);
            run(db, "INSERT OR IGNORE INTO user_roles (user_id, role_id, scope_type) VALUES (?, ?, 'all')", id, role.id);
            app.audit.record(cli, 'users.cli_admin', 'users', id);
            console.log(`${email}\n${pw}\n(temporary password — change it at first login)`);
            break;
        }
        case 'reset-password': {
            // صريح ومقصود: كلمة مرور مؤقتة جديدة، وفك القفل، وإنهاء الجلسات
            const [email] = args;
            if (!email) throw new Error('usage: reset-password <email>');
            const u = one(db, 'SELECT id FROM users WHERE email = ?', email.toLowerCase());
            if (!u) throw new Error(`no user ${email}`);
            const pw = `Mr-${randomToken(9)}9a`;
            run(db, "UPDATE users SET pass_hash = ?, source = 'local', must_change_password = 1, status = 'active', locked_until = NULL, failed_attempts = 0 WHERE id = ?", hashPassword(pw), u.id);
            run(db, 'DELETE FROM sessions WHERE user_id = ?', u.id);
            app.audit.record(cli, 'users.cli_reset_password', 'users', u.id);
            console.log(`${email}\n${pw}\n(temporary password — change it at first login)`);
            break;
        }
        case 'seed-demo':
            console.log(seedDemo(app));
            break;
        case 'demo-video': {
            const secs = Math.max(5, Number(args[0]) || 30);
            const file = path.join(os.tmpdir(), `mari-demo-${Date.now()}.mp4`);
            await exec([app.cfg.ffmpeg, '-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=25:duration=${secs}`,
                '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${secs}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
            const item = demoItem(app);
            const asset = app.pipeline.ingest({ itemId: item.id, file, originalName: 'demo.mp4', ext: 'mp4', label: 'Demo' });
            console.log(`item ${item.id} (/v/${item.uid}) asset ${asset.id} — processing…`);
            await runWorkers();
            console.log(`state: ${one(db, 'SELECT state, failure_reason FROM assets WHERE id = ?', asset.id).state}`);
            break;
        }
        case 'ingest': {
            const [file, itemId, label] = args;
            const item = one(db, 'SELECT id FROM items WHERE id = ?', Number(itemId));
            if (!file || !fs.existsSync(file) || !item) throw new Error('usage: ingest <file> <item id> [label]');
            const ext = extOf(file) || (() => { throw new Error('file type not accepted'); })();
            const asset = app.pipeline.ingest({ itemId: item.id, file, move: false, originalName: path.basename(file), ext, label: label || null });
            console.log(`asset ${asset.id} queued — the running server processes it (or run: node server/cli.js process)`);
            break;
        }
        case 'process':
            await runWorkers();
            break;
        case 'verify-audit':
            console.log(app.audit.verify());
            break;
        case 'reindex':
            app.catalog.reindexAll();
            console.log('ok');
            break;
        case 'backup': {
            const [dir, keep = '14'] = args;
            if (!dir) throw new Error('usage: backup <dir> [keep]');
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(dir, `mari-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
            db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); // نسخة متسقة أثناء عمل الخادم
            const old = fs.readdirSync(dir).filter((f) => /^mari-.*\.sqlite$/.test(f)).sort().reverse().slice(Math.max(1, Number(keep) || 14));
            for (const f of old) fs.rmSync(path.join(dir, f));
            console.log(file);
            break;
        }
        default:
            console.log('commands: admin <email> [name] | reset-password <email> | seed-demo | demo-video [seconds] | ingest <file> <item id> [label] | process | verify-audit | reindex | backup <dir> [keep]');
    }
} catch (e) {
    console.error(e.message);
    process.exitCode = 1;
} finally {
    close();
}

async function runWorkers() {
    if (!needsWorkers && cmd !== 'process') return;
    app.cfg.noWorkers = false;
    await app.pipeline.drain(6 * 3600_000);
}

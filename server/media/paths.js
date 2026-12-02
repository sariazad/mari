// مرئي — المكان الوحيد الذي تُبنى فيه مسارات التخزين. تُشتق من معرّف عشوائي وامتداد مسموح فقط،
// ولا تُبنى أبداً من اسم الملف أو أي مدخل من المستخدم.
//
//   MEDIA_DIR/originals/<uid>/source.<ext>     الأصل كما رُفع (الأرشيف)
//   MEDIA_DIR/renditions/<uid>/cmaf/…          مقاطع البث وملفات HLS/DASH
//   MEDIA_DIR/renditions/<uid>/thumbs/…        صور الغلاف وورقة المعاينة
//   MEDIA_DIR/uploads/<upload id>.part         رفع tus قيد التنفيذ
//   SCRATCH_DIR/<uid>/…                        عمل مؤقت للتحويل (قرص محلي)
import fs from 'node:fs';
import path from 'node:path';

export const ALLOWED_EXT = ['mp4', 'mov', 'mkv', 'avi', 'mxf', 'mpg', 'mpeg', 'm2ts', 'mts', 'ts', 'vob', 'wmv', 'webm', 'dv', 'm4v', 'flv', '3gp'];
const UID_RX = /^[a-z0-9]{8,32}$/;

export function extOf(filename) {
    const e = String(filename || '').toLowerCase().split('.').pop();
    return ALLOWED_EXT.includes(e) ? e : null;
}
const checkUid = (uid) => { if (!UID_RX.test(String(uid))) throw new Error('bad uid'); return uid; };

export function makePaths(cfg) {
    const p = {
        original: (uid, ext) => path.join(cfg.mediaDir, 'originals', checkUid(uid), `source.${ext}`),
        renditionsDir: (uid) => path.join(cfg.mediaDir, 'renditions', checkUid(uid)),
        cmafDir: (uid) => path.join(cfg.mediaDir, 'renditions', checkUid(uid), 'cmaf'),
        thumbsDir: (uid) => path.join(cfg.mediaDir, 'renditions', checkUid(uid), 'thumbs'),
        upload: (id) => path.join(cfg.mediaDir, 'uploads', `${checkUid(id)}.part`),
        scratch: (uid) => path.join(cfg.scratchDir, checkUid(uid)),
        /** ملف داخل مجلد البث، مع منع الخروج منه. */
        servable(uid, rel) {
            const base = p.renditionsDir(uid);
            const full = path.resolve(base, rel);
            if (!full.startsWith(base + path.sep)) return null;
            return full;
        },
    };
    for (const d of ['originals', 'renditions', 'uploads']) fs.mkdirSync(path.join(cfg.mediaDir, d), { recursive: true });
    fs.mkdirSync(cfg.scratchDir, { recursive: true });
    return p;
}

/** حجم مجلد (للوحة التحكم). */
export function dirSize(dir) {
    let n = 0;
    if (!fs.existsSync(dir)) return 0;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size;
    }
    return n;
}

/** نسخ مجلد بالكامل: المقاطع أولاً ثم ملفات القوائم، فلا يقرأ المشغّل قائمة تشير إلى مقطع لم يُنسخ بعد. */
export function copyDir(from, to) {
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(f); } };
    walk(from);
    files.sort((a, b) => /\.(m3u8|mpd)$/.test(a) - /\.(m3u8|mpd)$/.test(b));
    for (const f of files) {
        const dest = path.join(to, path.relative(from, f));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = `${dest}.tmp`;
        fs.copyFileSync(f, tmp);
        fs.renameSync(tmp, dest);
    }
    return files.length;
}

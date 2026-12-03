// مرئي — الإعدادات من البيئة (ومن ملف .env اختياري بجانب package.json أو في المجلد الأعلى على الخادم).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv(file) {
    if (!fs.existsSync(file)) return;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (!m || process.env[m[1]] !== undefined) continue;
        process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
}
// MARI_CONFIG: ملف الإعدادات الذي يكتبه المثبّت (Windows: C:\ProgramData\Mari\mari.env، Linux: /etc/mari/mari.env)
if (process.env.MARI_CONFIG) loadEnv(process.env.MARI_CONFIG);
loadEnv(path.join(ROOT, '.env'));
loadEnv(path.join(ROOT, '..', '.env'));

const env = process.env;
const dataDir = env.DATA_DIR || path.join(ROOT, 'data');

export const config = {
    port: Number(env.PORT || 3000),
    // HTTPS مباشرة من مرئي (بدون nginx): شهادة PFX أو زوج PEM. HTTP_REDIRECT_PORT يحوّل http → https.
    tls: env.TLS_PFX || env.TLS_CERT ? { pfx: env.TLS_PFX || null, passphrase: env.TLS_PFX_PASSPHRASE || undefined, cert: env.TLS_CERT || null, key: env.TLS_KEY || null } : null,
    httpRedirectPort: Number(env.HTTP_REDIRECT_PORT || 0),
    host: env.HOST || '0.0.0.0',
    dataDir,
    distDir: env.DIST_DIR || path.join(ROOT, 'dist'),
    // يوقّع روابط الوسائط ويشفّر الحقول الحساسة. تغييره يُبطل الروابط والجلسات القائمة.
    secret: env.APP_SECRET || (env.NODE_ENV === 'production' ? '' : 'dev-only-' + crypto.createHash('sha256').update(ROOT).digest('hex')),
    publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
    dbFile: env.DB_FILE || '',
    sessionIdleMinutes: Number(env.SESSION_IDLE_MINUTES || 720),
    trustProxy: env.TRUST_PROXY !== '0',
    seedDemo: env.SEED_DEMO === '1',

    // الأرشيف: الأصول ومقاطع البث. على الخادم: مجلد NFS من خادم التخزين (مثل خوادم HARMAN).
    mediaDir: env.MEDIA_DIR || path.join(dataDir, 'media'),
    // التخزين الشبكي من الإعدادات (مثل HARMAN): مرئي يركّب مجلد NFS بنفسه عبر مساعد صغير بصلاحية root.
    nfs: {
        helper: env.MARI_NFS_HELPER || '/usr/local/sbin/mari-nfs',
        sudo: env.MARI_NFS_SUDO !== '0',
        mountRoot: env.MARI_NFS_ROOT || '/mnt',
        port: Number(env.MARI_NFS_PORT || 2049),
    },
    // عمل مؤقت للتحويل: قرص محلي سريع، لا يوضع على NFS.
    scratchDir: env.SCRATCH_DIR || path.join(dataDir, 'scratch'),

    ffmpeg: env.FFMPEG || 'ffmpeg',
    ffprobe: env.FFPROBE || 'ffprobe',
    packager: env.PACKAGER || 'packager',
    encoder: env.ENCODER || 'auto', // auto | nvenc | x264
    x264Preset: env.X264_PRESET || 'veryfast',
    workers: {
        transcode: Number(env.TRANSCODE_WORKERS || 2),
        other: Number(env.OTHER_WORKERS || 1),
        asr: Number(env.ASR_WORKERS || 1),
    },
    mediaTtlMinutes: Number(env.MEDIA_TTL_MINUTES || 240),
    uploadMaxBytes: Number(env.UPLOAD_MAX_BYTES || 200 * 1024 ** 3),
    noWorkers: env.NO_WORKERS === '1',
};
config.dbFile ||= path.join(config.dataDir, 'mari.sqlite');
if (!config.secret) {
    console.error('APP_SECRET مطلوب في الإنتاج (.env)');
    process.exit(1);
}

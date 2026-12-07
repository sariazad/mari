// مرئي — إعداد Windows بعد نسخ الملفات (يشغّله المثبّت بـ node.exe المرفق، بلا إنترنت):
//   الإعدادات (mari.env) ← تفعيل Client for NFS ← الجدار الناري ← خدمة Windows (WinSW) ← انتظار التشغيل
//   ← حساب المدير ← مهمة النسخ الاحتياطي اليومية ← ملخص التثبيت.
// الاستخدام:
//   node setup.mjs install --app "C:\Program Files\Mari" --data "C:\ProgramData\Mari" --port 80 --public-url http://mari --admin a@ksu.edu.sa [--pfx f.pfx --pfx-pass x --redirect-port 80] [--no-nfs]
//   node setup.mjs uninstall --app "C:\Program Files\Mari"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';

const [cmd, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i++) {
    const k = rest[i].replace(/^--/, '');
    if (rest[i + 1] === undefined || rest[i + 1].startsWith('--')) opt[k] = true;
    else opt[k] = rest[++i];
}
const APP = path.resolve(opt.app || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..'));
const NODE = path.join(APP, 'node', 'node.exe');
const SVC = path.join(APP, 'mari-service.exe');
const say = (m) => console.log(`[mari] ${m}`);
const sh = (file, args, o = {}) => spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: o.timeout || 120_000 });
const ps = (script, timeout = 600_000) => sh('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout });

function readEnv(file) {
    const out = {};
    if (!fs.existsSync(file)) return out;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
        if (m) out[m[1]] = m[2];
    }
    return out;
}
function writeEnv(file, env) {
    const lines = ['# مرئي — إعدادات الخادم (أنشأها المثبّت). عدّل ثم أعد تشغيل الخدمة: mari restart', ...Object.entries(env).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`)];
    fs.writeFileSync(file, `${lines.join('\r\n')}\r\n`);
}
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function health(port, tls, ms = 120_000) {
    const t0 = Date.now();
    return new Promise((resolve) => {
        const tryOnce = () => {
            const mod = tls ? https : http;
            const req = mod.get({ host: '127.0.0.1', port, path: '/healthz', rejectUnauthorized: false, timeout: 3000 }, (res) => { res.resume(); if (res.statusCode === 200) resolve(true); else retry(); });
            req.on('error', retry);
            req.on('timeout', () => req.destroy());
        };
        const retry = () => (Date.now() - t0 > ms ? resolve(false) : setTimeout(tryOnce, 1500));
        tryOnce();
    });
}

function service(action) {
    if (!fs.existsSync(SVC)) return { status: 1 };
    const r = sh(SVC, [action], { timeout: 90_000 });
    return r;
}
const serviceExists = () => sh('sc.exe', ['query', 'mari']).status === 0;

async function install() {
    const dataDir = path.resolve(opt.data || 'C:\\ProgramData\\Mari');
    for (const d of ['data', 'media', 'scratch', 'logs', 'backups']) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
    const envFile = path.join(dataDir, 'mari.env');
    const prev = readEnv(envFile);
    const upgrade = Object.keys(prev).length > 0;
    const tls = opt.pfx ? true : upgrade ? !!prev.TLS_PFX : false;
    const port = Number(opt.port || prev.PORT || (tls ? 443 : 80));
    const host = os.hostname().toLowerCase();
    const env = {
        NODE_ENV: 'production',
        APP_SECRET: prev.APP_SECRET || crypto.randomBytes(32).toString('hex'),
        HOST: prev.HOST || '0.0.0.0',
        PORT: String(port),
        PUBLIC_URL: (opt['public-url'] && opt['public-url'] !== true ? opt['public-url'] : prev.PUBLIC_URL || `${tls ? 'https' : 'http'}://${host}${(tls && port === 443) || (!tls && port === 80) ? '' : `:${port}`}`).replace(/\/$/, ''),
        DATA_DIR: path.join(dataDir, 'data'),
        MEDIA_DIR: prev.MEDIA_DIR || path.join(dataDir, 'media'),
        SCRATCH_DIR: prev.SCRATCH_DIR || path.join(dataDir, 'scratch'),
        // الأدوات من مجلد البرنامج دائماً (قد يتغير مكانه مع الترقية)
        FFMPEG: path.join(APP, 'bin', 'ffmpeg.exe'),
        FFPROBE: path.join(APP, 'bin', 'ffprobe.exe'),
        PACKAGER: path.join(APP, 'bin', 'packager.exe'),
        TLS_PFX: opt.pfx ? path.resolve(opt.pfx) : prev.TLS_PFX,
        TLS_PFX_PASSPHRASE: opt['pfx-pass'] && opt['pfx-pass'] !== true ? opt['pfx-pass'] : prev.TLS_PFX_PASSPHRASE,
        HTTP_REDIRECT_PORT: tls ? String(opt['redirect-port'] || prev.HTTP_REDIRECT_PORT || 80) : undefined,
        TRUST_PROXY: prev.TRUST_PROXY || '0',
    };
    // ما أضافه المشرف يدوياً يبقى كما هو
    for (const [k, v] of Object.entries(prev)) if (!(k in env)) env[k] = v;
    writeEnv(envFile, env);
    say(`${upgrade ? 'upgrade' : 'install'}: config ${envFile}`);

    // نسخ الشهادة لمجلد البيانات حتى لا تضيع إن حُذف الملف الأصلي
    if (opt.pfx) {
        const dest = path.join(dataDir, 'certificate.pfx');
        if (path.resolve(opt.pfx) !== dest) fs.copyFileSync(opt.pfx, dest);
        env.TLS_PFX = dest;
        writeEnv(envFile, env);
    }

    // Client for NFS: لصفحة «التخزين» (مثل HARMAN). ميزة من Windows نفسه، تُفعّل بلا إنترنت.
    if (!opt['no-nfs']) {
        say('enabling Client for NFS…');
        const r = ps(`$ErrorActionPreference='SilentlyContinue';
if (Get-Command Install-WindowsFeature -ErrorAction SilentlyContinue) { Install-WindowsFeature NFS-Client | Out-Null }
else { Enable-WindowsOptionalFeature -Online -FeatureName ServicesForNFS-ClientOnly,ClientForNFS-Infrastructure -All -NoRestart | Out-Null }
$k='HKLM:\\SOFTWARE\\Microsoft\\ClientForNFS\\CurrentVersion\\Default'; New-Item -Path $k -Force | Out-Null
New-ItemProperty -Path $k -Name AnonymousUid -Value 1000 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $k -Name AnonymousGid -Value 1000 -PropertyType DWord -Force | Out-Null
if (Get-Command nfsadmin -ErrorAction SilentlyContinue) { nfsadmin client stop | Out-Null; nfsadmin client start | Out-Null }
'ok'`);
        say(`NFS client: ${(r.stdout || r.stderr || '').trim().split(/\r?\n/).pop() || r.status}`);
    }

    // الجدار الناري
    sh('netsh', ['advfirewall', 'firewall', 'delete', 'rule', 'name=Mari']);
    const ports = [port, env.HTTP_REDIRECT_PORT].filter(Boolean).join(',');
    sh('netsh', ['advfirewall', 'firewall', 'add', 'rule', 'name=Mari', 'dir=in', 'action=allow', 'protocol=TCP', `localport=${ports}`]);
    say(`firewall: TCP ${ports}`);

    // الخدمة (WinSW): تبدأ مع Windows وتعيد التشغيل عند أي توقف
    const xml = `<service>
  <id>mari</id>
  <name>Mari (مرئي)</name>
  <description>KSU Mar'i media &amp; archive platform</description>
  <executable>${xmlEsc(NODE)}</executable>
  <arguments>"${xmlEsc(path.join(APP, 'app', 'server', 'index.js'))}"</arguments>
  <workingdirectory>${xmlEsc(path.join(APP, 'app'))}</workingdirectory>
  <env name="MARI_CONFIG" value="${xmlEsc(envFile)}" />
  <env name="NODE_NO_WARNINGS" value="1" />
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <onfailure action="restart" delay="10 sec" />
  <onfailure action="restart" delay="30 sec" />
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>20 sec</stoptimeout>
  <logpath>${xmlEsc(path.join(dataDir, 'logs'))}</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>10</keepFiles></log>
</service>
`;
    fs.writeFileSync(path.join(APP, 'mari-service.xml'), xml);
    if (serviceExists()) { service('stop'); service('uninstall'); }
    const inst = service('install');
    if (inst.status !== 0) throw new Error(`service install failed: ${inst.stderr || inst.stdout}`);
    service('start');
    say('service: mari started');

    // أوامر مساعدة: mari.cmd (admin / reset-password / backup / restart / logs) والنسخ الاحتياطي اليومي
    fs.writeFileSync(path.join(APP, 'mari.cmd'), `@echo off\r\nsetlocal\r\nset "MARI_CONFIG=${envFile}"\r\nset "NODE_NO_WARNINGS=1"\r\nif /i "%~1"=="restart" ( "${SVC}" restart & goto :eof )\r\nif /i "%~1"=="status" ( "${SVC}" status & goto :eof )\r\nif /i "%~1"=="logs" ( powershell -NoProfile -Command "Get-Content -Tail 100 -Wait '${path.join(dataDir, 'logs', 'mari-service.out.log')}'" & goto :eof )\r\n"${NODE}" "${path.join(APP, 'app', 'server', 'cli.js')}" %*\r\n`);
    fs.writeFileSync(path.join(APP, 'mari-backup.cmd'), `@echo off\r\nset "MARI_CONFIG=${envFile}"\r\nset "NODE_NO_WARNINGS=1"\r\n"${NODE}" "${path.join(APP, 'app', 'server', 'cli.js')}" backup "${path.join(dataDir, 'backups')}" 14 >> "${path.join(dataDir, 'logs', 'backup.log')}" 2>&1\r\n`);
    sh('schtasks', ['/Create', '/F', '/TN', 'Mari Backup', '/SC', 'DAILY', '/ST', '02:30', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/TR', `"${path.join(APP, 'mari-backup.cmd')}"`]);
    say('backup: daily 02:30 → backups (keep 14)');

    const ok = await health(port, tls);
    if (!ok) {
        const log = path.join(dataDir, 'logs', 'mari-service.err.log');
        throw new Error(`Mar'i did not start on port ${port}. ${fs.existsSync(log) ? fs.readFileSync(log, 'utf8').slice(-1500) : ''}`);
    }
    say(`running: ${env.PUBLIC_URL}`);

    let adminText = '';
    if (opt.admin && opt.admin !== true) {
        const r = sh(NODE, [path.join(APP, 'app', 'server', 'cli.js'), 'admin', opt.admin], { timeout: 60_000 });
        adminText = (r.stdout || '').trim();
        if (r.status !== 0) say(`admin: ${r.stderr}`);
    }
    const lines = [
        `Mar'i ${upgrade ? 'upgraded' : 'installed'} — ${new Date().toISOString()}`,
        `URL: ${env.PUBLIC_URL}`,
        `Data: ${dataDir}`,
        `Config: ${envFile}`,
        adminText ? `\nAdmin account:\n${adminText}` : '',
        '\nCommands: "' + path.join(APP, 'mari.cmd') + '" reset-password <email> | backup <dir> | restart | status | logs',
    ];
    // المثبّت يقرأ الملخص بترميز Windows (ANSI)، فنُبقيه ASCII حتى لا تظهر رموز مثل «â€”»
    const ascii = lines.join('\r\n').replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\x00-\x7f]/g, '');
    fs.writeFileSync(path.join(dataDir, 'install-summary.txt'), ascii);
    console.log(lines.join('\n'));
}

function uninstall() {
    if (serviceExists()) { service('stop'); service('uninstall'); }
    sh('netsh', ['advfirewall', 'firewall', 'delete', 'rule', 'name=Mari']);
    sh('schtasks', ['/Delete', '/F', '/TN', 'Mari Backup']);
    say('service, firewall rule and backup task removed (data kept)');
}

// cli.js يقرأ MARI_CONFIG من البيئة
if (opt.data || fs.existsSync('C:\\ProgramData\\Mari\\mari.env')) process.env.MARI_CONFIG = path.join(path.resolve(opt.data || 'C:\\ProgramData\\Mari'), 'mari.env');

try {
    if (cmd === 'install') await install();
    else if (cmd === 'uninstall') uninstall();
    else if (cmd === 'stop') { if (serviceExists()) service('stop'); }
    else { console.error('usage: setup.mjs install|uninstall|stop ...'); process.exit(2); }
} catch (e) {
    console.error(`[mari] ERROR: ${e.message}`);
    process.exit(1);
}

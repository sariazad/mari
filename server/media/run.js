// مرئي — تشغيل أدوات الوسائط (ffmpeg / ffprobe / packager) بمصفوفة وسائط، لا عبر shell، فلا يُفسَّر أي مدخل.
import { spawn } from 'node:child_process';

export class MediaError extends Error {
    constructor(message) { super(message); this.code = 'media_failed'; }
}

/**
 * @param {string[]} cmd الأمر ووسائطه
 * @param {{cwd?: string, timeoutMs?: number, onLine?: (line: string) => void}} o
 * @returns {Promise<string>} المخرجات القياسية
 */
export function run(cmd, { cwd, timeoutMs = 3600_000, onLine } = {}) {
    return new Promise((resolve, reject) => {
        const p = spawn(cmd[0], cmd.slice(1), { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        let buf = '';
        const timer = setTimeout(() => { p.kill('SIGKILL'); }, timeoutMs);
        p.stdout.on('data', (c) => {
            const s = c.toString();
            out += s;
            if (out.length > 8_000_000) out = out.slice(-4_000_000);
            if (onLine) {
                buf += s;
                let i;
                while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
            }
        });
        p.stderr.on('data', (c) => { err = (err + c.toString()).slice(-20_000); });
        p.on('error', (e) => { clearTimeout(timer); reject(new MediaError(`${cmd[0]}: ${e.message}`)); });
        p.on('close', (code, signal) => {
            clearTimeout(timer);
            if (code === 0) return resolve(out);
            const tail = err.trim().split(/\r?\n/).slice(-10).join('\n');
            reject(new MediaError(`${cmd[0].split('/').pop()} exited with ${signal || code}: ${tail || '(no output)'}`));
        });
    });
}

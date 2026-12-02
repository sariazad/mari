// مرئي — التحويل بـ ffmpeg: جودة واحدة بإطارات مفتاحية متطابقة عبر السلّم، صور الغلاف، وورقة المعاينة.
import { run } from './run.js';

export const NVENC = 'h264_nvenc';
export const X264 = 'libx264';
const GOP_SECONDS = 2;

let detected = null;
/** NVENC إن وُجدت بطاقة NVIDIA تعمل، وإلا libx264. الكشف بترميز حقيقي صغير مرة واحدة. */
export async function pickEncoder(cfg) {
    if (cfg.encoder === 'nvenc') return NVENC;
    if (cfg.encoder === 'x264') return X264;
    if (detected) return detected;
    try {
        await run([cfg.ffmpeg, '-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=256x144:rate=25:duration=0.5', '-c:v', NVENC, '-f', 'null', '-'], { timeoutMs: 30_000 });
        detected = NVENC;
    } catch { detected = X264; }
    return detected;
}

export function videoArgs(encoder, kbps, gop, preset) {
    const common = ['-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.07)}k`, '-bufsize', `${kbps * 2}k`, '-g', String(gop), '-keyint_min', String(gop), '-pix_fmt', 'yuv420p', '-profile:v', 'high'];
    if (encoder === NVENC) return ['-c:v', NVENC, '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-forced-idr', '1', ...common];
    return ['-c:v', X264, '-preset', preset, '-sc_threshold', '0', ...common];
}

/**
 * جودة واحدة H.264/AAC بإطارات مفتاحية كل ثانيتين في كل الجودات (شرط حزمة CMAF واحدة قابلة للتبديل).
 * @returns {Promise<string>} المرمِّز المستخدم
 */
export async function transcode(cfg, { input, output, width, height, kbps, info, onProgress }) {
    const encoder = await pickEncoder(cfg);
    const gop = Math.max(1, Math.round((info.fps || 25) * GOP_SECONDS));
    const filters = [];
    // تحويلات الأشرطة غالباً متشابكة؛ إطار مقابل إطار يحافظ على معدل الإطارات
    if (info.interlaced) filters.push('yadif=mode=send_frame:parity=auto:deint=interlaced');
    filters.push(`scale=${width}:${height}:flags=lanczos`, 'setsar=1', 'format=yuv420p');

    const cmd = [cfg.ffmpeg, '-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0:v:0'];
    if (info.hasAudio) cmd.push('-map', '0:a:0');
    cmd.push('-vf', filters.join(','), ...videoArgs(encoder, kbps, gop, cfg.x264Preset), '-force_key_frames', `expr:gte(t,n_forced*${GOP_SECONDS})`);
    if (info.hasAudio) cmd.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000');
    cmd.push('-map_metadata', '-1', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-loglevel', 'error', output);

    const total = Math.max(1, Math.round((info.duration || 1) * 1e6));
    let last = -1;
    await run(cmd, {
        timeoutMs: 6 * 3600_000,
        onLine: (line) => {
            if (!onProgress || !line.startsWith('out_time_us=')) return;
            const pct = Math.min(99, Math.max(0, Math.floor(Number(line.slice(12)) * 100 / total)));
            if (pct >= last + 5) { last = pct; onProgress(pct); }
        },
    });
    return encoder;
}

/** إطار واحد (بحث سريع قبل الإدخال). */
export function frame(cfg, input, seconds, output, width = 1280) {
    return run([cfg.ffmpeg, '-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-ss', Math.max(0, seconds).toFixed(3), '-i', input, '-frames:v', '1', '-vf', `scale=${width}:-2:flags=lanczos,setsar=1`, '-q:v', '3', output], { timeoutMs: 600_000 });
}

/** ورقة معاينة واحدة (صورة كل interval ثانية) ووصف موقعها. */
export async function sprite(cfg, { input, duration, output, interval = 10, columns = 10, tileW = 160, tileH = 90 }) {
    const count = Math.max(1, Math.ceil(duration / interval));
    const cols = Math.min(columns, count);
    const rows = Math.ceil(count / cols);
    await run([cfg.ffmpeg, '-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', input, '-an', '-sn',
        '-vf', `fps=1/${interval},scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease:flags=bilinear,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:color=black,tile=${cols}x${rows}`,
        '-frames:v', '1', '-q:v', '5', output], { timeoutMs: 3600_000 });
    return { count, columns: cols, rows };
}

const ts = (sec) => {
    const ms = Math.round(sec * 1000);
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms % 3600000 / 60000))}:${p(Math.floor(ms % 60000 / 1000))}.${p(ms % 1000, 3)}`;
};
export { ts as vttTimestamp };

/** WebVTT يشير إلى مواقع الصور داخل الورقة (#xywh)، بمسار نسبي يرث رابط الملف الموقّع. */
export function spriteVtt(image, duration, interval, count, columns, tileW = 160, tileH = 90) {
    const lines = ['WEBVTT', ''];
    for (let i = 0; i < count; i++) {
        const start = i * interval;
        const end = Math.min((i + 1) * interval, Math.max(duration, start + 0.001));
        lines.push(`${ts(start)} --> ${ts(end)}`, `${image}#xywh=${(i % columns) * tileW},${Math.floor(i / columns) * tileH},${tileW},${tileH}`, '');
    }
    return lines.join('\n');
}

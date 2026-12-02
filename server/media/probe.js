// مرئي — فحص الملف بـ ffprobe وتوحيد النتيجة: الأبعاد الفعلية للعرض، التدوير، التشابك (الأشرطة)، الصوت.
import { run, MediaError } from './run.js';

const ratio = (v) => {
    const m = String(v || '').trim().match(/^(\d+(?:\.\d+)?)[:/](\d+(?:\.\d+)?)$/);
    if (!m) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; }
    const a = Number(m[1]), b = Number(m[2]);
    return a > 0 && b > 0 ? a / b : null;
};

/** يحوّل مخرجات ffprobe إلى وصف موحّد. */
export function parseProbe(json) {
    const streams = json?.streams || [];
    const video = streams.find((s) => s.codec_type === 'video' && Number(s.disposition?.attached_pic || 0) !== 1) || null;
    const audio = streams.find((s) => s.codec_type === 'audio') || null;
    let width = Number(video?.width || 0);
    let height = Number(video?.height || 0);

    // الجوال يحفظ الفيديو العمودي أفقياً مع علامة تدوير
    let rotation = Math.abs(Number(video?.tags?.rotate || 0));
    for (const sd of video?.side_data_list || []) if (sd.rotation != null) rotation = Math.abs(Number(sd.rotation));
    const rotated = rotation === 90 || rotation === 270;
    if (rotated) [width, height] = [height, width];

    const sar = ratio(video?.sample_aspect_ratio) || 1;
    let dar = height > 0 ? (width * sar) / height : 16 / 9;
    const declared = ratio(video?.display_aspect_ratio);
    if (!rotated && declared) dar = declared;

    let fps = ratio(video?.avg_frame_rate) || ratio(video?.r_frame_rate) || 25;
    if (fps > 120) fps = 25;
    const interlaced = ['tt', 'bb', 'tb', 'bt'].includes(String(video?.field_order || '').toLowerCase());
    const duration = Number(json?.format?.duration || video?.duration || audio?.duration || 0);

    return {
        duration: Math.round(duration * 1000) / 1000,
        width, height,
        dar: Math.round(dar * 100000) / 100000,
        fps: Math.round(fps * 1000) / 1000,
        interlaced,
        hasVideo: !!video && width > 0 && height > 0,
        hasAudio: !!audio,
        videoCodec: video?.codec_name || null,
        audioCodec: audio?.codec_name || null,
    };
}

export async function probe(cfg, input) {
    const out = await run([cfg.ffprobe, '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input], { timeoutMs: 600_000 });
    let json;
    try { json = JSON.parse(out); } catch { throw new MediaError('ffprobe returned invalid JSON'); }
    if (!json?.streams?.length) throw new MediaError('no media streams');
    return { info: parseProbe(json), raw: json };
}

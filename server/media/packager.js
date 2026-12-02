// مرئي — Shaka Packager: مجموعة CMAF واحدة (fMP4) يشير إليها HLS وDASH معاً، فلا يُخزَّن الفيديو مرتين.
//   master.m3u8 · manifest.mpd · v{h}.m3u8 · v{h}/init.mp4 · v{h}/{n}.m4s · audio.m3u8 · audio/…
import { run } from './run.js';

export const HLS_MASTER = 'master.m3u8';
export const DASH_MANIFEST = 'manifest.mpd';
const SEGMENT = '4';

/**
 * @param {Record<number,string>} videos الارتفاع ← مسار MP4
 * @param {string|null} audio مسار MP4 يحمل الصوت
 * @param {string} outDir مجلد المخرجات (تُكتب المسارات نسبية إليه)
 */
export function packageCmaf(cfg, videos, audio, outDir) {
    const heights = Object.keys(videos).map(Number).sort((a, b) => a - b);
    const desc = heights.map((h) => [`in=${videos[h]}`, 'stream=video', `init_segment=v${h}/init.mp4`, `segment_template=v${h}/$Number$.m4s`, `playlist_name=v${h}.m3u8`, `iframe_playlist_name=v${h}_iframe.m3u8`].join(','));
    if (audio) desc.push([`in=${audio}`, 'stream=audio', 'init_segment=audio/init.mp4', 'segment_template=audio/$Number$.m4s', 'playlist_name=audio.m3u8', 'hls_group_id=audio', 'hls_name=main'].join(','));
    return run([cfg.packager, ...desc,
        '--segment_duration', SEGMENT, '--fragment_duration', SEGMENT,
        '--hls_playlist_type', 'VOD', '--generate_static_live_mpd',
        '--hls_master_playlist_output', HLS_MASTER, '--mpd_output', DASH_MANIFEST,
    ], { cwd: outDir, timeoutMs: 2 * 3600_000 });
}

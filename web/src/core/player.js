// مرئي — مشغّل HLS: hls.js حيث يتوفر MSE (كروم/إيدج/فايرفوكس)، والتشغيل الأصلي في سفاري. مع قائمة اختيار الجودة.
import { h } from './dom.js';
import { t } from './i18n.js';

export async function createPlayer(container, { src, poster, captions, onError } = {}) {
    const video = h('video', { controls: true, playsinline: true, preload: 'metadata', poster: poster || null, style: { width: '100%', display: 'block', background: '#000', aspectRatio: '16 / 9', borderRadius: 'inherit' } });
    const quality = h('select.select', { 'aria-label': t('portal.quality'), style: { width: 'auto', height: '30px', display: 'none' } });
    // الترجمة المصاحبة من التفريغ الصوتي (WebVTT بنفس الرابط الموقّع)
    if (captions) video.append(h('track', { kind: 'subtitles', src: captions, srclang: 'ar', label: t('portal.captions') }));
    container.replaceChildren(video);
    let hls = null;
    const mse = typeof window.MediaSource !== 'undefined' || typeof window.ManagedMediaSource !== 'undefined';
    if (mse) {
        const { default: Hls } = await import('hls.js');
        if (Hls.isSupported()) {
            hls = new Hls({ capLevelToPlayerSize: true });
            hls.on(Hls.Events.MANIFEST_PARSED, (_, d) => {
                const levels = d.levels.map((l, i) => ({ i, height: l.height })).sort((a, b) => b.height - a.height);
                quality.replaceChildren(h('option', { value: '-1' }, t('portal.auto')), ...levels.map((l) => h('option', { value: String(l.i) }, `${l.height}p`)));
                quality.style.display = levels.length > 1 ? '' : 'none';
            });
            quality.addEventListener('change', () => { hls.currentLevel = Number(quality.value); });
            hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) { if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError(); else onError?.(d); } });
            hls.loadSource(src);
            hls.attachMedia(video);
        } else video.src = src;
    } else video.src = src;
    video.addEventListener('error', () => onError?.(video.error));
    return {
        video, quality,
        destroy() { hls?.destroy(); video.pause(); video.removeAttribute('src'); video.load(); },
    };
}

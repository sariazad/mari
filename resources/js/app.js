// Public portal entry point.
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';

import videojs from 'video.js';
import 'video.js/dist/video-js.css';
import arabic from 'video.js/dist/lang/ar.json';

import { registerThumbnails } from './player/thumbnails';

videojs.addLanguage('ar', arabic);
registerThumbnails(videojs);

/**
 * Mounts every <video data-mari-player> on the page.
 * Expected data attributes:
 *   data-hls          signed URL of the CMAF HLS master playlist
 *   data-dash         signed URL of the DASH manifest (fallback)
 *   data-thumbnails   signed URL of the sprite WebVTT (optional)
 */
function mountPlayers(root = document) {
    root.querySelectorAll('video[data-mari-player]').forEach((el) => {
        if (el.dataset.mounted === '1') {
            return;
        }
        el.dataset.mounted = '1';

        const player = videojs(el, {
            controls: true,
            fluid: true,
            preload: 'metadata',
            language: document.documentElement.lang || 'ar',
            playbackRates: [0.75, 1, 1.25, 1.5, 2],
            html5: {
                vhs: {
                    // Safari plays HLS natively; everywhere else use VHS (MSE).
                    overrideNative: !videojs.browser.IS_ANY_SAFARI,
                },
            },
        });

        const sources = [];
        if (el.dataset.hls) {
            sources.push({ src: el.dataset.hls, type: 'application/x-mpegURL' });
        }
        if (el.dataset.dash) {
            sources.push({ src: el.dataset.dash, type: 'application/dash+xml' });
        }
        player.src(sources);

        if (el.dataset.thumbnails) {
            player.mariThumbnails({ src: el.dataset.thumbnails });
        }

        // Deep link: ?t=SECONDS (used by "search inside speech" in phase 3).
        const t = Number(new URLSearchParams(window.location.search).get('t'));
        if (Number.isFinite(t) && t > 0) {
            player.one('loadedmetadata', () => player.currentTime(t));
        }
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => mountPlayers());
} else {
    mountPlayers();
}

window.mariMountPlayers = mountPlayers;

// Filament back-office additions: local fonts (no CDN — works offline) and
// the resumable uploader (Uppy + tus, straight into object storage).
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';

import Uppy from '@uppy/core';
import Dashboard from '@uppy/dashboard';
import Tus from '@uppy/tus';
import arabic from '@uppy/locales/lib/ar_SA.js';

import '@uppy/core/css/style.min.css';
import '@uppy/dashboard/css/style.min.css';

/**
 * @param {HTMLElement} target
 * @param {object} options
 * @param {string} options.endpoint            tus endpoint, e.g. "/files/"
 * @param {string[]} options.allowed           allowed extensions (".mp4", ...)
 * @param {(name: string, size: number) => Promise<string>} options.requestTicket
 * @param {() => void} [options.onComplete]
 */
window.mariUploader = function mariUploader(target, options) {
    const rtl = document.documentElement.dir === 'rtl';

    const uppy = new Uppy({
        autoProceed: false,
        locale: rtl ? arabic : undefined,
        restrictions: {
            allowedFileTypes: options.allowed,
        },
    });

    uppy.use(Dashboard, {
        target,
        inline: true,
        width: '100%',
        height: 380,
        proudlyDisplayPoweredByUppy: false,
        showProgressDetails: true,
        hideRetryButton: false,
        hideCancelButton: false,
    });

    uppy.use(Tus, {
        endpoint: options.endpoint,
        chunkSize: 64 * 1024 * 1024,
        retryDelays: [0, 3000, 10000, 30000, 60000],
        removeFingerprintOnSuccess: true,
        allowedMetaFields: ['name', 'type', 'ticket'],
    });

    // Every file gets its own short-lived upload ticket from Laravel. tusd's
    // pre-create hook validates it and decides the object key (a ULID), so
    // the client never chooses a storage path.
    uppy.addPreProcessor(async (fileIDs) => {
        for (const id of fileIDs) {
            const file = uppy.getFile(id);
            if (file.meta.ticket) {
                continue;
            }
            const ticket = await options.requestTicket(file.name, file.size);
            uppy.setFileMeta(id, { ticket });
        }
    });

    uppy.on('complete', () => {
        options.onComplete?.();
    });

    return uppy;
};

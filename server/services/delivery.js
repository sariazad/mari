// مرئي — تقديم الوسائط بروابط موقّعة قصيرة العمر:  /media/<token>/<expires>/<asset uid>/<path>
// الرمز يغطي مجلد الملف كاملاً، فتعمل الروابط النسبية داخل HLS/DASH وملف المعاينة دون توقيع كل مقطع.
// الصلاحية تُفحص في الخادم قبل إصدار الرابط (portal.canView). يدعم Range، ويمكن وضع Nginx أمامه للتخزين المؤقت.
import fs from 'node:fs';
import path from 'node:path';
import { mediaToken, checkMediaToken } from '../security.js';
import { send, SECURITY_HEADERS } from '../http.js';
import { HLS_MASTER, DASH_MANIFEST } from '../media/packager.js';

const MIME = {
    '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4',
    '.jpg': 'image/jpeg', '.vtt': 'text/vtt; charset=utf-8',
};
const RX = /^\/media\/([A-Za-z0-9_-]{22})\/(\d{9,12})\/([a-z0-9]{8,32})\/([A-Za-z0-9_][A-Za-z0-9_./-]*)$/;

export function makeDelivery(app) {
    const { cfg, keys, paths } = app;

    function url(uid, rel, ttlMinutes = cfg.mediaTtlMinutes) {
        // تقريب الانتهاء لخمس دقائق: الرابط ثابت لفترة قصيرة فيستفيد منه التخزين المؤقت
        const exp = Math.ceil((Date.now() / 1000 + ttlMinutes * 60) / 300) * 300;
        return `/media/${mediaToken(keys.media, uid, exp)}/${exp}/${uid}/${rel}`;
    }

    function urlsFor(a) {
        if (!a.playable_at) return null;
        return {
            hls: url(a.uid, `cmaf/${HLS_MASTER}`),
            dash: url(a.uid, `cmaf/${DASH_MANIFEST}`),
            poster: a.poster ? url(a.uid, a.poster) : null,
            thumbnails: a.sprite_vtt ? url(a.uid, a.sprite_vtt) : null,
            captions: a.captions ? url(a.uid, a.captions) : null,
        };
    }

    /** يعالج /media/… ويعيد true إن تولّى الطلب. */
    function serve(req, res, pathname) {
        const m = pathname.match(RX);
        if (!m) return false;
        const [, token, exp, uid, rel] = m;
        if (rel.includes('..')) { send(res, 400, 'bad path'); return true; }
        if (!checkMediaToken(keys.media, uid, exp, token)) { send(res, Number(exp) * 1000 < Date.now() ? 410 : 403, 'forbidden'); return true; }
        const file = paths.servable(uid, rel);
        if (!file) { send(res, 400, 'bad path'); return true; }
        fs.stat(file, (err, st) => {
            if (err || !st.isFile()) return send(res, 404, 'not found');
            const ext = path.extname(file);
            const manifest = ['.m3u8', '.mpd', '.vtt'].includes(ext);
            const headers = {
                ...SECURITY_HEADERS,
                'Content-Type': MIME[ext] || 'application/octet-stream',
                'Accept-Ranges': 'bytes',
                // القوائم تتغير عند إعادة التحزيم (معاينة ← كاملة)؛ المقاطع والصور ثابتة
                'Cache-Control': manifest ? 'no-cache' : 'private, max-age=31536000, immutable',
                'Last-Modified': st.mtime.toUTCString(),
            };
            delete headers['Content-Security-Policy'];
            const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
            if (range && (range[1] || range[2])) {
                let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
                let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
                start = Math.max(0, start);
                end = Math.min(st.size - 1, end);
                if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
                res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
                if (req.method === 'HEAD') return res.end();
                return fs.createReadStream(file, { start, end }).pipe(res);
            }
            res.writeHead(200, { ...headers, 'Content-Length': st.size });
            if (req.method === 'HEAD') return res.end();
            fs.createReadStream(file).pipe(res);
        });
        return true;
    }

    return { url, urlsFor, serve };
}

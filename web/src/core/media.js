// مرئي — تنسيق المدد والأحجام والدقة للعرض.
import { fmtNum } from './i18n.js';

export function fmtDur(sec) {
    if (sec == null || !Number.isFinite(Number(sec))) return '—';
    const s = Math.max(0, Math.round(Number(sec)));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}
export function fmtBytes(n) {
    if (n == null) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let v = Number(n), i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${fmtNum(v, { maximumFractionDigits: v < 10 && i ? 1 : 0 })} ${u[i]}`;
}
export const fmtRes = (a) => (a?.width && a?.height ? `${a.width}×${a.height}` : '—');
/** أعلى جودة منتهية، مثل «1080p» */
export const topRendition = (renditions = []) => { const d = renditions.filter((r) => r.state === 'done').map((r) => r.height); return d.length ? `${Math.max(...d)}p` : null; };

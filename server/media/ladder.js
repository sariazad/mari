// مرئي — سلّم الجودات: لا تكبير فوق ارتفاع المصدر (أشرطة SD تبقى SD)، والعرض يتبع نسبة العرض الفعلية.

export const LADDER = [
    { height: 240, kbps: 400 },
    { height: 360, kbps: 800 },
    { height: 480, kbps: 1400 },
    { height: 720, kbps: 2800 },
    { height: 1080, kbps: 5000 },
];
/** الجودات حتى هذا الارتفاع تُحزَّم أولاً فيصبح الفيديو قابلاً للتشغيل خلال دقائق. */
export const PREVIEW_MAX = 360;

const even = (n) => { const v = Math.max(2, Math.round(n)); return v % 2 ? v + 1 : v; };

export function ladderFor(sourceHeight, dar, rungs = LADDER) {
    if (!sourceHeight || sourceHeight <= 0) return [];
    const aspect = dar > 0 ? dar : 16 / 9;
    const sorted = [...rungs].sort((a, b) => a.height - b.height);
    let picked = sorted.filter((r) => r.height <= sourceHeight);
    if (!picked.length) {
        const h = even(sourceHeight);
        picked = [{ height: h, kbps: Math.max(150, Math.round(sorted[0].kbps * h / sorted[0].height)) }];
    }
    return picked.map((r) => ({ height: r.height, width: even(r.height * aspect), kbps: r.kbps }));
}

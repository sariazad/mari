// مرئي — مخطط تصميم الصفحات العامة: صفحة كل قناة (مجموعة) والصفحة الرئيسية للبوابة.
// نفس فكرة مصمم صفحة الفعالية في «تنظيم»: قوالب جاهزة، تخطيط الغلاف، الألوان والوضع والخط، الخلفية،
// البطاقات، ترتيب الأقسام وإظهارها، قسم مخصص، والحركة. الخادم والواجهة يستعملان normalizeDesign نفسها،
// فأي قيمة غير صالحة تعود للافتراضي بدل أن تكسر الصفحة.

export const FONTS = ['inherit', 'IBM Plex Sans Arabic', 'Tajawal', 'Tahoma', 'system-ui'];
export const LAYOUTS = ['banner', 'split', 'center', 'minimal'];
export const MODES = ['inherit', 'light', 'dark'];
export const BG_KINDS = ['brand', 'solid', 'gradient', 'pattern', 'image'];
export const PATTERNS = ['dots', 'grid', 'diagonal', 'waves'];
export const HERO_HEIGHTS = ['sm', 'md', 'lg'];
export const ALIGNS = ['start', 'center'];
export const CARD_STYLES = ['poster', 'overlay', 'list', 'compact'];
export const RATIOS = ['16/9', '4/3', '1/1', '2/3'];
export const HOVERS = ['lift', 'zoom', 'glow', 'none'];
export const SORTS = ['newest', 'oldest', 'title', 'catalog'];
export const REVEALS = ['none', 'fade', 'rise', 'zoom'];
export const CHANNEL_STYLES = ['tiles', 'covers', 'chips'];
export const SECTIONS = { channel: ['about', 'featured', 'custom', 'grid'], home: ['hero', 'assigned', 'channels', 'featured', 'latest', 'custom'] };
export const SCOPES = Object.keys(SECTIONS);
export const MAX_IMAGE_CHARS = 1_500_000;

const base = (scope) => ({
    v: 1,
    preset: 'classic',
    layout: 'banner',
    theme: { mode: 'inherit', primary: '', accent: '', radius: -1, font: 'inherit', tint: 0 },
    background: { kind: 'brand', color1: '#0b5394', color2: '#1d2b3a', angle: 135, pattern: 'dots', image: null, overlay: 45, animated: false },
    hero: { height: 'md', align: 'start', cover: null, logo: null, title_ar: '', title_en: '', tagline_ar: '', tagline_en: '', show_count: true, show_search: true },
    cards: { style: 'poster', columns: 0, ratio: '16/9', hover: 'lift', show_duration: true, show_date: false, show_catalog: true, show_channel: scope === 'home', title_lines: 2 },
    sections: SECTIONS[scope].map((key) => ({ key, on: key !== 'custom' && key !== 'featured' })),
    featured: { uid: '', title_ar: '', title_en: '' },
    custom: { title_ar: '', title_en: '', body_ar: '', body_en: '', button_ar: '', button_en: '', url: '' },
    grid: { sort: 'newest', page_size: 24, title_ar: '', title_en: '' },
    channels: { style: 'tiles', show_count: true },
    motion: { reveal: 'rise', parallax: true },
    watch_theme: true,
});
export const defaultDesign = (scope = 'channel') => base(SCOPES.includes(scope) ? scope : 'channel');

/** القوالب: تغيّر المظهر فقط (الألوان، التخطيط، البطاقات، الحركة) وتُبقي المحتوى والصور كما هي. */
export const PRESETS = {
    classic: { layout: 'banner', theme: { mode: 'inherit', primary: '', accent: '', radius: -1, font: 'inherit', tint: 0 }, background: { kind: 'brand', pattern: 'dots', animated: false, overlay: 45 }, cards: { style: 'poster', ratio: '16/9', hover: 'lift' }, motion: { reveal: 'rise', parallax: true } },
    cinema: { layout: 'banner', theme: { mode: 'dark', primary: '#e50914', accent: '#f5c518', radius: 6, font: 'inherit', tint: 0 }, background: { kind: 'gradient', color1: '#000000', color2: '#3a0a0e', angle: 160, animated: false, overlay: 60 }, hero: { height: 'lg' }, cards: { style: 'overlay', ratio: '2/3', hover: 'zoom' }, motion: { reveal: 'zoom', parallax: true } },
    academic: { layout: 'split', theme: { mode: 'light', primary: '#0b5394', accent: '#c8a24a', radius: 10, font: 'IBM Plex Sans Arabic', tint: 4 }, background: { kind: 'pattern', color1: '#0b5394', color2: '#123b63', angle: 135, pattern: 'grid', animated: false, overlay: 45 }, hero: { height: 'md' }, cards: { style: 'list', ratio: '16/9', hover: 'lift' }, motion: { reveal: 'fade', parallax: false } },
    calm: { layout: 'center', theme: { mode: 'light', primary: '#2f7d6d', accent: '#e8a87c', radius: 18, font: 'Tajawal', tint: 8 }, background: { kind: 'gradient', color1: '#7fb8a8', color2: '#f3d9c4', angle: 120, animated: true, overlay: 20 }, hero: { height: 'md', align: 'center' }, cards: { style: 'poster', ratio: '4/3', hover: 'glow' }, motion: { reveal: 'rise', parallax: true } },
    vivid: { layout: 'banner', theme: { mode: 'inherit', primary: '#6d28d9', accent: '#f472b6', radius: 16, font: 'inherit', tint: 6 }, background: { kind: 'pattern', color1: '#6d28d9', color2: '#db2777', angle: 120, pattern: 'waves', animated: true, overlay: 35 }, hero: { height: 'lg' }, cards: { style: 'overlay', ratio: '16/9', hover: 'glow' }, motion: { reveal: 'zoom', parallax: true } },
    minimal: { layout: 'minimal', theme: { mode: 'inherit', primary: '', accent: '', radius: 4, font: 'system-ui', tint: 0 }, background: { kind: 'brand', animated: false, overlay: 0 }, hero: { height: 'sm', align: 'start' }, cards: { style: 'compact', ratio: '16/9', hover: 'none' }, motion: { reveal: 'none', parallax: false } },
};
/** ألوان معاينة القالب في المصمم. */
export const PRESET_SWATCH = { classic: ['var(--sidebar)', 'var(--primary)'], cinema: ['#000', '#e50914'], academic: ['#0b5394', '#c8a24a'], calm: ['#7fb8a8', '#f3d9c4'], vivid: ['#6d28d9', '#f472b6'], minimal: ['#e8ecef', '#9aa5b1'] };

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const oneOf = (list, v, d) => (list.includes(v) ? v : d);
const color = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
const optColor = (v) => (v === '' || v == null ? '' : color(v, ''));
const num = (v, min, max, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d; };
const str = (v, max = 200) => (v == null ? '' : String(v).replace(/[<>]/g, '').slice(0, max));
const bool = (v, d) => (typeof v === 'boolean' ? v : v === 1 || v === 0 ? !!v : d);
export const isImage = (v) => typeof v === 'string' && v.length <= MAX_IMAGE_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
const image = (v) => (isImage(v) ? v : null);
const url = (v) => { const s = str(v, 500).trim(); return /^(https?:\/\/|\/)[^\s"'`]*$/i.test(s) && !/^\/\//.test(s) ? s : ''; };
const uid = (v) => (typeof v === 'string' && /^[a-z0-9]{4,40}$/.test(v) ? v : '');

/** يُرجع تصميماً كاملاً صالحاً من أي مدخل (حتى null أو JSON تالف). */
export function normalizeDesign(input, scope = 'channel') {
    const S = SCOPES.includes(scope) ? scope : 'channel';
    const d = base(S);
    const i = isObj(input) ? input : {};
    const g = (k) => (isObj(i[k]) ? i[k] : {});
    const th = g('theme'), bg = g('background'), he = g('hero'), ca = g('cards'), fe = g('featured'), cu = g('custom'), gr = g('grid'), ch = g('channels'), mo = g('motion');
    const out = {
        v: 1,
        preset: oneOf([...Object.keys(PRESETS), 'custom'], i.preset, d.preset),
        layout: oneOf(LAYOUTS, i.layout, d.layout),
        theme: { mode: oneOf(MODES, th.mode, d.theme.mode), primary: optColor(th.primary), accent: optColor(th.accent), radius: num(th.radius, -1, 28, -1), font: oneOf(FONTS, th.font, 'inherit'), tint: num(th.tint, 0, 20, 0) },
        background: { kind: oneOf(BG_KINDS, bg.kind, d.background.kind), color1: color(bg.color1, d.background.color1), color2: color(bg.color2, d.background.color2), angle: num(bg.angle, 0, 360, 135), pattern: oneOf(PATTERNS, bg.pattern, 'dots'), image: image(bg.image), overlay: num(bg.overlay, 0, 90, 45), animated: bool(bg.animated, false) },
        hero: { height: oneOf(HERO_HEIGHTS, he.height, 'md'), align: oneOf(ALIGNS, he.align, 'start'), cover: image(he.cover), logo: image(he.logo), title_ar: str(he.title_ar, 120), title_en: str(he.title_en, 120), tagline_ar: str(he.tagline_ar, 300), tagline_en: str(he.tagline_en, 300), show_count: bool(he.show_count, true), show_search: bool(he.show_search, true) },
        cards: { style: oneOf(CARD_STYLES, ca.style, 'poster'), columns: [0, 2, 3, 4, 5, 6].includes(Number(ca.columns)) ? Number(ca.columns) : 0, ratio: oneOf(RATIOS, ca.ratio, '16/9'), hover: oneOf(HOVERS, ca.hover, 'lift'), show_duration: bool(ca.show_duration, true), show_date: bool(ca.show_date, false), show_catalog: bool(ca.show_catalog, true), show_channel: bool(ca.show_channel, d.cards.show_channel), title_lines: num(ca.title_lines, 1, 3, 2) },
        sections: [],
        featured: { uid: uid(fe.uid), title_ar: str(fe.title_ar, 120), title_en: str(fe.title_en, 120) },
        custom: { title_ar: str(cu.title_ar, 120), title_en: str(cu.title_en, 120), body_ar: str(cu.body_ar, 4000), body_en: str(cu.body_en, 4000), button_ar: str(cu.button_ar, 60), button_en: str(cu.button_en, 60), url: url(cu.url) },
        grid: { sort: oneOf(SORTS, gr.sort, 'newest'), page_size: [12, 24, 36, 48].includes(Number(gr.page_size)) ? Number(gr.page_size) : 24, title_ar: str(gr.title_ar, 120), title_en: str(gr.title_en, 120) },
        channels: { style: oneOf(CHANNEL_STYLES, ch.style, 'tiles'), show_count: bool(ch.show_count, true) },
        motion: { reveal: oneOf(REVEALS, mo.reveal, 'rise'), parallax: bool(mo.parallax, true) },
        watch_theme: bool(i.watch_theme, true),
    };
    // الأقسام: بالترتيب المرسل، بلا تكرار، وما نقص يُضاف في آخرها بحالته الافتراضية
    const allowed = SECTIONS[S];
    const seen = new Set();
    for (const s of Array.isArray(i.sections) ? i.sections : []) {
        if (isObj(s) && allowed.includes(s.key) && !seen.has(s.key)) { seen.add(s.key); out.sections.push({ key: s.key, on: bool(s.on, true) }); }
    }
    // قسم جديد لم يكن في تصميم محفوظ قديم: يُضاف في موضعه الافتراضي لا في الآخر
    d.sections.forEach((s, idx) => { if (!seen.has(s.key)) out.sections.splice(Math.min(idx, out.sections.length), 0, { ...s }); });
    return out;
}

/** دمج على مستويين (لتطبيق قالب أو تعديل جزئي) ثم تطبيع. */
export function mergeDesign(current, patch, scope = 'channel') {
    const c = normalizeDesign(current, scope);
    for (const [k, v] of Object.entries(patch || {})) c[k] = isObj(v) && isObj(c[k]) ? { ...c[k], ...v } : v;
    return normalizeDesign(c, scope);
}
export const applyPreset = (current, name, scope) => (PRESETS[name] ? mergeDesign(current, { ...PRESETS[name], preset: name }, scope) : normalizeDesign(current, scope));

export function parseDesign(text, scope = 'channel') {
    if (isObj(text)) return normalizeDesign(text, scope);
    try { return normalizeDesign(JSON.parse(text || 'null'), scope); } catch { return normalizeDesign(null, scope); }
}
/** نسخة للتدقيق: الصور تُستبدل بوصف قصير حتى لا يتضخم سجل التدقيق. */
export function designForAudit(d) {
    const x = JSON.parse(JSON.stringify(d || {}));
    const strip = (o) => { for (const k of Object.keys(o || {})) { if (typeof o[k] === 'string' && o[k].startsWith('data:image')) o[k] = `[image ${Math.round(o[k].length / 1024)}KB]`; else if (isObj(o[k])) strip(o[k]); } };
    strip(x);
    return x;
}

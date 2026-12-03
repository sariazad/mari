// مرئي — المصطلحات القابلة للتخصيص: ماذا نسمّي «المجموعة» و«السجل» في كل الواجهات والرسائل.
// الافتراضي: قناة/قنوات و فيديو/فيديوهات. النصوص تستخدم رموزاً تُستبدل وقت العرض:
//   {coll} {colls} {the_coll} {the_colls} {Coll} {Colls}   ← المجموعة
//   {item} {items} {the_item} {the_items} {Item} {Items}   ← السجل
//   {coll?مذكر|مؤنث} و {item?مذكر|مؤنث}                  ← اختيار حسب جنس الكلمة (للأفعال والصفات العربية)
// الحرف الكبير ({Item}) يكبّر أول حرف للإنجليزية، ولا يغيّر العربية.

export const TERM_KEYS = ['coll', 'item'];
export const LANGS = ['ar', 'en'];

const T = (one, many, gender) => ({ one, many, gender });
/** القوالب الجاهزة؛ يختار المشرف منها أو يكتب مصطلحاته. */
export const TERM_PRESETS = {
    channels: { coll: { ar: T('قناة', 'قنوات', 'f'), en: T('channel', 'channels') }, item: { ar: T('فيديو', 'فيديوهات', 'm'), en: T('video', 'videos') } },
    collections: { coll: { ar: T('مجموعة', 'مجموعات', 'f'), en: T('collection', 'collections') }, item: { ar: T('سجل', 'سجلات', 'm'), en: T('record', 'records') } },
    library: { coll: { ar: T('مكتبة', 'مكتبات', 'f'), en: T('library', 'libraries') }, item: { ar: T('مادة', 'مواد', 'f'), en: T('item', 'items') } },
    programs: { coll: { ar: T('برنامج', 'برامج', 'm'), en: T('program', 'programs') }, item: { ar: T('حلقة', 'حلقات', 'f'), en: T('episode', 'episodes') } },
    series: { coll: { ar: T('سلسلة', 'سلاسل', 'f'), en: T('series', 'series') }, item: { ar: T('درس', 'دروس', 'm'), en: T('lesson', 'lessons') } },
};
export const DEFAULT_PRESET = 'channels';

const clean = (v, max = 40) => String(v ?? '').replace(/[{}<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
/** «القناة» من «قناة» — إن لم تبدأ الكلمة بأل التعريف. */
export const arDefinite = (w) => (!w ? '' : /^ال/.test(w) ? w : `ال${w}`);

/** يكمل الصيغ الناقصة ويتحقق من كل قيمة؛ أي مدخل غير صالح يعود للافتراضي. */
export function normalizeTerms(input) {
    const src = input && typeof input === 'object' ? input : {};
    const preset = TERM_PRESETS[src.preset] ? src.preset : src.preset === 'custom' ? 'custom' : DEFAULT_PRESET;
    const base = TERM_PRESETS[preset === 'custom' ? DEFAULT_PRESET : preset];
    const out = { preset };
    for (const k of TERM_KEYS) {
        out[k] = {};
        for (const l of LANGS) {
            const d = base[k][l];
            const s = (preset === 'custom' ? src[k]?.[l] : null) || {};
            const one = clean(s.one) || d.one;
            const many = clean(s.many) || (s.one ? one : d.many);
            const t = { one, many, gender: ['m', 'f'].includes(s.gender) ? s.gender : d.gender || 'm' };
            if (l === 'ar') { t.the_one = clean(s.the_one) || arDefinite(one); t.the_many = clean(s.the_many) || arDefinite(many); }
            else { t.the_one = clean(s.the_one) || one; t.the_many = clean(s.the_many) || many; }
            out[k][l] = t;
        }
    }
    return out;
}

const cap = (s) => (s ? s.charAt(0).toLocaleUpperCase('en') + s.slice(1) : s);
const TOKEN = /\{(Coll|coll|Item|item)(s)?\}|\{the_(coll|item)(s)?\}|\{(coll|item)\?([^|{}]*)\|([^{}]*)\}/g;

/** يستبدل رموز المصطلحات في نص بلغة محددة. */
export function fillTerms(str, terms, lang) {
    if (typeof str !== 'string' || str.indexOf('{') < 0) return str;
    const T2 = terms || normalizeTerms(null);
    const L = LANGS.includes(lang) ? lang : 'ar';
    return str.replace(TOKEN, (m, word, plural, theWord, thePlural, gWord, male, female) => {
        if (word) { const t = T2[word.toLowerCase()][L]; const v = plural ? t.many : t.one; return word[0] === word[0].toUpperCase() ? cap(v) : v; }
        if (theWord) { const t = T2[theWord][L]; return thePlural ? t.the_many : t.the_one; }
        return T2[gWord][L].gender === 'f' ? female : male;
    });
}

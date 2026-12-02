// مرئي — توحيد النص العربي للبحث: يُطبَّق نفسه عند الفهرسة وعند الاستعلام.
//  NFKC · حذف التشكيل والتطويل · أ إ آ ٱ ← ا · ة ← ه · ى ← ي · الأرقام الهندية ← لاتينية · أحرف صغيرة

const LETTERS = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ة': 'ه', 'ى': 'ي' }; // i18n-ok: جدول توحيد
const DIGITS = '٠١٢٣٤٥٦٧٨٩'; // i18n-ok
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'; // i18n-ok

export function normalizeArabic(text) {
    if (text == null || text === '') return '';
    let s = String(text).normalize('NFKC');
    s = s.replace(/[ؐ-ًؚ-ٰٟۖ-ۭ]/g, '');
    s = s.replace(/ـ/g, '');
    s = s.replace(/[أإآٱةى]/g, (c) => LETTERS[c]); // i18n-ok
    s = s.replace(/[٠-٩]/g, (c) => String(DIGITS.indexOf(c))).replace(/[۰-۹]/g, (c) => String(FA_DIGITS.indexOf(c))); // i18n-ok
    return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** يحوّل نص البحث إلى استعلام FTS5: كل كلمة مطلوبة، والأخيرة بادئة. */
export function ftsQuery(text) {
    const words = normalizeArabic(text).replace(/["'()*:^+\-]/g, ' ').split(' ').filter(Boolean).slice(0, 8);
    if (!words.length) return '';
    return words.map((w, i) => `"${w}"${i === words.length - 1 ? '*' : ''}`).join(' AND ');
}

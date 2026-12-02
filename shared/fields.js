// مرئي — الحقول المخصصة لكل مجموعة. التعريف في collections.field_schema، والقيم في items.custom (JSON).
//   [{ key, label_ar, label_en, type, options[], required, filterable, help_ar }]

export const FIELD_TYPES = ['text', 'textarea', 'number', 'year', 'date', 'select', 'bool'];
export const KEY_RX = /^[a-z][a-z0-9_]{0,47}$/;

/** ينظّف تعريف الحقول، ويرمي { field, code } عند الخطأ. */
export function cleanSchema(input) {
    const list = Array.isArray(input) ? input : JSON.parse(input || '[]');
    const seen = new Set();
    const out = [];
    for (const [i, raw] of list.entries()) {
        const bad = (code) => { throw Object.assign(new Error(code), { field: `field_schema.${i}`, code, status: 422 }); };
        const key = String(raw?.key || '').trim();
        if (!KEY_RX.test(key)) bad('pattern');
        if (seen.has(key)) bad('taken');
        seen.add(key);
        const type = FIELD_TYPES.includes(raw.type) ? raw.type : 'text';
        const label_ar = String(raw.label_ar || '').trim().slice(0, 120);
        if (!label_ar) bad('required');
        const options = type === 'select' ? [...new Set((Array.isArray(raw.options) ? raw.options : String(raw.options || '').split(/[,،\n]/)).map((s) => String(s).trim()).filter(Boolean))].slice(0, 200) : [];
        if (type === 'select' && !options.length) bad('required');
        out.push({ key, label_ar, label_en: String(raw.label_en || '').trim().slice(0, 120), type, options, required: !!raw.required, filterable: !!raw.filterable, help_ar: String(raw.help_ar || '').slice(0, 300) });
    }
    return out;
}

/** يتحقق من القيم ويحوّلها، ويحذف المفاتيح غير المعرّفة. يرمي { errors: [...] }. */
export function cleanValues(schema, values) {
    const v = values && typeof values === 'object' ? values : {};
    const out = {};
    const errors = [];
    for (const f of schema || []) {
        const raw = v[f.key];
        const empty = raw == null || raw === '';
        if (empty) {
            if (f.required && f.type !== 'bool') errors.push({ field: `custom.${f.key}`, code: 'required' });
            continue;
        }
        const err = (code) => errors.push({ field: `custom.${f.key}`, code });
        switch (f.type) {
            case 'number': { const n = Number(raw); if (!Number.isFinite(n)) err('number'); else out[f.key] = n; break; }
            case 'year': { const n = Number(raw); if (!Number.isInteger(n) || n < 1800 || n > 2200) err('number'); else out[f.key] = n; break; }
            case 'date': { const d = new Date(raw); if (Number.isNaN(d.getTime())) err('date'); else out[f.key] = d.toISOString().slice(0, 10); break; }
            case 'select': if (!f.options.includes(String(raw))) err('option'); else out[f.key] = String(raw); break;
            case 'bool': out[f.key] = raw === true || raw === 1 || raw === '1' || raw === 'true'; break;
            case 'textarea': { const s = String(raw); if (s.length > 10000) err('too_long'); else out[f.key] = s; break; }
            default: { const s = String(raw).trim(); if (s.length > 500) err('too_long'); else out[f.key] = s; }
        }
    }
    if (errors.length) throw Object.assign(new Error('invalid'), { code: 'invalid', status: 422, errors });
    return out;
}

/** نص القيم القابلة للبحث. */
export const searchableText = (schema, values) => (schema || [])
    .filter((f) => f.type !== 'bool' && values?.[f.key] != null)
    .map((f) => String(values[f.key]))
    .join(' ');

// مرئي — تعريف الموارد: منه يولّد الخادم الـ REST API ووثيقة OpenAPI، وتولّد الواجهة الجداول والنماذج.
// كل حقل: key, type, req (إلزامي), list (عمود في الجدول), search (يدخل في البحث), filter (فلتر), ro (للقراءة فقط),
// form:false (لا يظهر في النموذج العام), opts (خيارات select), ref (مورد مرتبط).
// النصوص الظاهرة من ملفات الترجمة: f.<key> و opt.<key>.<value>.

export const ACCESS_LEVELS = ['public', 'members', 'course', 'people', 'link'];
export const WORKFLOW = ['draft', 'in_review', 'approved', 'published'];
export const RIGHTS = ['unknown', 'university_owned', 'licensed', 'third_party', 'public_domain', 'restricted'];
export const ASSET_STATES = ['uploaded', 'probing', 'transcoding', 'packaging', 'enriching', 'ready', 'failed'];

/** انتقالات سير العمل المسموحة، وما يتطلب صلاحية الاعتماد. */
export const WORKFLOW_NEXT = {
    draft: ['in_review'],
    in_review: ['draft', 'approved'],
    approved: ['in_review', 'published'],
    published: ['draft'],
};
export const NEEDS_APPROVE = ['approved', 'published'];

const T = (key, extra = {}) => ({ key, type: 'text', ...extra });

export const RESOURCES = {
    collections: {
        table: 'collections', module: 'collections', sort: 'sort', label: 'name_ar',
        fields: [
            T('name_ar', { req: 1, list: 1, search: 1 }), T('name_en', { list: 1, search: 1 }),
            T('slug', { req: 1, list: 1, pattern: '^[a-z0-9][a-z0-9-]{1,60}$' }),
            { key: 'description_ar', type: 'textarea' }, { key: 'description_en', type: 'textarea' },
            { key: 'default_access', type: 'select', opts: ACCESS_LEVELS, list: 1 },
            { key: 'listed', type: 'bool', list: 1 }, { key: 'sort', type: 'int', min: 0, max: 9999 },
            { key: 'field_schema', type: 'json', form: false },
        ],
    },
    items: {
        table: 'items', module: 'items', sort: 'updated_at', dir: 'desc', label: 'title_ar', scope: 'collection',
        fields: [
            { key: 'collection_id', type: 'ref', ref: 'collections', req: 1, list: 1, filter: 1 },
            T('catalog_number', { list: 1, search: 1 }),
            T('title_ar', { req: 1, list: 1, search: 1 }), T('title_en', { search: 1 }),
            { key: 'description_ar', type: 'textarea' }, { key: 'description_en', type: 'textarea' },
            { key: 'rights', type: 'select', opts: RIGHTS, filter: 1 },
            { key: 'access_level', type: 'select', opts: ACCESS_LEVELS, list: 1, filter: 1 },
            T('course_code'),
            { key: 'workflow', type: 'select', opts: WORKFLOW, ro: 1, list: 1, filter: 1 },
            { key: 'published_at', type: 'datetime' }, { key: 'expires_at', type: 'datetime' },
            T('uid', { ro: 1, form: false }),
            { key: 'custom', type: 'json', form: false },
        ],
    },
};

/** يحوّل قيمة الحقل لقيمة صالحة للتخزين، أو يرمي { field, code }. */
export function coerce(field, raw) {
    const v = raw === undefined ? undefined : raw;
    const bad = (code) => { throw Object.assign(new Error(code), { field: field.key, code, status: 422 }); };
    if (v === undefined) return undefined;
    if (v === null || v === '') {
        if (field.req) bad('required');
        if (field.type === 'bool') return 0;
        return null;
    }
    switch (field.type) {
        case 'text': case 'secret': { const s = String(v).trim(); if (s.length > 500) bad('too_long'); if (field.req && !s) bad('required'); if (field.pattern && !new RegExp(field.pattern).test(s)) bad('pattern'); return s; }
        case 'textarea': { const s = String(v); if (s.length > 10000) bad('too_long'); return s; }
        case 'int': case 'number': case 'ref': {
            const n = Number(v);
            if (!Number.isFinite(n)) bad('number');
            if (field.type !== 'number' && !Number.isInteger(n)) bad('number');
            if (field.min != null && n < field.min) bad('min');
            if (field.max != null && n > field.max) bad('max');
            return n;
        }
        case 'bool': return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
        case 'select': if (!field.opts.includes(String(v))) bad('option'); return String(v);
        case 'datetime': case 'date': { const d = new Date(v); if (Number.isNaN(d.getTime())) bad('date'); return field.type === 'date' ? d.toISOString().slice(0, 10) : d.toISOString(); }
        case 'email': { const s = String(v).trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) bad('email'); return s; }
        case 'color': if (!/^#[0-9a-fA-F]{6}$/.test(String(v))) bad('color'); return String(v);
        case 'tags': return (Array.isArray(v) ? v : String(v).split(/[,،]/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 30).join(',');
        case 'refs': return JSON.stringify((Array.isArray(v) ? v : JSON.parse(v || '[]')).map(Number).filter(Number.isInteger));
        case 'json': return typeof v === 'string' ? (JSON.parse(v), v) : JSON.stringify(v);
        case 'image': {
            const s = String(v);
            const okType = field.svg ? /^data:image\/(png|jpeg|webp|svg\+xml);base64,/ : /^data:image\/(png|jpeg|webp);base64,/;
            if (!okType.test(s)) bad('image');
            if (s.length * 0.75 > (field.maxKb || 400) * 1024) bad('too_big');
            return s;
        }
        default: return v;
    }
}


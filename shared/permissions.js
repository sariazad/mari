// مرئي — الوحدات والإجراءات والأدوار الافتراضية. يستخدمه الخادم والواجهة معاً.

/** ترتيب القائمة الجانبية. */
export const MODULES = [
    { key: 'dashboard', icon: 'grid', path: '/app' },
    { key: 'items', icon: 'film', path: '/app/items' },
    { key: 'collections', icon: 'layers', path: '/app/collections' },
    { key: 'pipeline', icon: 'cpu', path: '/app/pipeline' },
    { key: 'users', icon: 'shield', path: '/app/users' },
    { key: 'audit', icon: 'list', path: '/app/audit' },
    { key: 'integrations', icon: 'link', path: '/app/integrations' },
];
export const MODULE_KEYS = MODULES.map((m) => m.key).concat(['settings']);
// approve = الاعتماد والنشر للعامة
export const ACTIONS = ['view', 'create', 'update', 'delete', 'export', 'approve'];
// النطاق: كل المجموعات، أو مجموعة واحدة (مثلاً أرشيفي مسؤول عن المكتبة الفلمية فقط)
export const SCOPES = ['all', 'collection'];

const all = ACTIONS;
export const DEFAULT_ROLES = [
    { key: 'super_admin', permissions: { '*': ['*'] } },
    {
        key: 'editor', permissions: {
            dashboard: ['view'], items: all, collections: ['view', 'update'], pipeline: ['view', 'update'], audit: ['view'],
        },
    },
    {
        key: 'archivist', permissions: {
            dashboard: ['view'], items: ['view', 'create', 'update', 'export'], collections: ['view'], pipeline: ['view', 'update'],
        },
    },
    // منسوب: يشاهد المواد المتاحة للمنسوبين في البوابة، دون لوحة التحكم.
    { key: 'member', permissions: {} },
];

/**
 * هل تمنح الصلاحيات الإجراء؟ grants = [{ permissions, scope_type, scope_id }]
 * ctx = { collectionId } للكيان المستهدف. بلا ctx يكفي أن تمنحه أي إسنادة.
 */
export function can(grants, module, action, ctx = null) {
    for (const g of grants || []) {
        const p = g.permissions || {};
        const acts = p['*'] || p[module];
        if (!acts || !(acts.includes('*') || acts.includes(action))) continue;
        if (!ctx || g.scope_type === 'all') return true;
        if (g.scope_type === 'collection' && ctx.collectionId != null && Number(ctx.collectionId) === Number(g.scope_id)) return true;
    }
    return false;
}

/** نطاق القراءة لوحدة: { all: true } أو { collections: [...] }. */
export function scopeOf(grants, module, action = 'view') {
    const out = { all: false, collections: [] };
    for (const g of grants || []) {
        const p = g.permissions || {};
        const acts = p['*'] || p[module];
        if (!acts || !(acts.includes('*') || acts.includes(action))) continue;
        if (g.scope_type === 'all') return { all: true, collections: [] };
        if (g.scope_type === 'collection') out.collections.push(Number(g.scope_id));
    }
    return out;
}

/** خريطة مسطحة للواجهة: { module: [actions] }. */
export function flatten(grants) {
    const out = {};
    for (const g of grants || []) {
        for (const [m, acts] of Object.entries(g.permissions || {})) {
            const mods = m === '*' ? MODULE_KEYS : [m];
            for (const mod of mods) {
                const list = acts.includes('*') ? ACTIONS : acts;
                out[mod] = [...new Set([...(out[mod] || []), ...list])];
            }
        }
    }
    return out;
}

/** هل يملك صلاحية دخول لوحة التحكم؟ */
export const isStaff = (grants) => Object.keys(flatten(grants)).length > 0;

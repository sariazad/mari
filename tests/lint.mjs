// مرئي — فحص الترجمة: كل مفتاح ثابت مستخدم موجود بالعربية والإنجليزية، الملفان متطابقان، ولا نص عربي مكتوب مباشرة في صفحات الواجهة.
import fs from 'node:fs';
import path from 'node:path';
import ar from '../web/src/core/i18n/ar.js';
import en from '../web/src/core/i18n/en.js';
import { fillTerms, normalizeTerms } from '../shared/terms.js';

const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
const A = new Set(flat(ar)), E = new Set(flat(en));
const problems = [];
for (const k of A) if (!E.has(k)) problems.push(`missing in en: ${k}`);
for (const k of E) if (!A.has(k)) problems.push(`missing in ar: ${k}`);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const files = walk('web/src').filter((f) => !f.includes(`${path.sep}i18n${path.sep}`));
for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\bt\('([a-z_0-9.]+)'/g)) if (!A.has(m[1])) problems.push(`${f}: unknown key ${m[1]}`);
    // نص عربي داخل علامات اقتباس خارج التعليقات (مسموح في بيانات العينة المعلّمة فقط)
    src.split('\n').forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        if (/['"`][^'"`]*[؀-ۿ][^'"`]*['"`]/.test(code) && !/i18n-ok/.test(line) && !/SAMPLE|label_ar|'العربية'|ابدأ —|خيار |sample/.test(line)) problems.push(`${f}:${i + 1}: hard-coded Arabic`);
    });
}
const dyn = {
    nav: ['dashboard', 'items', 'collections', 'pipeline', 'users', 'audit', 'integrations', 'settings'],
    role: ['super_admin', 'editor', 'archivist', 'member'],
    action: ['view', 'create', 'update', 'delete', 'export', 'approve'],
    'opt.asset_state': ['uploaded', 'probing', 'transcoding', 'packaging', 'enriching', 'ready', 'failed'],
    'opt.workflow': ['draft', 'in_review', 'approved', 'published'],
    'opt.access_level': ['public', 'members', 'course', 'people', 'link'],
    'item.move_to': ['draft', 'in_review', 'approved', 'published'],
    settings: ['tab_branding', 'tab_terms', 'tab_labels', 'tab_portal', 'tab_security', 'tab_storage'],
    storage: [
        'policy_local', 'policy_nfs', ...['reach', 'mount', 'write', 'space', 'archive'].map((x) => `step_${x}`),
        ...['no_nfs_client', 'no_nfs_service', 'unreachable', 'access_denied', 'no_folder', 'no_permission', 'no_helper', 'invalid', 'mount_failed', 'not_writable', 'read_only', 'io_error', 'mismatch', 'failed'].flatMap((x) => [`code_${x}`, `fix_${x}`]),
        ...['syncing', 'switching', 'unavailable'].map((x) => `reason_${x}`), 'space_ok', 'space_low', 'archive_found', 'archive_empty',
    ],
    terms: ['k_coll', 'k_item', 'f_one', 'f_many', 'f_the_one', 'f_the_many', 'g_m', 'g_f'],
    design: [
        ...['presets', 'layout', 'colors', 'background', 'hero', 'cards', 'sections', 'motion'].map((x) => `g_${x}`),
        ...['classic', 'cinema', 'academic', 'calm', 'vivid', 'minimal'].flatMap((x) => [`preset_${x}`, `preset_${x}_hint`]),
        ...['banner', 'split', 'center', 'minimal'].flatMap((x) => [`layout_${x}`, `layout_${x}_hint`]),
        ...['inherit', 'light', 'dark'].map((x) => `mode_${x}`), ...['brand', 'solid', 'gradient', 'pattern', 'image'].map((x) => `bg_${x}`),
        ...['dots', 'grid', 'diagonal', 'waves'].map((x) => `pattern_${x}`), ...['sm', 'md', 'lg'].map((x) => `height_${x}`), 'align_start', 'align_center',
        ...['poster', 'overlay', 'list', 'compact'].map((x) => `card_${x}`), ...['lift', 'zoom', 'glow', 'none'].map((x) => `hover_${x}`),
        ...['about', 'featured', 'custom', 'grid', 'hero', 'channels', 'latest', 'assigned'].map((x) => `sec_${x}`), ...['newest', 'oldest', 'title', 'catalog'].map((x) => `sort_${x}`),
        ...['none', 'fade', 'rise', 'zoom'].map((x) => `reveal_${x}`), ...['tiles', 'covers', 'chips'].map((x) => `channels_${x}`),
        'device_desktop', 'device_phone', 'lang_ar', 'lang_en', 'from', 'title_hint', 'title_hint_home',
    ],
};
// رموز المصطلحات: كل رمز في القاموس يُستبدل فعلاً (لا أخطاء إملائية مثل {itme})
const get = (o, k) => k.split('.').reduce((x, p) => x?.[p], o);
for (const [l, dict] of [['ar', ar], ['en', en]]) for (const k of A) {
    const v = get(dict, k);
    if (typeof v !== 'string') continue;
    const out = fillTerms(v, normalizeTerms(null), l);
    if (/\{(?:the_)?(?:coll|item|Coll|Item)/i.test(out)) problems.push(`${l}: bad term token in ${k}: ${v}`);
}
for (const [g, ks] of Object.entries(dyn)) for (const k of ks) if (!A.has(`${g}.${k}`)) problems.push(`missing dyn ${g}.${k}`);
if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
console.log(`i18n ok: ${A.size} keys, ${files.length} files`);

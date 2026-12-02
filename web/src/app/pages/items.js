// مرئي — السجلات: قائمة مفلترة بالمجموعة وسير العمل ومستوى الوصول وحالة الملفات، وإنشاء سجل جديد.
import { h, icon } from '../../core/dom.js';
import { t, fmtNum, fmtAgo, pick, opt } from '../../core/i18n.js';
import { api, post } from '../../core/api.js';
import { badge, dialog, toast, errText } from '../../core/ui.js';
import { dataTable } from '../components/table.js';
import { refOptions, fieldInput } from '../components/form.js';
import { customForm } from '../components/custom.js';
import { pageHead } from '../main.js';
import { WORKFLOW, ACCESS_LEVELS } from '../../../../shared/resources.js';

export default async function items({ root, can, navigate, query }) {
    const colls = await refOptions('collections', true).catch(() => []);
    const initial = Object.fromEntries(Object.entries(query).filter(([k]) => k.startsWith('f_')));
    const tbl = dataTable({
        resource: 'items', exportResource: can('items', 'export') ? 'items' : null, sort: 'updated_at', dir: 'desc', initialFilters: initial,
        searchPlaceholder: t('top.search'),
        filters: [
            { key: 'f_collection_id', label: t('f.collection_id'), options: colls.map((c) => ({ value: c.value, label: c.label })) },
            { key: 'f_workflow', label: t('f.workflow'), options: WORKFLOW.map((s) => ({ value: s, label: opt('workflow', s) })) },
            { key: 'f_access_level', label: t('f.access_level'), options: ACCESS_LEVELS.map((s) => ({ value: s, label: opt('access_level', s) })) },
        ],
        columns: [
            { key: 'title_ar', label: t('f.title'), sort: true, render: (r) => h('div', h('div.cell-main', pick(r, 'title')), h('div.cell-sub', [r.catalog_number, r.collection_id__label].filter(Boolean).join(' · '))) },
            { key: 'files', label: t('items.files'), render: (r) => (r.files ? h('div', h('div.small.num', t('items.files_n', { r: fmtNum(r.files_ready), n: fmtNum(r.files) })), r.files_failed ? h('div.small', { style: { color: 'var(--bad)' } }, t('items.failed_n', { n: fmtNum(r.files_failed) })) : null) : h('span.small.faint', t('items.no_files'))) },
            { key: 'access_level', label: t('f.access_level'), sort: true, render: (r) => badge('access_level', r.access_level) },
            { key: 'workflow', label: t('f.workflow'), sort: true, render: (r) => badge('workflow', r.workflow) },
            { key: 'updated_at', label: t('items.updated'), sort: true, render: (r) => h('span.small', fmtAgo(r.updated_at)) },
        ],
        rowClick: (r) => navigate(`/app/items/${r.id}`),
        actions: (r) => [r.workflow === 'published' ? h('a.btn.xs.ghost.icon', { href: `/v/${r.uid}`, target: '_blank', title: t('item.view_portal'), 'aria-label': t('item.view_portal') }, icon('eye')) : null],
        emptyTitle: t('items.empty'), emptyAction: can('items', 'create') ? h('button.btn.primary', { type: 'button', on: { click: () => create() } }, icon('plus'), t('items.new')) : null,
    });
    root.append(pageHead(t('nav.items'), t('items.subtitle'), [can('items', 'create') ? h('button.btn.primary', { type: 'button', on: { click: () => create() } }, icon('plus'), t('items.new')) : null]), tbl.el);

    async function create() {
        const fields = [
            fieldInput('items', { key: 'collection_id', type: 'ref', ref: 'collections', req: 1 }, Number(tbl.rows()[0]?.collection_id) || colls[0]?.value),
            fieldInput('items', { key: 'catalog_number', type: 'text' }, ''),
            fieldInput('items', { key: 'title_ar', type: 'text', req: 1, wide: 1 }, ''),
            fieldInput('items', { key: 'title_en', type: 'text', wide: 1 }, ''),
        ];
        fields[3].input.dir = 'ltr';
        // الحقول المخصصة الإلزامية للمجموعة المختارة فقط؛ البقية تُكمل في صفحة السجل
        const reqBox = h('div', { style: { marginTop: '14px' } });
        let custom = customForm([]);
        const drawCustom = () => {
            const row = colls.find((c) => c.value === fields[0].get())?.row;
            custom = customForm(JSON.parse(row?.field_schema || '[]'), {}, { only: (f) => f.required });
            reqBox.replaceChildren(custom.el);
        };
        fields[0].input.addEventListener('change', drawCustom);
        fields[0].input.addEventListener('options', drawCustom);
        const saved = await dialog({ title: t('items.new'), body: h('div', h('div.form-grid', fields.map((f) => f.el)), reqBox, h('div.hint', { style: { marginTop: '12px' } }, t('items.create_hint'))), footer: [
            { label: t('common.cancel'), value: null },
            { label: t('common.create'), kind: 'primary', icon: 'plus', onClick: async (close) => {
                const body = { ...Object.fromEntries(fields.map((f) => [f.key, f.get()])), custom: custom.values() };
                try { close(await post('items', body)); } catch (e) { for (const f of fields) f.setError(null); for (const er of e.errors || []) fields.find((f) => f.key === er.field)?.setError(er.code); custom.setErrors(e.errors); if (!e.errors?.length) toast(errText(e), 'bad'); }
            } }] });
        if (saved) navigate(`/app/items/${saved.id}`);
    }
    if (query.new && can('items', 'create')) { history.replaceState({}, '', '/app/items'); create(); }
}

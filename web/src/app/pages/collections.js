// مرئي — القنوات (المجموعات): الاسم والرابط ومستوى الوصول الافتراضي، منشئ الحقول المخصصة، ورابط مصمم صفحة كل قناة.
import { h, icon, clear } from '../../core/dom.js';
import { t, fmtNum, pick, opt } from '../../core/i18n.js';
import { api, post, put, del } from '../../core/api.js';
import { badge, dialog, toast, errText, confirm, mount, empty } from '../../core/ui.js';
import { resourceForm, invalidateRef } from '../components/form.js';
import { pageHead } from '../main.js';
import { peoplePicker } from '../components/people-picker.js';
import { FIELD_TYPES } from '../../../../shared/fields.js';

export default async function collections({ root, can }) {
    const body = h('div');
    root.append(pageHead(t('nav.collections'), t('coll.subtitle'), [can('collections', 'create') ? h('button.btn.primary', { type: 'button', on: { click: () => edit(null) } }, icon('plus'), t('coll.new')) : null]), body);
    const load = () => mount(body, () => api('collections', { query: { size: 200, sort: 'sort' } }), (r) => (r.rows.length ? h('div.grid.g3', r.rows.map((c) => {
        const schema = JSON.parse(c.field_schema || '[]');
        return h('div.card', h('div.card-b', { style: { display: 'grid', gap: '10px', height: '100%' } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'flex-start' } },
                h('div', h('h3', pick(c, 'name')), h('div.small.faint.mono', `/c/${c.slug}`)), c.listed ? h('span.badge.ok.plain', icon('eye')) : h('span.badge', icon('lock'))),
            h('div.small.muted', pick(c, 'description') || ''),
            h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, h('span.chip', t('coll.items_n', { n: fmtNum(c.items_count) })), h('span.chip', t('coll.fields_n', { n: fmtNum(schema.length) })), badge('access_level', c.default_access)),
            schema.length ? h('div.small.faint', schema.map((f) => pick(f, 'label')).join(t('common.sep'))) : null,
            h('div.actions', { style: { marginTop: 'auto' } },
                h('a.btn.sm', { href: `/app/items?f_collection_id=${c.id}` }, icon('film'), t('nav.items')),
                h('a.btn.sm', { href: `/app/collections/${c.id}/design` }, icon('palette'), t('coll.design')),
                h('button.btn.sm', { type: 'button', on: { click: () => peopleDialog(c) } }, icon('user'), t('coll.people')),
                h('a.btn.sm.icon.ghost', { href: `/c/${c.slug}`, target: '_blank', rel: 'noopener', 'aria-label': t('coll.open_page'), title: t('coll.open_page') }, icon('link')),
                can('collections', 'update') ? h('button.btn.sm', { type: 'button', on: { click: () => edit(c) } }, icon('edit'), t('common.edit')) : null,
                can('collections', 'delete') && !c.items_count ? h('button.btn.sm.icon.ghost', { type: 'button', 'aria-label': t('common.delete'), on: { click: async () => { if (await confirm(t('coll.delete_confirm'), { danger: true })) { try { await del(`collections/${c.id}`); invalidateRef('collections'); load(); } catch (e) { toast(errText(e), 'bad'); } } } } }, icon('trash')) : null)));
    })) : empty(t('coll.empty'))));
    load();

    async function edit(c) {
        const form = resourceForm('collections', c || { listed: 1, default_access: 'members', sort: 0 });
        const fields = JSON.parse(c?.field_schema || '[]').map((f) => ({ ...f, options: (f.options || []).join(t('common.sep')) }));
        const builder = h('div');
        const errBox = h('div', { role: 'alert' });
        const draw = () => clear(builder, fields.length ? h('div.tbl-wrap', h('table.tbl', h('thead', h('tr', h('th', t('f.key')), h('th', t('f.label_ar')), h('th', t('f.label_en')), h('th', t('f.type')), h('th', t('f.options')), h('th', t('f.required')), h('th', t('f.filterable')), h('th'))),
            h('tbody', fields.map((f, i) => h('tr',
                h('td', h('input.input.mono', { value: f.key, dir: 'ltr', style: { minWidth: '120px' }, placeholder: 'tape_format', on: { input: (e) => { f.key = e.target.value.trim(); } } })),
                h('td', h('input.input', { value: f.label_ar || '', style: { minWidth: '130px' }, on: { input: (e) => { f.label_ar = e.target.value; } } })),
                h('td', h('input.input', { value: f.label_en || '', dir: 'ltr', style: { minWidth: '120px' }, on: { input: (e) => { f.label_en = e.target.value; } } })),
                h('td', h('select.select', { on: { change: (e) => { f.type = e.target.value; draw(); } } }, FIELD_TYPES.map((x) => h('option', { value: x, selected: x === (f.type || 'text') }, opt('field_type', x))))),
                h('td', f.type === 'select' ? h('input.input', { value: f.options || '', placeholder: t('coll.options_hint'), style: { minWidth: '160px' }, on: { input: (e) => { f.options = e.target.value; } } }) : h('span.faint', '—')),
                h('td', h('input', { type: 'checkbox', checked: !!f.required, 'aria-label': t('f.required'), on: { change: (e) => { f.required = e.target.checked; } } })),
                h('td', h('input', { type: 'checkbox', checked: !!f.filterable, 'aria-label': t('f.filterable'), on: { change: (e) => { f.filterable = e.target.checked; } } })),
                h('td.actions-cell', { style: { whiteSpace: 'nowrap' } },
                    h('button.btn.xs.ghost.icon', { type: 'button', disabled: i === 0, 'aria-label': t('coll.move_up'), on: { click: () => { [fields[i - 1], fields[i]] = [fields[i], fields[i - 1]]; draw(); } } }, icon('chevron-up')),
                    h('button.btn.xs.ghost.icon', { type: 'button', disabled: i === fields.length - 1, 'aria-label': t('coll.move_down'), on: { click: () => { [fields[i + 1], fields[i]] = [fields[i], fields[i + 1]]; draw(); } } }, icon('chevron-down')),
                    h('button.btn.xs.ghost.icon', { type: 'button', 'aria-label': t('common.remove'), on: { click: () => { fields.splice(i, 1); draw(); } } }, icon('trash')))))))) : null,
        h('button.btn.sm', { type: 'button', style: { marginTop: '10px' }, on: { click: () => { fields.push({ key: '', label_ar: '', label_en: '', type: 'text', options: '', required: false, filterable: false }); draw(); } } }, icon('plus'), t('coll.add_field')));
        draw();
        const saved = await dialog({ title: c ? t('common.edit_x', { x: pick(c, 'name') }) : t('coll.new'), size: 'wide', body: h('div', form.el,
            h('h3', { style: { margin: '22px 0 4px' } }, t('coll.schema')), h('p.small.muted', { style: { marginTop: 0 } }, t('coll.schema_hint')), builder, errBox), footer: [
            { label: t('common.cancel'), value: null },
            { label: t('common.save'), kind: 'primary', icon: 'save', onClick: async (close) => {
                const field_schema = fields.map((f) => ({ ...f, options: f.type === 'select' ? String(f.options || '').split(/[,،\n]/).map((s) => s.trim()).filter(Boolean) : [] }));
                errBox.replaceChildren();
                try {
                    const body = { ...form.values(), field_schema };
                    const r = c ? await put(`collections/${c.id}`, body) : await post('collections', body);
                    invalidateRef('collections');
                    toast(t('common.saved'), 'ok');
                    close(r);
                } catch (e) {
                    form.setErrors(e.errors);
                    const se = (e.errors || []).find((x) => String(x.field).startsWith('field_schema'));
                    if (se) { const i = Number(String(se.field).split('.')[1]); errBox.replaceChildren(h('div.hint-box.bad', { style: { marginTop: '10px' } }, icon('alert'), `${t('coll.schema')} #${Number.isInteger(i) ? i + 1 : ''}: ${t(`errors.${se.code}`)}`)); }
                    else if (!e.errors?.length) toast(errText(e), 'bad');
                }
            } }] });
        if (saved) load();
    }
}

/** إسناد القناة لأشخاص: يرونها في الرئيسية (حتى لو مخفية) وكل فيديو يُنشر فيها، في قسم «مُسند لك». */
function peopleDialog(c) {
    dialog({
        title: `${t('coll.people')} — ${pick(c, 'name')}`,
        body: h('div', { style: { display: 'grid', gap: '12px' } },
            h('div.hint-box', icon('user'), h('div', t('coll.people_hint'))),
            peoplePicker({ endpoint: `collections/${c.id}/people`, canEdit: true })),
        footer: [{ label: t('common.close'), value: null }],
    });
}

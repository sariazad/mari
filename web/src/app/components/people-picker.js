// مرئي — اختيار أشخاص (لإسناد فيديو أو قناة): بحث في مستخدمي النظام، ومن دليل الجامعة (AD) إن كان مفعّلاً
// فيُنشأ حساب الشخص تلقائياً. يحفظ فور كل إضافة أو إزالة.
import { h, icon, clear, debounce } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { api, post, put } from '../../core/api.js';
import { toast, errText, mount } from '../../core/ui.js';

let methodsCache = null;
const authMethods = () => (methodsCache ||= api('/api/v1/auth/methods').catch(() => ({})));

/** @param {{ endpoint: string, canEdit: boolean, onChange?: (rows) => void }} o — endpoint مثل items/5/people */
export function peoplePicker({ endpoint, canEdit, onChange }) {
    const box = h('div');
    let selected = [];
    const save = async () => {
        try { await put(endpoint, { user_ids: selected.map((u) => u.id) }); draw(); onChange?.(selected); toast(t('common.saved'), 'ok'); }
        catch (e) { toast(errText(e), 'bad'); }
    };
    function draw() {
        const search = h('input.input', { type: 'search', placeholder: t('item.add_person'), disabled: !canEdit, 'aria-label': t('item.add_person') });
        const results = h('div.list');
        search.addEventListener('input', debounce(async () => {
            const q = search.value.trim();
            if (q.length < 2) return results.replaceChildren();
            const methods = await authMethods();
            const [r, dir] = await Promise.all([api('people-options', { query: { q } }), methods.ldap ? api('directory/search', { query: { q } }).catch(() => ({ rows: [] })) : { rows: [] }]);
            const row = (u, onPick, extra) => h('button.list-item', { type: 'button', style: { width: '100%', textAlign: 'start', background: 'none', border: 0, cursor: 'pointer' }, on: { click: onPick } }, icon('plus'), h('span', u.name), h('span.small.muted.mono', u.email), extra);
            const local = r.rows.filter((u) => !selected.some((s) => s.id === u.id));
            const fromDir = dir.rows.filter((d) => !local.some((u) => u.email === d.email) && !selected.some((s) => s.email === d.email));
            results.replaceChildren(...local.map((u) => row(u, () => { selected.push(u); save(); })),
                ...(fromDir.length ? [h('div.small.faint', { style: { padding: '6px 4px' } }, t('item.from_directory')), ...fromDir.map((d) => row(d, async () => {
                    try { const u = await post('directory/provision', { email: d.email }); selected.push(u); toast(t('item.directory_added'), 'ok'); save(); } catch (e) { toast(errText(e), 'bad'); }
                }, d.department ? h('span.small.faint', d.department) : null))] : []));
        }, 250));
        clear(box, h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' } }, selected.length
            ? selected.map((u) => h('span.chip', { title: u.email }, u.name, canEdit ? h('button.icon-btn', { type: 'button', style: { width: '20px', height: '20px' }, 'aria-label': `${t('common.remove')} ${u.name}`, on: { click: () => { selected = selected.filter((x) => x.id !== u.id); save(); } } }, icon('x')) : null))
            : h('span.small.faint', t('common.none'))),
        canEdit ? search : null, results);
    }
    mount(box, () => api(endpoint), (r) => { selected = r.rows; setTimeout(draw); return h('div'); });
    return box;
}

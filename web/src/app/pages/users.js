// مرئي — المستخدمون والأدوار: الحسابات وحالتها، إسناد الأدوار بنطاق (كل المجموعات أو مجموعة)، ومصفوفة الصلاحيات.
import { h, icon, clear } from '../../core/dom.js';
import { t, fmtAgo, opt, fmtNum, pick } from '../../core/i18n.js';
import { api, post, put, del } from '../../core/api.js';
import { badge, dialog, toast, errText, confirm, copy, mount, popover, avatar } from '../../core/ui.js';
import { dataTable } from '../components/table.js';
import { refOptions, fieldInput } from '../components/form.js';
import { pageHead } from '../main.js';

const TABS = ['users', 'roles'];

export default async function users({ root, params, can, me }) {
    const tab = TABS.includes(params[0]) ? params[0] : 'users';
    const body = h('div');
    root.append(pageHead(t('nav.users'), t('users.subtitle'), tab === 'users' && can('users', 'create') ? [h('button.btn.primary', { type: 'button', on: { click: () => editUser(null).then((r) => r && reload()) } }, icon('plus'), t('users.new'))] : null),
        h('nav.tabs', TABS.map((k) => h('a', { href: `/app/users/${k}`, class: k === tab ? 'active' : '' }, icon({ users: 'users', roles: 'shield' }[k]), t(`users.tab_${k}`)))), body);
    let reload = () => {};
    const rolesData = await api('roles');

    if (tab === 'users') {
        const tbl = dataTable({
            resource: 'users',
            filters: [{ key: 'f_status', label: t('f.status'), options: ['active', 'disabled'].map((s) => ({ value: s, label: opt('user_status', s) })) }, { key: 'f_source', label: t('f.source'), options: ['local', 'ldap', 'oidc'].map((s) => ({ value: s, label: opt('user_source', s) })) }],
            columns: [
                { key: 'name', label: t('f.name'), sort: true, render: (u) => h('div.cell-person', avatar(u.name), h('div', h('div.cell-main', u.name), h('div.cell-sub.mono', u.email))) },
                { key: 'roles', label: t('users.roles'), render: (u) => (u.roles.length ? h('div.actions', u.roles.map((r) => h('span.chip', `${pick(r, 'name')}${r.scope_type !== 'all' ? ` · ${t(`scope.${r.scope_type}`)} #${r.scope_id}` : ''}`))) : h('span.small.faint', t('role.member'))) },
                { key: 'source', label: t('f.source'), render: (u) => h('span.chip', opt('user_source', u.source)) },
                { key: 'status', label: t('f.status'), sort: true, render: (u) => h('div.actions', badge('user_status', u.locked ? 'locked' : u.status), u.mfa_enabled ? h('span.badge.primary.plain', icon('shield'), 'MFA') : null) },
                { key: 'last_login', label: t('users.last_login'), sort: true, render: (u) => h('span.small', u.last_login ? fmtAgo(typeof u.last_login === 'number' ? u.last_login : String(u.last_login).replace(' ', 'T') + (String(u.last_login).endsWith('Z') ? '' : 'Z')) : '—') },
            ],
            rowClick: can('users', 'update') ? (u) => editUser(u).then((r) => r && tbl.reload()) : null,
            actions: can('users', 'update') ? (u) => [h('button.btn.xs.ghost.icon', { type: 'button', 'aria-label': t('common.more'), on: { click: (e) => popover(e.currentTarget, [
                h('button', { type: 'button', on: { click: () => editUser(u).then((r) => r && tbl.reload()) } }, icon('edit'), t('common.edit')),
                u.locked ? h('button', { type: 'button', on: { click: () => act(`users/${u.id}/unlock`) } }, icon('unlock'), t('users.unlock')) : null,
                u.mfa_enabled ? h('button', { type: 'button', on: { click: () => act(`users/${u.id}/reset-mfa`, t('users.reset_mfa_confirm')) } }, icon('shield'), t('users.reset_mfa')) : null,
                h('button', { type: 'button', on: { click: () => act(`users/${u.id}/logout`, t('users.force_logout_confirm')) } }, icon('log-out'), t('users.force_logout')),
                can('users', 'delete') && u.id !== me.id ? h('button', { type: 'button', on: { click: async () => { if (await confirm(t('users.delete_confirm'), { danger: true })) { try { await del(`users/${u.id}`); tbl.reload(); } catch (er) { toast(errText(er), 'bad'); } } } } }, icon('trash'), t('common.delete')) : null,
            ]) } }, icon('more'))] : null,
        });
        async function act(path, q) { if (q && !(await confirm(q))) return; try { await post(path); toast(t('common.saved'), 'ok'); tbl.reload(); } catch (e) { toast(errText(e), 'bad'); } }
        reload = () => tbl.reload();
        body.append(tbl.el);
    } else {
        const draw = () => mount(body, () => api('roles'), (r) => h('div.card', h('div.card-b.flush', h('div.tbl-wrap', h('table.tbl', h('thead', h('tr', h('th', t('users.role')), h('th', t('users.users_count')), h('th', t('users.modules_count')), h('th'))),
            h('tbody', r.rows.map((role) => h('tr', h('td', h('b', pick(role, 'name') || t(`role.${role.key}`)), role.system ? h('span.chip', { style: { marginInlineStart: '8px' } }, t('users.system_role')) : null, h('div.cell-sub.mono', role.key)), h('td.num', fmtNum(role.users)),
                h('td', role.permissions['*'] ? t('users.all_perms') : fmtNum(Object.keys(role.permissions).length)),
                h('td.actions-cell', can('users', 'update') && role.key !== 'super_admin' ? h('button.btn.xs', { type: 'button', on: { click: () => editRole(role).then((x) => x && draw()) } }, icon('sliders'), t('users.edit_perms')) : null)))))))));
        reload = draw;
        draw();
    }

    async function editUser(u) {
        const values = u || { status: 'active', roles: [] };
        const fields = [
            fieldInput('users', { key: 'name', type: 'text', req: 1 }, values.name),
            fieldInput('users', { key: 'email', type: 'email', req: 1 }, values.email),
            fieldInput('users', { key: 'username', type: 'text' }, values.username),
            fieldInput('users', { key: 'status', type: 'select', opts: ['active', 'disabled'] }, values.status),
            fieldInput('users', { key: 'password', type: 'secret', placeholder: u ? t('common.unchanged') : t('users.auto_password'), hint: t('users.password_policy') }, ''),
        ];
        fields[3].input.querySelectorAll('option').forEach((o) => { if (o.value) o.textContent = opt('user_status', o.value); });
        const grants = (values.roles || []).map((r) => ({ role_id: r.role_id, scope_type: r.scope_type, scope_id: r.scope_id }));
        const rolesBox = h('div');
        const colls = await refOptions('collections');
        const drawRoles = () => clear(rolesBox, ...grants.map((g, i) => h('div', { style: { display: 'grid', gridTemplateColumns: '1.4fr 1fr 1.4fr auto', gap: '8px', marginBottom: '8px' } },
            h('select.select', { 'aria-label': t('users.role'), on: { change: (e) => { g.role_id = Number(e.target.value); } } }, rolesData.rows.map((r) => h('option', { value: r.id, selected: r.id === g.role_id }, pick(r, 'name') || t(`role.${r.key}`)))),
            h('select.select', { 'aria-label': t('users.scope'), on: { change: (e) => { g.scope_type = e.target.value; g.scope_id = null; drawRoles(); } } }, ['all', 'collection'].map((s) => h('option', { value: s, selected: s === g.scope_type }, t(`scope.${s}`)))),
            g.scope_type === 'all' ? h('div') : h('select.select', { 'aria-label': t('users.scope'), on: { change: (e) => { g.scope_id = Number(e.target.value); } } }, h('option', { value: '' }, '—'), colls.map((o) => h('option', { value: o.value, selected: o.value === g.scope_id }, o.label))),
            h('button.btn.icon.ghost', { type: 'button', 'aria-label': t('common.remove'), on: { click: () => { grants.splice(i, 1); drawRoles(); } } }, icon('trash')))),
        grants.length ? null : h('div.small.muted', { style: { marginBottom: '8px' } }, t('users.no_role_hint')),
        h('button.btn.sm', { type: 'button', on: { click: () => { grants.push({ role_id: rolesData.rows.find((r) => r.key === 'archivist')?.id || rolesData.rows[0].id, scope_type: 'all', scope_id: null }); drawRoles(); } } }, icon('plus'), t('users.add_role')));
        drawRoles();
        return dialog({ title: u ? t('users.edit') : t('users.new'), size: 'wide', body: h('div', h('div.form-grid', fields.map((f) => f.el)), h('div.label', { style: { margin: '18px 0 8px' } }, t('users.roles_scopes')), rolesBox), footer: [
            { label: t('common.cancel'), value: null },
            { label: t('common.save'), kind: 'primary', icon: 'save', onClick: async (close) => {
                const b = Object.fromEntries(fields.map((f) => [f.key, f.get()]).filter(([, v]) => v !== undefined));
                b.roles = grants.filter((g) => g.scope_type === 'all' || g.scope_id);
                try {
                    const r = u ? await put(`users/${u.id}`, b) : await post('users', b);
                    toast(t('common.saved'), 'ok');
                    if (r.temp_password) await dialog({ title: t('users.temp_password'), size: 'narrow', body: h('div', h('p.muted', t('users.temp_password_hint')), h('div.mono', { style: { fontSize: '20px', fontWeight: 700, margin: '12px 0' } }, r.temp_password), h('button.btn.sm', { type: 'button', on: { click: () => copy(r.temp_password) } }, icon('copy'), t('common.copy'))) });
                    close(r);
                } catch (e) { for (const f of fields) f.setError(null); for (const er of e.errors || []) fields.find((f) => f.key === er.field)?.setError(er.code); if (!e.errors?.length) toast(errText(e), 'bad'); }
            } }] });
    }

    async function editRole(role) {
        const perms = JSON.parse(JSON.stringify(role?.permissions || {}));
        const { modules, actions } = rolesData;
        const has = (m, a) => perms[m]?.includes(a) || perms[m]?.includes('*');
        const matrix = h('table.tbl.matrix', h('thead', h('tr', h('th', t('users.module')), actions.map((a) => h('th', t(`action.${a}`))), h('th', t('common.all')))),
            h('tbody', modules.map((m) => h('tr', h('td', t(`nav.${m}`)), actions.map((a) => h('td', h('input', { type: 'checkbox', 'aria-label': `${t(`nav.${m}`)} — ${t(`action.${a}`)}`, checked: has(m, a), on: { change: (e) => { perms[m] = (perms[m] || []).filter((x) => x !== a && x !== '*'); if (e.target.checked) perms[m].push(a); } } }))),
                h('td', h('input', { type: 'checkbox', 'aria-label': t('common.all'), checked: actions.every((a) => has(m, a)), on: { change: (e) => { perms[m] = e.target.checked ? [...actions] : []; e.target.closest('tr').querySelectorAll('td:not(:last-child) input').forEach((c) => { c.checked = e.target.checked; }); } } }))))));
        return dialog({ title: t('users.edit_role', { name: pick(role, 'name') || t(`role.${role.key}`) }), size: 'wide', body: h('div', h('div.hint-box', { style: { marginBottom: '14px' } }, icon('info'), t('users.scope_hint')), h('div.tbl-wrap', matrix)), footer: [
            { label: t('common.cancel'), value: null },
            { label: t('common.save'), kind: 'primary', icon: 'save', onClick: async (close) => { try { close(await put(`roles/${role.id}`, { permissions: perms })); toast(t('common.saved'), 'ok'); } catch (e) { toast(errText(e), 'bad'); } } }] });
    }
}

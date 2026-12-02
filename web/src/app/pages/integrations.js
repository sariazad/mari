// مرئي — التكاملات (بنفس تصميم «تنظيم»): الهوية الموحدة (SSO/OIDC)، Active Directory، التقويم، البريد والرسائل النصية،
// Webhooks، الذكاء الاصطناعي (اقتراح الوصف والتفريغ الصوتي)، ومفاتيح API. لكل تكامل: الحالة، اختبار الاتصال، والسجل.
import { h, icon } from '../../core/dom.js';
import { t, fmtDateTime, fmtAgo, pick, has } from '../../core/i18n.js';
import { api, post, put, del } from '../../core/api.js';
import { badge, dialog, toast, errText, confirm, copy, mount, empty } from '../../core/ui.js';
import { pageHead } from '../main.js';
import { zoomCard } from './zoom.js';

const KINDS = ['oidc', 'ldap', 'smtp', 'sms', 'webhook', 'ai', 'calendar'];
const ICON = { oidc: 'key', ldap: 'users', calendar: 'calendar', smtp: 'mail', sms: 'message', webhook: 'zap', ai: 'sparkles' };
const SPEC = {
    oidc: [['label', 'text', 'KSU SSO'], ['issuer', 'url', 'https://sso.ksu.edu.sa/realms/ksu'], ['client_id', 'text'], ['client_secret', 'secret'], ['scope', 'text', 'openid email profile'], ['default_role', 'role'], ['courses_claim', 'text', 'courses']],
    ldap: [['url', 'url', 'ldaps://dc.ksu.edu.sa:636'], ['bind_dn', 'text', 'CN=svc-mari,OU=Service,DC=ksu,DC=edu,DC=sa'], ['bind_password', 'secret'], ['base_dn', 'text', 'DC=ksu,DC=edu,DC=sa'], ['user_filter', 'text', '(sAMAccountName={u})'], ['domain', 'text', 'ksu.edu.sa'], ['default_role', 'role'], ['course_pattern', 'text', '^CN=COURSE-([A-Z]+\\d+)'], ['insecure_tls', 'bool']],
    smtp: [['host', 'text', 'smtp.ksu.edu.sa'], ['port', 'number', '587'], ['user', 'text'], ['password', 'secret'], ['from', 'text', 'مرئي <no-reply@ksu.edu.sa>'], ['insecure_tls', 'bool']], // i18n-ok: مثال
    sms: [['provider', 'select', ['log', 'http']], ['url', 'url', 'https://sms.example.sa/api/send'], ['method', 'select', ['POST', 'GET']], ['content_type', 'text', 'application/json'], ['auth_header', 'text', 'Authorization'], ['auth_prefix', 'text', 'Bearer '], ['api_key', 'secret'], ['sender', 'text', 'KSU'], ['body_template', 'textarea', '{"to":"{to}","message":"{message}","sender":"{sender}"}'], ['alert_numbers', 'text', '05XXXXXXXX, 05YYYYYYYY']],
    calendar: [],
    webhook: [['url', 'url', 'https://lms.ksu.edu.sa/hooks/mari'], ['events', 'events'], ['secret', 'readonly']],
    ai: [['provider', 'select', ['off', 'openai_compatible']], ['base_url', 'url', 'http://llm.internal:8000/v1'], ['api_key', 'secret'], ['model', 'text', 'qwen2.5-14b-instruct'], ['transcribe_model', 'text', 'whisper-large-v3'], ['transcribe_language', 'text', 'ar'], ['auto_transcribe', 'bool']],
};
const HINT = { oidc: 'oidc_hint', sms: 'sms_hint', calendar: 'calendar_hint', webhook: 'webhook_hint', ai: 'ai_hint', ldap: 'ldap_hint' };

export default async function integrations({ root, can }) {
    const body = h('div');
    const keysBox = h('div');
    const zoomBox = h('div');
    root.append(pageHead(t('nav.integrations'), t('int.subtitle')), zoomBox, body, keysBox);
    zoomCard({ can }).then((el) => zoomBox.replaceChildren(el)).catch(() => {});
    let meta = null, roles = [];
    const load = () => mount(body, async () => { const [r, ro] = await Promise.all([api('integrations'), api('roles').catch(() => ({ rows: [] }))]); roles = ro.rows; return r; }, (r) => {
        meta = r;
        const by = (k) => r.rows.filter((x) => x.kind === k);
        return h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: '16px' } }, KINDS.map((k) => {
            const items = by(k);
            return h('div.card', h('div.card-h', h('div.cell-person', h('div.kpi-ico', icon(ICON[k])), h('div', h('h2', t(`int.k_${k}`)), h('div.small.muted', t(`int.d_${k}`)))),
                can('integrations', 'create') && (k === 'webhook' || !items.length) ? h('button.btn.sm', { type: 'button', on: { click: () => edit(k, null) } }, icon('plus'), t('common.add')) : null),
            h('div', items.length ? items.map((it) => h('div', { style: { padding: '12px 18px', borderTop: '1px solid var(--border)' } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' } }, h('b', it.name), it.enabled ? badge('integration_status', it.status) : h('span.badge', t('int.disabled'))),
                h('div.small.muted', { style: { margin: '4px 0 8px' } }, it.last_sync ? t('int.last_sync', { t: fmtAgo(it.last_sync.replace(' ', 'T') + 'Z') }) : t('int.never'), it.last_error ? h('div', { style: { color: 'var(--bad)', wordBreak: 'break-word' } }, it.last_error) : null),
                k === 'calendar' && it.config.feed_token ? h('div.actions', { style: { marginBottom: '8px' } }, h('span.mono.small', { style: { overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '230px', whiteSpace: 'nowrap' } }, feedUrl(it)), h('button.btn.xs', { type: 'button', 'aria-label': t('common.copy'), on: { click: () => copy(feedUrl(it)) } }, icon('copy'))) : null,
                h('div.actions',
                    can('integrations', 'update') ? h('button.btn.xs', { type: 'button', on: { click: () => test(it) } }, icon('zap'), t('int.test')) : null,
                    h('button.btn.xs', { type: 'button', on: { click: () => logs(it) } }, icon('list'), t('int.logs')),
                    can('integrations', 'update') ? h('button.btn.xs', { type: 'button', on: { click: () => edit(k, it) } }, icon('edit'), t('common.edit')) : null,
                    can('integrations', 'delete') ? h('button.btn.xs.ghost.icon', { type: 'button', 'aria-label': t('common.delete'), on: { click: async () => { if (await confirm(t('common.delete_confirm'), { danger: true })) { await del(`integrations/${it.id}`); load(); } } } }, icon('trash')) : null)))
                : [h('div.small.muted', { style: { padding: '14px 18px', borderTop: '1px solid var(--border)' } }, has(`int.off_${k}`) ? t(`int.off_${k}`) : t('int.not_configured'))]));
        }));
    });
    const feedUrl = (it) => `${location.origin}/api/public/calendar/${it.config.feed_token}.ics`;

    async function test(it) {
        let to;
        if (['smtp', 'sms'].includes(it.kind)) {
            const inp = h('input.input', { dir: 'ltr', placeholder: it.kind === 'smtp' ? 'name@ksu.edu.sa' : '05XXXXXXXX' });
            const ok = await dialog({ title: t('int.test'), size: 'narrow', body: h('div.field', h('label', t('int.test_to')), inp, h('div.hint', t('int.test_to_hint'))), footer: [{ label: t('common.cancel'), value: false }, { label: t('int.test'), kind: 'primary', value: true }] });
            if (!ok) return;
            to = inp.value.trim() || undefined;
        }
        toast(t('int.testing'));
        try { const r = await post(`integrations/${it.id}/test`, { to }); toast(`${r.ok ? t('int.test_ok') : t('int.test_fail')}: ${r.message}`, r.ok ? 'ok' : 'bad', 7000); load(); } catch (e) { toast(errText(e), 'bad'); }
    }
    async function logs(it) {
        const b = h('div');
        dialog({ title: `${t('int.logs')} — ${it.name}`, size: 'wide', body: b });
        mount(b, () => api(`integrations/${it.id}/logs`), (r) => h('div', r.rows.length ? h('div.tbl-wrap', h('table.tbl', h('thead', h('tr', h('th', t('audit.when')), h('th', t('audit.action')), h('th', t('f.status')), h('th', t('int.message')))),
            h('tbody', r.rows.map((l) => h('tr', h('td.small.num', fmtDateTime(l.at.replace(' ', 'T') + 'Z')), h('td.mono.small', l.action), h('td', l.ok ? h('span.badge.ok', 'OK') : h('span.badge.bad', t('int.error'))), h('td.small', { style: { wordBreak: 'break-word' } }, l.message)))))) : empty(t('int.no_logs')),
        r.deliveries.length ? h('div', { style: { marginTop: '16px' } }, h('h3', { style: { marginBottom: '8px' } }, t('int.deliveries')), h('table.tbl', h('tbody', r.deliveries.map((d) => h('tr', h('td.mono.small', d.event), h('td', h(`span.badge.${d.status === 'delivered' ? 'ok' : d.status === 'failed' ? 'bad' : 'info'}`, t(`int.dl_${d.status}`))), h('td.small.num', `HTTP ${d.last_status ?? '—'} · ${d.attempts}×`), h('td.small', fmtDateTime(d.created_at.replace(' ', 'T') + 'Z'))))))) : null));
    }
    async function edit(kind, it) {
        const cfg = { ...(it?.config || {}) };
        const name = h('input.input', { value: it?.name || t(`int.k_${kind}`) });
        const enabled = h('input', { type: 'checkbox', checked: it ? !!it.enabled : true });
        const fields = SPEC[kind].map(([k, type, extra]) => {
            const label = t(`int.f_${k}`);
            let input;
            if (type === 'bool') { input = h('input', { type: 'checkbox', checked: !!cfg[k], on: { change: (e) => { cfg[k] = e.target.checked; } } }); return h('label.check', { style: { alignSelf: 'end' } }, input, label); }
            if (type === 'select') { if (cfg[k] == null) cfg[k] = extra[0]; input = h('select.select', { on: { change: (e) => { cfg[k] = e.target.value; } } }, extra.map((o) => h('option', { value: o, selected: cfg[k] === o }, has(`int.o_${o}`) ? t(`int.o_${o}`) : o))); }
            else if (type === 'role') { if (!cfg[k]) cfg[k] = 'member'; input = h('select.select', { on: { change: (e) => { cfg[k] = e.target.value; } } }, roles.filter((r) => r.key !== 'super_admin').map((r) => h('option', { value: r.key, selected: cfg[k] === r.key }, pick(r, 'name') || t(`role.${r.key}`)))); }
            else if (type === 'textarea') input = h('textarea.textarea.mono', { dir: 'ltr', rows: 3, placeholder: extra || '', on: { input: (e) => { cfg[k] = e.target.value; } } }, cfg[k] || '');
            else if (type === 'events') input = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px 16px' } }, meta.webhook_events.map((ev) => h('label.check.small', h('input', { type: 'checkbox', checked: (cfg.events || []).includes(ev), on: { change: (e) => { cfg.events = (cfg.events || []).filter((x) => x !== ev); if (e.target.checked) cfg.events.push(ev); } } }), h('span.mono', ev))));
            else if (type === 'readonly') input = h('div', { style: { display: 'flex', gap: '6px' } }, h('input.input.mono', { value: cfg[k] || t('int.auto_generated'), readOnly: true, dir: 'ltr' }), cfg[k] ? h('button.btn.icon', { type: 'button', 'aria-label': t('common.copy'), on: { click: () => copy(cfg[k]) } }, icon('copy')) : null);
            else input = h('input.input', { type: type === 'secret' ? 'password' : type === 'number' ? 'number' : 'text', value: cfg[k] ?? '', dir: 'ltr', placeholder: extra || '', autocomplete: 'off', on: { input: (e) => { cfg[k] = e.target.value; } } });
            return h(`div.field${['textarea', 'events'].includes(type) ? '.wide' : ''}`, h('label', label), input, has(`int.h_${k}`) ? h('div.hint', t(`int.h_${k}`)) : null);
        });
        return dialog({ title: t(`int.k_${kind}`), size: 'wide', body: h('div', { style: { display: 'grid', gap: '14px' } },
            HINT[kind] ? h('div.hint-box', icon('info'), h('div', t(`int.${HINT[kind]}`), kind === 'oidc' ? h('div.mono', { style: { marginTop: '4px' } }, `${location.origin}/auth/oidc/callback`) : null)) : null,
            h('div.form-grid', h('div.field', h('label', t('f.name')), name), h('label.check', { style: { alignSelf: 'end' } }, enabled, t('int.enabled')), fields)), footer: [
            { label: t('common.cancel'), value: null },
            { label: t('common.save'), kind: 'primary', icon: 'save', onClick: async (close) => {
                try { const b = { kind, name: name.value, enabled: enabled.checked, config: cfg }; if (it) await put(`integrations/${it.id}`, b); else await post('integrations', b); toast(t('common.saved'), 'ok'); close(true); load(); } catch (e) { toast(errText(e), 'bad'); }
            } }] });
    }

    /* مفاتيح API */
    const loadKeys = () => mount(keysBox, () => api('api-keys'), (r) => h('div.card', { style: { marginTop: '16px' } }, h('div.card-h', h('div', h('h2', t('int.api_keys')), h('div.small.muted', t('int.api_keys_hint'))), h('div.actions', h('a.btn.sm', { href: '/docs', target: '_blank' }, icon('file-text'), 'OpenAPI'), can('integrations', 'create') ? h('button.btn.sm.primary', { type: 'button', on: { click: newKey } }, icon('plus'), t('int.new_key')) : null)),
        r.rows.length ? h('div.tbl-wrap', h('table.tbl', h('thead', h('tr', h('th', t('f.name')), h('th', t('int.prefix')), h('th', t('users.role')), h('th', t('int.last_used')), h('th', t('f.status')), h('th'))),
            h('tbody', r.rows.map((k) => h('tr', h('td', k.name), h('td.mono.small', `${k.prefix}…`), h('td', k.role ? t(`role.${k.role}`) : '—'), h('td.small', k.last_used ? fmtAgo(k.last_used.replace(' ', 'T') + 'Z') : '—'), h('td', k.revoked ? h('span.badge.bad', t('int.revoked')) : h('span.badge.ok', t('int.active'))),
                h('td.actions-cell', !k.revoked && can('integrations', 'delete') ? h('button.btn.xs.danger', { type: 'button', on: { click: async () => { if (await confirm(t('int.revoke_confirm'), { danger: true })) { await del(`api-keys/${k.id}`); loadKeys(); } } } }, t('int.revoke')) : null)))))) : h('div.card-b', empty(t('int.no_keys')))));
    async function newKey() {
        const name = h('input.input', { placeholder: 'HARMAN ingest' });
        const role = h('select.select', roles.filter((r) => r.key !== 'super_admin').map((r) => h('option', { value: r.id, selected: r.key === 'archivist' }, pick(r, 'name') || t(`role.${r.key}`))));
        const ok = await dialog({ title: t('int.new_key'), size: 'narrow', body: h('div', { style: { display: 'grid', gap: '12px' } }, h('div.field', h('label', t('f.name')), name), h('div.field', h('label', t('users.role')), role), h('div.hint', t('int.key_role_hint'))), footer: [{ label: t('common.cancel'), value: false }, { label: t('common.create'), kind: 'primary', value: true }] });
        if (!ok) return;
        try {
            const r = await post('api-keys', { name: name.value, role_id: Number(role.value) });
            await dialog({ title: t('int.key_created'), body: h('div', h('div.hint-box.warn', icon('alert'), t('int.key_once')), h('div.mono', { style: { margin: '14px 0', wordBreak: 'break-all', fontSize: '14px' } }, r.key), h('button.btn.sm', { type: 'button', on: { click: () => copy(r.key) } }, icon('copy'), t('common.copy')),
                h('pre.mono.small', { style: { marginTop: '14px', padding: '10px', background: 'var(--surface-2)', borderRadius: '8px', whiteSpace: 'pre-wrap', direction: 'ltr' } }, `curl -H "X-API-Key: ${r.key}" ${location.origin}/api/v1/items`)) });
            loadKeys();
        } catch (e) { toast(errText(e), 'bad'); }
    }
    load();
    loadKeys();
}

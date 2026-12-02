// مرئي — تكامل تسجيلات Zoom في صفحة التكاملات: بطاقة الحالة، معالج إعداد بست خطوات مصوّرة،
// استعراض التسجيلات السحابية واستيرادها، وسجل الاستيراد اللحظي.
import './zoom.css';
import { h, icon, clear } from '../../core/dom.js';
import { t, fmtNum, fmtDateTime, fmtAgo, pick, opt } from '../../core/i18n.js';
import { api, post, put } from '../../core/api.js';
import { badge, dialog, toast, errText, copy, mount, empty } from '../../core/ui.js';
import { fmtBytes } from '../../core/media.js';
import { refOptions } from '../components/form.js';
import { ACCESS_LEVELS } from '../../../../shared/resources.js';

const STEPS = ['app', 'scopes', 'keys', 'events', 'rules', 'finish'];
const MARKETPLACE = 'https://marketplace.zoom.us/develop/create';

/* ───────── بطاقة الحالة ───────── */
export async function zoomCard({ can, onChange }) {
    const box = h('div');
    const draw = () => mount(box, () => Promise.all([api('zoom/status'), api('integrations')]), ([st, ints]) => {
        const row = ints.rows.find((x) => x.kind === 'zoom');
        const checks = [['oauth', st.oauth], ['webhook', st.webhook], ['rules', st.rules_ok]];
        const c = st.counts || {};
        const ready = st.oauth && st.webhook && st.rules_ok;
        return h('div.card', { style: { marginBottom: '16px' } },
            h('div.zm-hero',
                h('div.zm-logo', icon('video')),
                h('div', h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } }, h('h2', t('zoom.title')), row ? (row.enabled ? badge('integration_status', row.status) : h('span.badge', t('int.disabled'))) : h('span.badge', t('int.not_configured'))),
                    h('div.small.muted', t('zoom.subtitle')),
                    h('div.zm-checks', checks.map(([k, ok]) => h(`span.zm-check${ok ? '.ok' : ''}`, icon(ok ? 'check-circle' : 'clock'), t(`zoom.check_${k}`)))),
                    row?.last_error ? h('div.small', { style: { color: 'var(--bad)', marginTop: '6px' } }, row.last_error) : null),
                h('div.actions',
                    can('integrations', 'update') ? h(`button.btn${ready ? '' : '.primary'}`, { type: 'button', on: { click: () => wizard({ row, st }).then(() => { draw(); onChange?.(); }) } }, icon('sliders'), ready ? t('zoom.edit_setup') : t('zoom.start_setup')) : null,
                    ready && can('items', 'create') ? h('button.btn.primary', { type: 'button', on: { click: () => importDialog().then(draw) } }, icon('download'), t('zoom.import')) : null,
                    h('button.btn', { type: 'button', on: { click: () => importLog().then(draw) } }, icon('list'), t('zoom.log')))),
            Object.keys(c).length ? h('div.zm-stats', ['done', 'queued', 'downloading', 'failed'].map((k) => h('div.zm-stat', h('b', { style: k === 'failed' && c[k] ? { color: 'var(--bad)' } : null }, fmtNum(c[k] || 0)), h('span', t(`zoom.st_${k}`))))) : null);
    });
    await draw();
    return box;
}

/* ───────── معالج الإعداد ───────── */
async function wizard({ row, st }) {
    const cfg = { recording_types: st.recording_types.slice(0, 4), access_level: 'members', title_template: '{topic} — {date}', import_transcript: true, ...(row?.config || {}) };
    let id = row?.id || null;
    let step = id ? (cfg.collection_id ? 5 : st.webhook ? 4 : st.oauth ? 3 : 0) : 0;
    const colls = await refOptions('collections', true).catch(() => []);
    if (!cfg.collection_id && colls.length) cfg.collection_id = (colls.find((c) => /lecture|محاضر/i.test(`${c.row?.name_en} ${c.label}`)) || colls[0]).value;
    const stepsBar = h('div.zm-steps');
    const body = h('div');
    const nav = h('div.actions', { style: { justifyContent: 'space-between', width: '100%' } });
    let poll = null;
    const stopPoll = () => { clearInterval(poll); poll = null; };

    async function save(partial = {}) {
        Object.assign(cfg, partial);
        const payload = { kind: 'zoom', name: 'Zoom', enabled: true, config: cfg };
        const r = id ? await put(`integrations/${id}`, payload) : await post('integrations', payload);
        id = r.id;
        return r;
    }
    function draw() {
        stopPoll();
        clear(stepsBar, STEPS.map((k, i) => h(`button.zm-step${i < step ? '.done' : ''}${i === step ? '.on' : ''}`, { type: 'button', on: { click: () => { step = i; draw(); } } }, h('span.zm-dot', i < step ? icon('check') : String(i + 1)), h('small', t(`zoom.s_${k}`)))));
        clear(body, VIEWS[STEPS[step]]());
        clear(nav,
            h('button.btn', { type: 'button', disabled: step === 0, on: { click: () => { step--; draw(); } } }, icon(document.dir === 'rtl' ? 'arrow-right' : 'arrow-left'), t('common.prev')),
            h('span.small.muted', t('zoom.step_n', { n: step + 1, total: STEPS.length })),
            step < STEPS.length - 1 ? h('button.btn.primary', { type: 'button', on: { click: next } }, t('common.next'), icon(document.dir === 'rtl' ? 'arrow-left' : 'arrow-right'))
                : h('button.btn.primary', { type: 'button', on: { click: () => closeFn(true) } }, icon('check'), t('zoom.done')));
    }
    async function next() {
        try {
            const v = VALIDATE[STEPS[step]]?.();
            if (v === false) return;
            if (STEPS[step] === 'keys' || STEPS[step] === 'events' || STEPS[step] === 'rules') await save();
            step++;
            draw();
        } catch (e) { toast(errText(e), 'bad'); }
    }

    /* الحقول المشتركة */
    const input = (k, { secret, placeholder, dir = 'ltr', type = 'text' } = {}) => h('input.input', { type: secret ? 'password' : type, value: cfg[k] ?? '', placeholder: placeholder || '', dir, autocomplete: 'off', on: { input: (e) => { cfg[k] = type === 'number' ? Number(e.target.value) : e.target.value.trim(); } } });
    const field = (k, el, hint) => h('div.field', h('label', t(`zoom.f_${k}`)), el, hint ? h('div.hint', hint) : null);
    const copyRow = (text) => h('div.zm-copy', h('span', { title: text }, text), h('button.btn.xs', { type: 'button', on: { click: () => copy(text) } }, icon('copy'), t('common.copy')));
    const shot = (url, side, main, caption) => h('div', h('div.zm-shot', h('div.zm-bar', h('i'), h('i'), h('i'), h('div.zm-url', url)), h('div.zm-page', h('div.zm-side', side.map(([l, sel]) => h(sel ? 'div.sel' : 'div', l))), h('div.zm-main', main))), caption ? h('div.zm-caption', caption) : null);
    const howto = (title, items, extra) => h('div.zm-howto', h('h3', title), h('ol.zm-ol', items.map((x) => h('li', h('div', x)))), extra);
    const card = (ico, title, sub, hl) => h(`div.zm-card${hl ? '.zm-hl' : ''}`, hl ? { 'data-n': hl } : {}, h('div.ico', icon(ico)), h('b', title), h('small', sub));

    const VIEWS = {
        app: () => h('div.zm-body',
            howto(t('zoom.app_title'), [
                h('span', t('zoom.app_1'), ' ', h('a', { href: MARKETPLACE, target: '_blank', rel: 'noopener' }, 'marketplace.zoom.us'), '.'),
                t('zoom.app_2'), h('span', t('zoom.app_3'), ' ', h('code', 'Server-to-Server OAuth App'), '.'), h('span', t('zoom.app_4'), ' ', h('code', "Mari — KSU"), '.'),
            ], h('div.hint-box', icon('shield'), t('zoom.app_note'))),
            shot('marketplace.zoom.us/develop/create', [['Manage'], ['Develop', true], ['Build App'], ['Published']], [
                h('h4', 'Choose your app type'),
                h('div.zm-cards', card('grid', 'General App', 'OAuth'), card('key', 'Server-to-Server OAuth App', 'Internal', '1'), card('zap', 'Webhook Only', 'Events')),
                h('div.zm-btn.zm-hl', { 'data-n': '2' }, 'Create'),
            ], t('zoom.app_caption'))),

        scopes: () => {
            const list = [...st.scopes, ...(cfg.delete_after ? [st.delete_scope] : [])];
            return h('div.zm-body',
                howto(t('zoom.scopes_title'), [h('span', t('zoom.scopes_1'), ' ', h('code', 'Scopes'), ' ← ', h('code', '+ Add Scopes'), '.'), t('zoom.scopes_2'), t('zoom.scopes_3')],
                    h('div', { style: { display: 'grid', gap: '6px' } }, list.map(copyRow), h('button.btn.sm', { type: 'button', style: { justifySelf: 'start' }, on: { click: () => copy(list.join('\n')) } }, icon('copy'), t('zoom.copy_all')),
                        h('div.hint', t('zoom.scopes_delete_hint')))),
                shot('marketplace.zoom.us/develop/apps/…/scopes', [['App Credentials'], ['Information'], ['Feature'], ['Scopes', true], ['Activation']], [
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, h('h4', 'Scopes'), h('div.zm-btn.ghost.zm-hl', { 'data-n': '1' }, '+ Add Scopes')),
                    h('div', { style: { display: 'grid', gap: '5px' } }, h('div.small', { style: { color: '#6b7280' } }, 'Recording'), list.slice(0, 5).map((s, i) => h(`div.zm-scope${i === 0 ? '.zm-hl' : ''}`, i === 0 ? { 'data-n': '2' } : {}, h('span', s)))),
                    h('div.zm-btn.zm-hl', { 'data-n': '3' }, 'Done'),
                ], t('zoom.scopes_caption')));
        },

        keys: () => h('div.zm-body',
            h('div.zm-howto', h('h3', t('zoom.keys_title')), h('ol.zm-ol', [t('zoom.keys_1'), t('zoom.keys_2'), h('span', t('zoom.keys_3'), ' ', h('code', 'Activation'), ' ← ', h('code', 'Activate your app'), '.')].map((x) => h('li', h('div', x)))),
                field('account_id', input('account_id', { placeholder: 'aBcD1234EfGh' })), field('client_id', input('client_id', { placeholder: 'xYz9876…' })), field('client_secret', input('client_secret', { secret: true, placeholder: cfg.client_secret ? t('common.unchanged') : '' })),
                h('button.btn', { type: 'button', style: { justifySelf: 'start' }, on: { click: testNow } }, icon('zap'), t('zoom.verify_keys')), h('div', { id: 'zm-test' })),
            shot('marketplace.zoom.us/develop/apps/…/credentials', [['App Credentials', true], ['Information'], ['Feature'], ['Scopes'], ['Activation']], [
                h('h4', 'App Credentials'),
                ...[['Account ID', 'aBcD1234EfGh', '1'], ['Client ID', 'xYz9876AbCd', '2'], ['Client Secret', '••••••••••••', '3']].map(([l, v, n]) => h('div.zm-field', h('label', l), h('div.zm-input.zm-hl', { 'data-n': n }, h('span', v), h('em', 'Copy')))),
            ], t('zoom.keys_caption'))),

        events: () => {
            const url = st.webhook_url;
            const wait = h('div.zm-wait', h('div.spinner'), h('span', t('zoom.waiting_validation')));
            const view = h('div.zm-body',
                h('div.zm-howto', h('h3', t('zoom.events_title')), h('ol.zm-ol', [
                    h('span', t('zoom.events_1'), ' ', h('code', 'Feature'), ' ← ', h('code', 'Event Subscriptions'), '.'),
                    h('span', t('zoom.events_2'), ' ', h('code', 'Recording ← All Recordings have completed'), '.'),
                    t('zoom.events_3'), t('zoom.events_4'), h('span', t('zoom.events_5'), ' ', h('code', 'Validate'), ' ', t('zoom.events_5b')),
                ].map((x) => h('li', h('div', x)))),
                    field('webhook_url', copyRow(url), url.startsWith('http://localhost') ? t('zoom.public_url_hint') : null),
                    field('secret_token', input('secret_token', { secret: true, placeholder: cfg.secret_token ? t('common.unchanged') : 'Secret Token' })),
                    h('button.btn', { type: 'button', style: { justifySelf: 'start' }, on: { click: async () => { try { await save(); toast(t('common.saved'), 'ok'); watch(); } catch (e) { toast(errText(e), 'bad'); } } } }, icon('save'), t('zoom.save_secret')),
                    wait),
                shot('marketplace.zoom.us/develop/apps/…/feature', [['App Credentials'], ['Information'], ['Feature', true], ['Scopes'], ['Activation']], [
                    h('div.zm-row', h('b', 'Event Subscriptions'), h('span.zm-hl', { 'data-n': '1', style: { display: 'inline-flex', borderRadius: '999px' } }, h('span.zm-toggle'))),
                    h('div.zm-field', h('label', 'Secret Token'), h('div.zm-input.zm-hl', { 'data-n': '4' }, h('span', 'Wq3••••••••••Zt'), h('em', 'Copy'))),
                    h('div.zm-field', h('label', 'Event notification endpoint URL'), h('div', { style: { display: 'flex', gap: '6px' } }, h('div.zm-input.zm-hl', { 'data-n': '3', style: { flex: 1 } }, h('span', url.replace(/^https?:\/\//, ''))), h('div.zm-btn.zm-hl', { 'data-n': '5' }, 'Validate'))),
                    h('div.zm-row.zm-hl', { 'data-n': '2' }, h('span', '☑ Recording · All Recordings have completed'), h('small', { style: { color: '#9ca3af' } }, '1 event')),
                ], t('zoom.events_caption')));
            async function watch() {
                if (!id) return;
                const check = async () => {
                    try {
                        const r = await api(`integrations/${id}/logs`);
                        const v = r.rows.find((l) => l.action === 'validate' || (l.action === 'queue' && l.ok));
                        if (v) { stopPoll(); clear(wait, icon('check-circle'), h('span', t('zoom.validated', { t: fmtAgo(v.at.replace(' ', 'T') + 'Z') }))); wait.className = 'zm-wait ok'; }
                    } catch { /* تجاهل */ }
                };
                await check();
                if (!poll && wait.className !== 'zm-wait ok') poll = setInterval(check, 3000);
            }
            if (cfg.secret_token) setTimeout(watch);
            return view;
        },

        rules: () => {
            const preview = h('div');
            const drawPreview = () => {
                const topic = cfg.course_pattern ? 'PHYS101 — المحاضرة 5' : 'لقاء عمادة التعلم الإلكتروني'; // i18n-ok: مثال
                let course = null;
                try { const m = cfg.course_pattern ? topic.match(new RegExp(cfg.course_pattern, 'i')) : null; course = m ? (m[1] || m[0]).toUpperCase() : null; } catch { course = null; }
                const access = cfg.access_level === 'course' && !course ? 'members' : cfg.access_level;
                const title = String(cfg.title_template || '{topic}').replaceAll('{topic}', topic).replaceAll('{date}', '2026/12/02').replaceAll('{host}', 'lecturer@ksu.edu.sa');
                clear(preview, h('div.zm-flow',
                    h('div.zm-box', h('div.small.muted', t('zoom.preview_zoom')), h('b', topic), h('span.small', 'lecturer@ksu.edu.sa · 54 min'), h('span.small.muted', `MP4 × 2 · ${cfg.import_transcript ? 'VTT' : ''}`)),
                    h('div.arrow', icon(document.dir === 'rtl' ? 'arrow-left' : 'arrow-right')),
                    h('div.zm-box', h('div.small.muted', t('zoom.preview_mari')), h('b', title), h('span.small', colls.find((c) => c.value === Number(cfg.collection_id))?.label || '—'),
                        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, badge('access_level', access), course ? h('span.chip', course) : null, badge('workflow', cfg.auto_review ? 'in_review' : 'draft'), cfg.import_transcript ? h('span.chip', t('zoom.captions')) : null))));
            };
            const sel = (k, opts) => h('select.select', { on: { change: (e) => { cfg[k] = /_id$/.test(k) ? Number(e.target.value) : e.target.value; drawPreview(); } } }, opts.map(([v, l]) => h('option', { value: v, selected: String(cfg[k]) === String(v) }, l)));
            const tog = (k, label, hint) => h('label.check', { style: { alignItems: 'flex-start' } }, h('span.switch', h('input', { type: 'checkbox', checked: !!cfg[k], on: { change: (e) => { cfg[k] = e.target.checked; drawPreview(); } } }), h('span')), h('span', label, hint ? h('div.small.muted', hint) : null));
            const live = (k, attrs) => { const el = input(k, attrs); el.addEventListener('input', drawPreview); return el; };
            const types = h('div.zm-types');
            const drawTypes = () => clear(types, st.recording_types.map((ty) => {
                const on = cfg.recording_types.includes(ty);
                return h('label.zm-type', h('input', { type: 'checkbox', checked: on, on: { change: (e) => { cfg.recording_types = e.target.checked ? [...cfg.recording_types, ty] : cfg.recording_types.filter((x) => x !== ty); drawTypes(); } } }),
                    h('span.mono', ty), on ? h('span.badge.primary.plain', `#${cfg.recording_types.indexOf(ty) + 1}`) : null);
            }));
            drawTypes();
            drawPreview();
            return h('div.zm-body',
                h('div.zm-howto', h('h3', t('zoom.rules_title')), h('p.muted.small', { style: { margin: 0 } }, t('zoom.rules_intro')),
                    h('div.form-grid',
                        field('collection_id', sel('collection_id', colls.map((c) => [c.value, c.label]))),
                        field('access_level', sel('access_level', ACCESS_LEVELS.filter((a) => a !== 'people').map((a) => [a, opt('access_level', a)]))),
                        h('div.field.wide', h('label', t('zoom.f_title_template')), live('title_template', { dir: 'auto' }), h('div.hint', h('code', '{topic}'), ' ', h('code', '{date}'), ' ', h('code', '{host}'))),
                        field('course_pattern', live('course_pattern', { placeholder: '([A-Z]{2,4}\\s?\\d{3})' }), t('zoom.course_hint')),
                        field('min_minutes', input('min_minutes', { type: 'number', placeholder: '5' }), t('zoom.min_hint')),
                        field('host_filter', input('host_filter', { placeholder: '@ksu.edu.sa, dean@ksu.edu.sa' }), t('zoom.host_hint')),
                        field('topic_filter', input('topic_filter', { dir: 'auto' }), t('zoom.topic_hint'))),
                    h('div.field', h('label', t('zoom.f_recording_types')), h('div.hint', { style: { marginBottom: '6px' } }, t('zoom.types_hint')), types),
                    tog('import_transcript', t('zoom.f_import_transcript'), t('zoom.transcript_hint')),
                    tog('auto_review', t('zoom.f_auto_review'), t('zoom.review_hint')),
                    tog('delete_after', t('zoom.f_delete_after'), t('zoom.delete_hint'))),
                h('div', { style: { display: 'grid', gap: '10px', position: 'sticky', top: 0 } }, h('h3', t('zoom.preview_title')), preview, h('div.hint-box', icon('info'), t('zoom.preview_note'))));
        },

        finish: () => {
            const res = h('div');
            const rows = [['oauth', !!(cfg.account_id && cfg.client_id && cfg.client_secret)], ['webhook', !!cfg.secret_token], ['rules', !!cfg.collection_id]];
            return h('div.zm-body.single', h('div.zm-howto', h('h3', t('zoom.finish_title')),
                h('div.zm-summary', rows.map(([k, ok]) => h(`div.row.${ok ? 'ok' : 'no'}`, icon(ok ? 'check-circle' : 'alert'), h('div', h('b', t(`zoom.check_${k}`)), h('div.small.muted', ok ? t(`zoom.ok_${k}`) : t(`zoom.no_${k}`)))))),
                h('div.actions', h('button.btn', { type: 'button', on: { click: () => testNow(res) } }, icon('zap'), t('int.test')), h('button.btn.primary', { type: 'button', on: { click: () => { closeFn(true); setTimeout(importDialog, 50); } } }, icon('download'), t('zoom.import_now'))),
                res, h('div.hint-box', icon('info'), t('zoom.finish_note'))));
        },
    };
    const VALIDATE = {
        keys: () => { if (!cfg.account_id || !cfg.client_id || !cfg.client_secret) { toast(t('zoom.need_keys'), 'warn'); return false; } return true; },
        rules: () => { if (!cfg.collection_id) { toast(t('zoom.need_collection'), 'warn'); return false; } if (!cfg.recording_types.length) { toast(t('zoom.need_types'), 'warn'); return false; } return true; },
    };
    async function testNow(target) {
        const box = target instanceof Node ? target : body.querySelector('#zm-test');
        try {
            await save();
            clear(box, h('div.zm-wait', h('div.spinner'), h('span', t('int.testing'))));
            const r = await post(`integrations/${id}/test`);
            clear(box, h(`div.hint-box.${r.ok ? 'ok' : 'bad'}`, icon(r.ok ? 'check-circle' : 'alert'), h('div', h('b', r.ok ? t('int.test_ok') : t('int.test_fail')), h('div.small.mono', r.message), r.ok ? null : h('div.small', t('zoom.test_fail_hint')))));
        } catch (e) { clear(box, h('div.hint-box.bad', icon('alert'), errText(e))); }
    }

    let closeFn = () => {};
    draw();
    await dialog({ title: t('zoom.wizard_title'), size: 'wide', onClose: stopPoll, body: (close) => { closeFn = close; return h('div.zm-wizard', stepsBar, body, h('div', { style: { borderTop: '1px solid var(--border)', paddingTop: '14px' } }, nav)); } });
    stopPoll();
    return true;
}

/* ───────── الاستيراد اليدوي ───────── */
export async function importDialog() {
    const today = new Date().toISOString().slice(0, 10);
    const from = h('input.input', { type: 'date', dir: 'ltr', value: new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10), max: today });
    const to = h('input.input', { type: 'date', dir: 'ltr', value: today, max: today });
    const host = h('input.input', { dir: 'ltr', placeholder: 'lecturer@ksu.edu.sa' });
    const list = h('div');
    const picked = new Set();
    const go = h('button.btn.primary', { type: 'button', disabled: true }, icon('download'), t('zoom.import_selected', { n: 0 }));
    const sync = () => { go.disabled = !picked.size; go.lastChild.textContent = t('zoom.import_selected', { n: fmtNum(picked.size) }); };
    const load = () => mount(list, () => api('zoom/recordings', { query: { from: from.value, to: to.value, host: host.value.trim() } }), (r) => {
        picked.clear(); sync();
        if (!r.meetings.length) return empty(t('zoom.no_recordings'));
        return h('div.tbl-wrap', { style: { maxHeight: '420px', overflow: 'auto' } }, h('table.tbl', h('thead', h('tr', h('th', h('input', { type: 'checkbox', 'aria-label': t('common.select_all'), on: { change: (e) => { list.querySelectorAll('tbody input:not(:disabled)').forEach((c) => { c.checked = e.target.checked; c.dispatchEvent(new Event('change')); }); } } })), h('th', t('zoom.topic')), h('th', t('zoom.date')), h('th', t('zoom.parts')), h('th', t('f.status')))),
            h('tbody', r.meetings.map((m) => h('tr', h('td', h('input', { type: 'checkbox', disabled: !!m.status && m.status !== 'failed', 'aria-label': m.topic, on: { change: (e) => { if (e.target.checked) picked.add(m.uuid); else picked.delete(m.uuid); sync(); } } })),
                h('td', h('div.cell-main', m.topic || '—'), h('div.cell-sub.mono', m.host_email || '')),
                h('td.small.num', h('div', fmtDateTime(m.start_time)), h('div.cell-sub', `${fmtNum(m.duration || 0)} ${t('zoom.min')}`)),
                h('td.small', `${fmtNum(m.parts)} MP4${m.has_transcript ? ' + VTT' : ''}`, h('div.cell-sub', fmtBytes(m.total_size))),
                h('td', m.status ? h('span', badge('zoom_import', m.status), m.item_id ? h('a.small', { href: `/app/items/${m.item_id}`, style: { marginInlineStart: '6px' } }, t('common.open')) : null) : m.excluded ? h('span.small.faint', t(`zoom.ex_${m.excluded}`)) : h('span.small.muted', t('zoom.not_imported'))))))));
    });
    go.addEventListener('click', async () => {
        go.disabled = true;
        try {
            const r = await post('zoom/import', { uuids: [...picked] });
            const ok = r.rows.filter((x) => !x.error).length;
            const bad = r.rows.filter((x) => x.error);
            toast(t('zoom.imported', { n: fmtNum(ok) }), bad.length ? 'warn' : 'ok', 6000);
            if (bad.length) toast(bad.map((x) => x.message).join(' — '), 'bad', 8000);
            load();
        } catch (e) { toast(errText(e), 'bad'); sync(); }
    });
    await dialog({ title: t('zoom.import_title'), size: 'wide', body: h('div', { style: { display: 'grid', gap: '14px' } },
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 1.4fr auto', gap: '10px', alignItems: 'end' } },
            h('div.field', h('label', t('common.from')), from), h('div.field', h('label', t('common.to')), to), h('div.field', h('label', t('zoom.host_optional')), host),
            h('button.btn', { type: 'button', on: { click: load } }, icon('search'), t('zoom.show'))),
        h('div.small.muted', t('zoom.range_hint')), list, h('div.actions', { style: { justifyContent: 'flex-end' } }, go)), footer: [{ label: t('common.close'), value: null }] });
    return true;
}

/* ───────── سجل الاستيراد ───────── */
export async function importLog() {
    const box = h('div');
    let timer = null;
    const render = (r) => (r.rows.length ? h('div.tbl-wrap', { style: { maxHeight: '480px', overflow: 'auto' } }, h('table.tbl', h('thead', h('tr', h('th', t('zoom.topic')), h('th', t('zoom.date')), h('th', t('zoom.file')), h('th', t('f.status')), h('th'))),
        h('tbody', r.rows.map((x) => h('tr',
            h('td', h('div.cell-main', x.topic || '—'), h('div.cell-sub', [x.host_email, t(`zoom.src_${x.source}`)].filter(Boolean).join(' · '))),
            h('td.small.num', fmtDateTime(x.start_time)),
            h('td.small', h('span.mono', (x.recording_type || 'mp4').replace(/_/g, ' ')), h('div.cell-sub', fmtBytes(x.file_size))),
            h('td', badge('zoom_import', x.status), x.asset_state && x.status === 'done' ? h('span', { style: { marginInlineStart: '6px' } }, badge('asset_state', x.asset_state)) : null, x.error ? h('div.small', { style: { color: 'var(--bad)', maxWidth: '260px' } }, x.error) : null, x.attempts > 1 ? h('div.small.faint', `×${x.attempts}`) : null),
            h('td.actions-cell', x.item_id ? h('a.btn.xs', { href: `/app/items/${x.item_id}/files` }, t('common.open')) : null,
                x.status === 'failed' ? h('button.btn.xs.primary', { type: 'button', on: { click: async () => { try { await post(`zoom/imports/${x.id}/retry`); load(); } catch (e) { toast(errText(e), 'bad'); } } } }, icon('refresh'), t('common.retry')) : null)))))) : empty(t('zoom.no_imports')));
    const load = () => mount(box, () => api('zoom/imports', { query: { size: 100 } }), render);
    const quiet = () => api('zoom/imports', { query: { size: 100 } }).then((r) => clear(box, render(r))).catch(() => {});
    load();
    timer = setInterval(quiet, 4000);
    await dialog({ title: t('zoom.log'), size: 'wide', body: box, onClose: () => clearInterval(timer) });
    clearInterval(timer);
    return true;
}
void pick;

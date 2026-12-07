// مرئي — الإعدادات ← التخزين: بنفس بساطة صفحة Media Storage في HARMAN.
// سياسة التخزين، عنوان خادم NFS ومجلده، زر «اختبار» بخطوات واضحة، مزامنة الأرشيف عند التغيير،
// وحد التنبيه بالبريد عند انخفاض المساحة — مع حالة حية (التركيب، المساحة، تقدّم المزامنة).
import { h, icon, clear } from '../../core/dom.js';
import { t, fmtNum, fmtAgo } from '../../core/i18n.js';
import { api, post, put } from '../../core/api.js';
import { toast, errText, confirm, progress } from '../../core/ui.js';
import { fmtBytes } from '../../core/media.js';

const GB = 1024 ** 3;

export function storageTab({ root, canEdit, ws, info }) {
    const box = h('div.st-wrap');
    root.append(box);
    let st = null;
    let form = null;
    let testResult = null;
    let fieldErrors = {};

    const load = async () => { st = await api('storage'); if (!form) form = { ...st.settings }; draw(); };
    const off = ws?.on('storage', (s) => { const was = st?.paused; st = s; if (was && !s.paused) { form = { ...st.settings }; drawForm(); } drawStatus(); });

    /* ───── النموذج ───── */
    const formCard = h('div.card');
    const statusCard = h('div.card');
    const field = (key, label, control, req, hint) => h('div.st-row', h('label.st-label', { for: `st-${key}` }, label, req ? h('span.st-req', '*') : null),
        h('div.st-ctl', control, fieldErrors[key] ? h('div.field-err', t(`errors.${fieldErrors[key]}`)) : null, hint ? h('small.muted', hint) : null));
    function drawForm() {
        const nfs = form.policy === 'nfs';
        const dirty = JSON.stringify(form) !== JSON.stringify(st.settings);
        const changesTarget = form.policy !== st.settings.policy || (nfs && (form.server !== st.settings.server || form.folder !== st.settings.folder));
        const busy = st.paused && st.reason !== 'unavailable';
        clear(formCard, h('div.card-b.st-form',
            field('policy', t('storage.policy'), h('select.select', { id: 'st-policy', disabled: !canEdit || busy, on: { change: (e) => { form.policy = e.target.value; testResult = null; drawForm(); } } },
                ['local', 'nfs'].map((p) => h('option', { value: p, selected: form.policy === p }, t(`storage.policy_${p}`))))),
            nfs ? field('server', t('storage.server'), h('input.input.mono', { id: 'st-server', dir: 'ltr', value: form.server, placeholder: '10.190.32.69', disabled: !canEdit || busy, on: { input: (e) => { form.server = e.target.value.trim(); testResult = null; refreshButtons(); } } }), true) : null,
            nfs ? field('folder', t('storage.folder'), h('input.input.mono', { id: 'st-folder', dir: 'ltr', value: form.folder, placeholder: '/mari-media', disabled: !canEdit || busy, on: { input: (e) => { form.folder = e.target.value.trim(); testResult = null; refreshButtons(); } } }), true, t('storage.folder_hint')) : null,
            nfs ? h('div.st-row', h('span'), h('div.st-ctl', h('div', testBtn), testBox)) : null,
            changesTarget ? h('div.st-row', h('span'), h('div.st-ctl', h('label.check', h('input', { type: 'checkbox', checked: form.sync, disabled: !canEdit || busy, on: { change: (e) => { form.sync = e.target.checked; drawForm(); } } }), t('storage.sync')),
                h('small.muted', form.sync ? t('storage.sync_on') : t('storage.sync_off')))) : null,
            h('hr.st-sep'),
            field('warn_gb', t('storage.warn'), h('input.input', { id: 'st-warn_gb', type: 'number', min: 10, max: 500, value: form.warn_gb, dir: 'ltr', style: { maxWidth: '160px' }, disabled: !canEdit, on: { input: (e) => { form.warn_gb = Number(e.target.value); refreshButtons(); } } }), false, t('storage.warn_hint')),
            canEdit ? h('div.st-actions', saveBtn, dirty ? h('button.btn.ghost', { type: 'button', on: { click: () => { form = { ...st.settings }; testResult = null; fieldErrors = {}; drawForm(); } } }, t('common.cancel')) : null) : null));
        drawTest();
        refreshButtons();
    }
    const testBtn = h('button.btn.primary.sm', { type: 'button', on: { click: runTest } }, icon('activity'), t('storage.test'));
    const testBox = h('div.st-test');
    const saveBtn = h('button.btn.primary', { type: 'button', on: { click: save } }, icon('save'), t('common.save'));
    function refreshButtons() {
        const nfs = form.policy === 'nfs';
        testBtn.disabled = !canEdit || !form.server || !form.folder;
        const dirty = JSON.stringify(form) !== JSON.stringify(st.settings);
        saveBtn.disabled = !canEdit || !dirty || (nfs && (!form.server || !form.folder)) || (st.paused && st.reason !== 'unavailable');
    }

    /* ───── الاختبار: خطوات مرئية ───── */
    const STEPS = ['reach', 'mount', 'write', 'space', 'archive'];
    function drawTest(running = false) {
        if (!running && !testResult) return clear(testBox);
        const byKey = Object.fromEntries((testResult?.steps || []).map((s) => [s.key, s]));
        const failedAt = (testResult?.steps || []).findIndex((s) => !s.ok && s.key !== 'space');
        clear(testBox, h('ol.st-steps', STEPS.map((k, i) => {
            const s = byKey[k];
            const state = running ? (i === 0 ? 'run' : 'wait') : s ? (s.ok ? (s.warn ? 'warn' : 'ok') : k === 'space' ? 'warn' : 'bad') : failedAt >= 0 ? 'skip' : 'wait';
            return h('li', { class: `s-${state}` },
                h('span.st-dot', state === 'ok' ? icon('check') : state === 'bad' ? icon('x') : state === 'warn' ? icon('alert') : state === 'run' ? h('span.spinner.xs') : String(i + 1)),
                h('div', h('b', t(`storage.step_${k}`)), s ? h('div.small', stepText(k, s)) : state === 'skip' ? h('div.small.muted', t('storage.skipped')) : null,
                    s && !s.ok && s.code ? h('div.st-fix', icon('info'), h('span', t(`storage.fix_${s.code}`, { uid: st.uid ?? 1000, server: form.server, folder: form.folder, ip: byKey.reach?.local || t('storage.this_server') }))) : null,
                    s && !s.ok && s.detail ? h('details.st-detail', h('summary', t('storage.details')), h('pre.mono', s.detail)) : null));
        })), !running && testResult ? h('div', { class: `hint-box ${testResult.ok ? 'ok' : 'bad'}` }, icon(testResult.ok ? 'check' : 'alert'), t(testResult.ok ? 'storage.test_ok' : 'storage.test_bad')) : null);
    }
    function stepText(k, s) {
        if (!s.ok) return t(`storage.code_${s.code || 'failed'}`);
        if (k === 'reach') return t('storage.reach_ok', { ms: fmtNum(s.ms) });
        if (k === 'mount') return s.in_use ? t('storage.mount_in_use') : t('storage.mount_ok');
        if (k === 'write') return t('storage.write_ok', { ms: fmtNum(s.ms) });
        if (k === 'space') return s.free == null ? '—' : t(s.warn ? 'storage.space_low' : 'storage.space_ok', { free: fmtBytes(s.free), total: fmtBytes(s.total) });
        if (k === 'archive') return t(s.existing ? 'storage.archive_found' : 'storage.archive_empty');
        return '';
    }
    async function runTest() {
        testResult = null;
        testBtn.disabled = true;
        drawTest(true);
        try { testResult = await post('storage/test', { server: form.server, folder: form.folder, warn_gb: form.warn_gb }); fieldErrors = {}; }
        catch (e) { if (e.errors?.length) { fieldErrors = Object.fromEntries(e.errors.map((x) => [x.field, x.code])); drawForm(); } else toast(errText(e), 'bad'); }
        drawTest();
        refreshButtons();
    }

    async function save() {
        const changesTarget = form.policy !== st.settings.policy || (form.policy === 'nfs' && (form.server !== st.settings.server || form.folder !== st.settings.folder));
        if (changesTarget && !(await confirm(form.sync ? t('storage.confirm_sync') : t('storage.confirm_nosync'), { danger: !form.sync }))) return;
        saveBtn.disabled = true;
        try {
            const r = await put('storage', form);
            st = r.status;
            form = { ...st.settings, ...(r.switched ? form : {}) };
            fieldErrors = {};
            toast(r.switched ? t('storage.switch_started') : t('common.saved'), 'ok');
            // التحويل دون مزامنة يكتمل غالباً قبل وصول الرد، فنحدّث الحالة فوراً بدل انتظار الدورة التالية
            if (r.switched) setTimeout(refreshNow, 700);
        } catch (e) {
            if (e.body?.steps) testResult = { ok: false, steps: e.body.steps };
            if (e.errors?.length) fieldErrors = Object.fromEntries(e.errors.map((x) => [x.field, x.code]));
            toast(errText(e), 'bad', 6000);
        }
        drawForm();
        drawStatus();
    }

    /* ───── الحالة الحية ───── */
    function drawStatus() {
        if (!st) return;
        const s = st.settings;
        const sp = st.space || {};
        const used = sp.total ? Math.round(((sp.total - sp.free) / sp.total) * 100) : null;
        const nfs = s.policy === 'nfs';
        const ok = !st.paused || st.reason !== 'unavailable';
        const sy = st.sync;
        clear(statusCard, h('div.card-h', h('h2', t('storage.status'))), h('div.card-b', { style: { display: 'grid', gap: '14px' } },
            h('div.st-badge', { class: st.paused ? (st.reason === 'unavailable' ? 'bad' : 'warn') : 'ok' },
                h('span.dot', { class: st.paused ? (st.reason === 'unavailable' ? 'bad' : 'warn pulse') : 'ok pulse' }),
                h('b', st.paused ? t(`storage.reason_${st.reason}`) : nfs ? t('storage.state_nfs', { where: `\u2066${s.server}:${s.folder}\u2069` }) : t('storage.state_local'))),
            st.reason === 'unavailable' && st.last_error ? h('div.hint-box.bad', icon('alert'), h('div', h('div', t(`storage.code_${st.last_error.code}`)), h('div.small', t(`storage.fix_${st.last_error.code}`, { uid: st.uid ?? 1000, server: s.server, folder: s.folder })))) : null,
            sy ? h('div.st-sync', h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } }, h('b', sy.error ? t('storage.sync_failed') : sy.finished ? t('storage.sync_done') : t('storage.syncing')), h('span.small.muted', { dir: 'ltr' }, `${fmtNum(sy.done)} / ${fmtNum(sy.files)} · ${fmtBytes(sy.copied)} / ${fmtBytes(sy.bytes)}`)),
                progress(sy.bytes ? Math.round((sy.copied / sy.bytes) * 100) : sy.finished ? 100 : 0, { warnAt: 101, badAt: 101 })) : null,
            st.apply_error ? h('div.hint-box.bad', icon('alert'), h('div', h('b', t('storage.apply_failed')), h('div.small.mono', st.apply_error.message))) : null,
            sp.total ? h('div.st-space', h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } }, h('span', t('storage.free', { free: fmtBytes(sp.free), total: fmtBytes(sp.total) })), h('b', `${fmtNum(used)}%`)),
                progress(used, { warnAt: 85, badAt: 95 }), st.low ? h('div.small', { style: { color: 'var(--bad)' } }, t('storage.below', { n: fmtNum(s.warn_gb) })) : null) : null,
            h('dl.kv',
                h('dt', t('storage.policy')), h('dd', t(`storage.policy_${s.policy}`)),
                nfs ? [h('dt', t('storage.server')), h('dd.mono', s.server), h('dt', t('storage.folder_short')), h('dd.mono', s.folder), h('dt', t('storage.mounted')), h('dd', st.mounted ? t('common.yes') : t('common.no'))] : null,
                h('dt', t('settings.media_dir')), h('dd.mono', st.root),
                h('dt', t('settings.scratch_dir')), h('dd.mono', info.scratch_dir),
                h('dt', t('settings.encoder')), h('dd.mono', info.encoder),
                h('dt', t('settings.workers')), h('dd.num', fmtNum(info.transcode_workers)),
                sp.at ? [h('dt', t('storage.checked')), h('dd', fmtAgo(sp.at))] : null),
            h('div.hint-box', icon('hard-drive'), h('div', t('storage.howto')))));
    }

    function draw() {
        clear(box, h('div.st-grid', formCard, statusCard));
        drawForm();
        drawStatus();
    }
    // تحديث دوري خفيف أثناء المزامنة (احتياطاً لو انقطع الاتصال اللحظي)
    async function refreshNow() { try { const n = await api('storage'); const was = st.paused; st = n; drawStatus(); if (was && !st.paused) { form = { ...st.settings }; drawForm(); } } catch { /* */ } }
    const poll = setInterval(() => { if (st?.paused) refreshNow(); }, 4000);
    load().catch((e) => clear(box, h('div.hint-box.bad', icon('alert'), errText(e))));
    return () => { off?.(); clearInterval(poll); };
}

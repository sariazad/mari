// مرئي — الإعدادات: الهوية البصرية، المصطلحات (قناة/فيديو أو ما يختاره المشرف)، نصوص الواجهة (كل نص قابل للتعديل)،
// تصميم الصفحة الرئيسية للبوابة، الأمن، والتخزين. كل تغيير مرئي يُطبّق فوراً على كل الشاشات المفتوحة.
import { h, icon, clear, readFileAsDataUrl } from '../../core/dom.js';
import { t, pick, fmtNum, getLang, rawText, dicts } from '../../core/i18n.js';
import { api, put } from '../../core/api.js';
import { toast, errText, mount, confirm } from '../../core/ui.js';
import { applyBranding } from '../../core/theme.js';
import { pageHead } from '../main.js';
import { designer } from '../components/designer.js';
import './settings.css';
import { TERM_PRESETS, TERM_KEYS, normalizeTerms, fillTerms, arDefinite } from '../../../../shared/terms.js';

const TABS = ['branding', 'terms', 'labels', 'portal', 'security', 'storage'];

export default async function settings({ root, params, can }) {
    const tab = TABS.includes(params[0]) ? params[0] : 'branding';
    const canEdit = can('settings', 'update');
    const body = h('div');
    root.append(pageHead(t('top.settings'), t('settings.subtitle')), h('nav.tabs', TABS.map((k) => h('a', { href: `/app/settings/${k}`, class: k === tab ? 'active' : '' }, t(`settings.tab_${k}`)))), body);
    const save = async (section, value, after) => { try { const r = await put(`settings/${section}`, value); toast(t('common.saved'), 'ok'); after?.(r.value); return r.value; } catch (e) { toast(errText(e), 'bad'); throw e; } };

    if (tab === 'portal') {
        const [s, items] = await Promise.all([api('settings'), api('items', { query: { size: 200, f_workflow: 'published' } }).catch(() => ({ rows: [] }))]);
        return designer({
            root: body, scope: 'home', design: s.home_design, canEdit, items: items.rows, title: t('design.title_home'),
            previewSrc: '/', link: `${location.origin}/`,
            save: async (design) => { await put('settings/home_design', design); return design; },
        });
    }

    mount(body, () => api('settings'), (s) => {
        if (tab === 'branding') return brandingTab(s, canEdit, save);
        if (tab === 'terms') return termsTab(s, canEdit, save);
        if (tab === 'labels') return labelsTab(s, canEdit, save);
        if (tab === 'security') {
            const sec = { ...s.security };
            const roles = ['super_admin', 'editor', 'archivist'];
            return h('div.card', h('div.card-b', { style: { display: 'grid', gap: '14px' } }, h('h3', t('settings.mfa_roles')), h('div.small.muted', t('settings.mfa_roles_hint')),
                h('div', { style: { display: 'flex', gap: '16px', flexWrap: 'wrap' } }, roles.map((r) => h('label.check', h('input', { type: 'checkbox', checked: sec.mfa_required_roles.includes(r), disabled: !canEdit, on: { change: (e) => { sec.mfa_required_roles = sec.mfa_required_roles.filter((x) => x !== r); if (e.target.checked) sec.mfa_required_roles.push(r); } } }), t(`role.${r}`)))),
                h('div.hint-box', icon('shield'), h('div', t('settings.security_facts'))),
                canEdit ? h('button.btn.primary', { type: 'button', style: { justifySelf: 'start' }, on: { click: () => save('security', sec) } }, icon('save'), t('common.save')) : null));
        }
        const st = s.storage;
        return h('div.card', h('div.card-b', { style: { display: 'grid', gap: '14px', maxWidth: '760px' } },
            h('dl.kv', h('dt', t('settings.media_dir')), h('dd.mono', st.media_dir), h('dt', t('settings.scratch_dir')), h('dd.mono', st.scratch_dir), h('dt', t('settings.encoder')), h('dd.mono', st.encoder), h('dt', t('settings.workers')), h('dd.num', fmtNum(st.transcode_workers))),
            h('div.hint-box', icon('hard-drive'), h('div', t('settings.storage_hint')))));
    });
}

/* ───────── الهوية البصرية ───────── */
function brandingTab(s, canEdit, save) {
    const b = { ...s.branding };
    delete b.terms; delete b.labels;
    const preview = h('div');
    const drawPreview = () => clear(preview, h('div', { style: { borderRadius: `${b.radius}px`, overflow: 'hidden', border: '1px solid var(--border)', display: 'grid', gridTemplateColumns: '150px 1fr', minHeight: '230px', fontFamily: `'${b.font}', Tahoma` } },
        h('div', { style: { background: b.sidebar, color: '#fff', padding: '14px' } }, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('div', { style: { width: '30px', height: '30px', borderRadius: '8px', background: 'rgba(255,255,255,.12)', overflow: 'hidden', display: 'grid', placeItems: 'center' } }, b.logo ? h('img', { src: b.logo, alt: '', style: { width: '100%', height: '100%', objectFit: 'contain' } }) : icon('film')), h('b', pick(b, 'name'))),
            ...['dashboard', 'items', 'collections', 'pipeline'].map((k, i) => h('div', { style: { marginTop: '10px', padding: '6px 8px', borderRadius: '7px', background: i === 0 ? b.primary : 'transparent', fontSize: '12px', opacity: i === 0 ? 1 : 0.7 } }, t(`nav.${k}`)))),
        h('div', { style: { padding: '16px', background: 'var(--bg)' } },
            h('div', { style: { background: 'var(--surface)', borderRadius: `${b.radius}px`, overflow: 'hidden', border: '1px solid var(--border)', maxWidth: '240px' } },
                h('div', { style: { aspectRatio: '16/9', background: `linear-gradient(135deg, ${b.sidebar}, ${b.primary})`, display: 'grid', placeItems: 'center', color: '#fff' } }, icon('play')),
                h('div', { style: { padding: '10px' } }, h('div', { style: { fontWeight: 600 } }, t('settings.sample_card')), h('div.small', { style: { color: b.accent } }, 'FL-0001'))),
            h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } }, h('span', { style: { background: b.primary, color: '#fff', padding: '7px 14px', borderRadius: `${Math.max(4, b.radius - 2)}px`, fontSize: '13px' } }, t('items.new')), h('span', { style: { background: b.accent, color: '#fff', padding: '7px 14px', borderRadius: `${Math.max(4, b.radius - 2)}px`, fontSize: '13px' } }, t('nav.pipeline'))))));
    const inp = (k, attrs = {}) => h('div.field', h('label', t(`settings.${k}`)), h('input.input', { value: b[k] ?? '', disabled: !canEdit, ...attrs, on: { input: (e) => { b[k] = attrs.type === 'number' ? Number(e.target.value) : e.target.value; drawPreview(); } } }));
    const sel = (k, opts) => h('div.field', h('label', t(`settings.${k}`)), h('select.select', { disabled: !canEdit, on: { change: (e) => { b[k] = e.target.value; drawPreview(); } } }, opts.map(([v, l]) => h('option', { value: v, selected: b[k] === v }, l))));
    drawPreview();
    return h('div.grid.g2',
        h('div.card', h('div.card-b', h('div.form-grid',
            inp('name_ar'), inp('name_en', { dir: 'ltr' }), inp('tagline_ar'), inp('tagline_en', { dir: 'ltr' }), inp('slogan_ar'), inp('slogan_en', { dir: 'ltr' }),
            inp('primary', { type: 'color' }), inp('accent', { type: 'color' }), inp('sidebar', { type: 'color' }), inp('radius', { type: 'number', min: 0, max: 24 }),
            sel('font', s.fonts.map((f) => [f, f])), sel('default_lang', [['ar', t('settings.lang_ar')], ['en', 'English']]), sel('calendar', [['both', t('settings.cal_both')], ['gregory', t('settings.cal_gregory')], ['hijri', t('settings.cal_hijri')]]),
            h('div.field', h('label', t('settings.logo')), h('div.actions', h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', disabled: !canEdit, on: { change: async (e) => { if (e.target.files[0]) { b.logo = await readFileAsDataUrl(e.target.files[0], 400); drawPreview(); } } } }), b.logo ? h('button.btn.xs', { type: 'button', on: { click: () => { b.logo = null; drawPreview(); } } }, t('common.remove')) : null))),
        canEdit ? h('div.actions', { style: { marginTop: '16px' } }, h('button.btn.primary', { type: 'button', on: { click: () => save('branding', b, (v) => applyBranding(v)) } }, icon('save'), t('settings.apply'))) : null)),
        h('div.card', h('div.card-h', h('h2', t('settings.preview'))), h('div.card-b', preview, h('div.hint-box', { style: { marginTop: '14px' } }, icon('info'), t('settings.branding_hint')))));
}

/* ───────── المصطلحات ───────── */
const SAMPLE_KEYS = [['nav.collections'], ['nav.items'], ['coll.new'], ['items.new'], ['portal.items_n', { n: 12 }], ['item.delete_confirm'], ['portal.processing'], ['coll.delete_confirm']];
function termsTab(s, canEdit, save) {
    let cur = normalizeTerms(s.terms);
    const box = h('div');
    const draw = () => {
        const custom = cur.preset === 'custom';
        const presetCard = (k) => {
            const p = k === 'custom' ? null : TERM_PRESETS[k];
            const on = cur.preset === k;
            return h('button.term-preset', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), disabled: !canEdit, on: { click: () => { cur = k === 'custom' ? { ...cur, preset: 'custom' } : normalizeTerms({ preset: k }); draw(); } } },
                h('div.term-preset-ico', icon(k === 'custom' ? 'edit' : 'layers')),
                h('b', k === 'custom' ? t('terms.custom') : `${p.coll.ar.many} · ${p.item.ar.many}`), // i18n-ok: من بيانات القوالب
                h('small', k === 'custom' ? t('terms.custom_hint') : `${p.coll.en.many} · ${p.item.en.many}`));
        };
        const refs = {};
        const field = (k, l, f, ph) => {
            const el = h('input.input', { value: cur[k][l][f] || '', dir: l === 'ar' ? 'rtl' : 'ltr', placeholder: ph || '', disabled: !canEdit || !custom, 'aria-label': `${t(`terms.k_${k}`)} — ${t(`terms.f_${f}`)} (${l})`,
                on: { input: (e) => { cur[k][l][f] = e.target.value; if (l === 'ar' && (f === 'one' || f === 'many')) refs[`${k}.the_${f}`].placeholder = arDefinite(e.target.value.trim()); drawPreview(); } } });
            refs[`${k}.${f}`] = el;
            return el;
        };
        // الصيغة المعرّفة تُشتق تلقائياً (أل + الكلمة) ما لم يكتبها المشرف
        if (custom) for (const k of TERM_KEYS) for (const f of ['one', 'many']) if (cur[k].ar[`the_${f}`] === arDefinite(cur[k].ar[f])) cur[k].ar[`the_${f}`] = '';
        const editor = h('div.term-grid',
            h('div'), ...['one', 'many', 'the_one', 'the_many'].map((f) => h('div.term-h', t(`terms.f_${f}`))), h('div.term-h', t('terms.f_gender')),
            ...TERM_KEYS.flatMap((k) => [
                h('div.term-k', h('b', t(`terms.k_${k}`)), h('small.muted', t('terms.lang_ar'))),
                field(k, 'ar', 'one'), field(k, 'ar', 'many'), field(k, 'ar', 'the_one', arDefinite(cur[k].ar.one)), field(k, 'ar', 'the_many', arDefinite(cur[k].ar.many)),
                h('select.select', { disabled: !canEdit || !custom, 'aria-label': t('terms.f_gender'), on: { change: (e) => { cur[k].ar.gender = e.target.value; drawPreview(); } } }, ['m', 'f'].map((g) => h('option', { value: g, selected: cur[k].ar.gender === g }, t(`terms.g_${g}`)))),
                h('div.term-k', h('span'), h('small.muted', 'English')),
                field(k, 'en', 'one'), field(k, 'en', 'many'), h('span'), h('span'), h('span'),
            ]));
        const preview = h('div.term-preview');
        const drawPreview = () => {
            const tt = normalizeTerms(custom ? { ...cur, preset: 'custom' } : cur);
            const line = (key, p, l) => {
                let str = fillTerms(rawText(key, l) || '', tt, l);
                if (p) str = str.replace(/\{(\w+)\}/g, (m, x) => (p[x] != null ? p[x] : m));
                return h('div', { dir: l === 'ar' ? 'rtl' : 'ltr' }, str);
            };
            clear(preview, SAMPLE_KEYS.map(([k, p]) => h('div.term-ex', line(k, p, 'ar'), line(k, p, 'en'))));
        };
        drawPreview();
        clear(box, h('div.grid', { style: { gap: '16px' } },
            h('div.card', h('div.card-b', { style: { display: 'grid', gap: '14px' } },
                h('div', h('h3', t('terms.title')), h('p.small.muted', { style: { margin: '4px 0 0' } }, t('terms.subtitle'))),
                h('div.term-presets', [...Object.keys(TERM_PRESETS), 'custom'].map(presetCard)),
                custom ? editor : null,
                custom ? h('div.hint-box', icon('info'), h('div', t('terms.custom_note'))) : null,
                canEdit ? h('div.actions', h('button.btn.primary', { type: 'button', on: { click: async () => { const v = await save('terms', cur, (b) => applyBranding(b)).catch(() => null); if (v) { cur = normalizeTerms(v.terms); } } } }, icon('save'), t('settings.apply'))) : null)),
            h('div.card', h('div.card-h', h('h2', t('terms.preview'))), h('div.card-b', preview))));
    };
    draw();
    return box;
}

/* ───────── نصوص الواجهة ───────── */
const flatKeys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flatKeys(v, `${p}${k}.`) : [`${p}${k}`]));
function labelsTab(s, canEdit, save) {
    const over = { ar: { ...(s.labels?.ar || {}) }, en: { ...(s.labels?.en || {}) } };
    let savedJson = JSON.stringify(over);
    const keys = flatKeys(dicts().ar);
    const tk = normalizeTerms(s.terms);
    const sections = [...new Set(keys.map((k) => k.split('.')[0]))];
    const st = { lang: getLang(), q: '', section: '', onlyChanged: false, limit: 60 };
    const list = h('div.lbl-list');
    const countEl = h('span.chip');
    const saveBtn = h('button.btn.primary', { type: 'button', disabled: true, on: { click: async () => {
        saveBtn.disabled = true;
        try { const v = await save('labels', over, (b) => applyBranding(b)); savedJson = JSON.stringify({ ar: v.labels?.ar || {}, en: v.labels?.en || {} }); } catch { /* الرسالة ظهرت */ }
        refreshBar();
    } } }, icon('save'), t('common.save'));
    const refreshBar = () => {
        const n = Object.keys(over.ar).length + Object.keys(over.en).length;
        countEl.textContent = t('labels.modified_n', { n: fmtNum(n) });
        saveBtn.disabled = !canEdit || JSON.stringify(over) === savedJson;
    };
    const norm = (x) => String(x || '').toLowerCase();
    const draw = () => {
        const L = st.lang;
        const q = norm(st.q);
        const match = keys.filter((k) => (!st.section || k.startsWith(`${st.section}.`))
            && (!st.onlyChanged || over.ar[k] != null || over.en[k] != null)
            && (!q || k.includes(q) || norm(rawText(k, L)).includes(q) || norm(over[L][k]).includes(q) || norm(t(k)).includes(q)));
        const rows = match.slice(0, st.limit).map((k) => {
            const raw = String(rawText(k, L) ?? '');
            const orig = fillTerms(raw, tk, L);
            const changed = over[L][k] != null;
            const input = h(orig.length > 70 ? 'textarea.textarea' : 'input.input', { rows: orig.length > 70 ? 2 : null, value: orig.length > 70 ? null : over[L][k] ?? '', placeholder: orig, dir: L === 'ar' ? 'rtl' : 'ltr', disabled: !canEdit,
                on: { input: (e) => { const v = e.target.value; if (v.trim() && v !== orig && v !== raw) over[L][k] = v; else delete over[L][k]; e.target.closest('.lbl-row').classList.toggle('on', over[L][k] != null); refreshBar(); } } }, orig.length > 70 ? over[L][k] ?? '' : null);
            return h('div.lbl-row', { class: changed ? 'on' : '' },
                h('div.lbl-meta', h('code', k), h('div.small.muted', { dir: L === 'ar' ? 'rtl' : 'ltr', title: raw !== orig ? raw : null }, orig)),
                input,
                h('button.btn.xs.ghost.icon', { type: 'button', 'aria-label': t('labels.reset'), title: t('labels.reset'), disabled: !canEdit, on: { click: () => { delete over[L][k]; input.value = ''; input.closest('.lbl-row').classList.remove('on'); refreshBar(); } } }, icon('refresh')));
        });
        clear(list, rows.length ? rows : h('div.state', icon('search'), h('div', t('labels.none'))),
            match.length > st.limit ? h('button.btn', { type: 'button', style: { justifySelf: 'center', marginTop: '10px' }, on: { click: () => { st.limit += 80; draw(); } } }, t('labels.more', { n: fmtNum(match.length - st.limit) })) : null);
    };
    let tm = 0;
    const toolbar = h('div.lbl-tools',
        h('div.dz-seg', ['ar', 'en'].map((l) => h('button', { type: 'button', class: st.lang === l ? 'on' : '', on: { click: (e) => { st.lang = l; [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); draw(); } } }, l === 'ar' ? t('settings.lang_ar') : 'English'))),
        h('div.search', { style: { flex: '1 1 240px' } }, icon('search'), h('input.input', { type: 'search', placeholder: t('labels.search'), on: { input: (e) => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); st.limit = 60; draw(); }, 180); } } })),
        h('select.select', { style: { maxWidth: '200px' }, 'aria-label': t('labels.section'), on: { change: (e) => { st.section = e.target.value; st.limit = 60; draw(); } } }, h('option', { value: '' }, t('labels.all_sections')), sections.map((x) => h('option', { value: x }, x))),
        h('label.check', h('input', { type: 'checkbox', on: { change: (e) => { st.onlyChanged = e.target.checked; draw(); } } }), t('labels.only_changed')),
        countEl,
        canEdit ? h('button.btn.ghost', { type: 'button', on: { click: async () => { if (await confirm(t('labels.reset_all_confirm'), { danger: true })) { over.ar = {}; over.en = {}; draw(); refreshBar(); } } } }, icon('refresh'), t('labels.reset_all')) : null,
        saveBtn);
    const tokens = [['{coll}', tk.coll.ar.one], ['{colls}', tk.coll.ar.many], ['{the_coll}', tk.coll.ar.the_one], ['{the_colls}', tk.coll.ar.the_many], ['{item}', tk.item.ar.one], ['{items}', tk.item.ar.many], ['{the_item}', tk.item.ar.the_one], ['{the_items}', tk.item.ar.the_many], ['{item?…|…}', t('labels.token_gender')]];
    draw();
    refreshBar();
    return h('div.grid', { style: { gap: '16px' } },
        h('div.hint-box', icon('type'), h('div', h('div', t('labels.hint')), h('div.dz-tokens', { style: { marginTop: '8px' } }, tokens.map(([a, b]) => h('span.chip', h('code', { dir: 'ltr' }, a), ' ', b))))),
        h('div.card', h('div.card-b', { style: { display: 'grid', gap: '12px' } }, toolbar, list)));
}

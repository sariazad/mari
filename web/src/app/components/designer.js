// مرئي — مصمم صفحات البوابة: صفحة كل قناة والصفحة الرئيسية. نفس تجربة مصمم صفحة الفعالية في «تنظيم»:
// قوالب جاهزة، تخطيط الغلاف، الألوان والوضع والخط، الخلفية، الغلاف والشعار، البطاقات، ترتيب الأقسام، والحركة،
// مع معاينة حية (حاسب/جوال) للصفحة الحقيقية تتحدث لحظياً قبل الحفظ، وتراجع/إعادة، ورابط الصفحة ورمز QR.
import './designer.css';
import { h, icon, clear, readFileAsDataUrl, download } from '../../core/dom.js';
import { t, pick } from '../../core/i18n.js';
import { toast, errText, confirm, copy } from '../../core/ui.js';
import { qrEl, qrSvg } from '../../core/qr.js';
import {
    defaultDesign, normalizeDesign, applyPreset, PRESETS, PRESET_SWATCH, LAYOUTS, MODES, FONTS, BG_KINDS, PATTERNS, HERO_HEIGHTS, ALIGNS,
    CARD_STYLES, RATIOS, HOVERS, SORTS, REVEALS, CHANNEL_STYLES, MAX_IMAGE_CHARS,
} from '../../../../shared/page-design.js';

/**
 * @param {object} o
 * @param {HTMLElement} o.root
 * @param {'channel'|'home'} o.scope
 * @param {object} o.design      التصميم المحفوظ
 * @param {(d) => Promise<object>} o.save  يحفظ ويعيد التصميم المحفوظ
 * @param {string} o.previewSrc  رابط الصفحة الحقيقية للمعاينة
 * @param {string} o.link        الرابط العام للمشاركة
 * @param {boolean} o.canEdit
 * @param {Array} [o.items]      مواد للاختيار كـ«مميّز»
 * @param {string} o.title
 * @param {*} [o.back]           زر رجوع
 * @param {*} [o.notice]         تنبيه فوق المعاينة (مثل: القناة مخفية)
 */
export function designer({ root, scope, design, save, previewSrc, link, canEdit, items = [], title, back, notice }) {
    let d = normalizeDesign(design, scope);
    let saved = JSON.stringify(d);
    const history = [saved];
    let hIndex = 0;
    let device = 'desktop';
    let frameReady = false;
    const N = (x) => normalizeDesign(x, scope);

    /* ───── المعاينة ───── */
    const sep = previewSrc.includes('?') ? '&' : '?';
    const frame = h('iframe.dz-frame', { src: `${previewSrc}${sep}design_preview=1`, title: t('design.preview'), loading: 'eager' });
    const stage = h('div.dz-stage', { class: device }, h('div.dz-device', frame));
    let raf = 0;
    const push = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (frameReady) frame.contentWindow?.postMessage({ type: 'mr-design', scope, design: N(d) }, location.origin); }); };
    const onMsg = (e) => { if (e.origin === location.origin && e.data?.type === 'mr-preview-ready' && e.source === frame.contentWindow) { frameReady = true; push(); } };
    addEventListener('message', onMsg);
    const fit = () => {
        const dev = stage.querySelector('.dz-device');
        if (device !== 'desktop') { frame.style.transform = ''; dev.style.height = ''; return; }
        const s = Math.min(1, dev.clientWidth / 1280);
        frame.style.transform = `scale(${s})`;
        dev.style.height = `${Math.round(800 * s)}px`;
    };
    const ro = new ResizeObserver(fit);
    ro.observe(stage);

    /* ───── التغيير والتاريخ ───── */
    const status = h('span.dz-status');
    const saveBtn = h('button.btn.primary', { type: 'button', disabled: !canEdit, on: { click: doSave } }, icon('save'), t('common.save'));
    const undoBtn = h('button.btn.icon', { type: 'button', 'aria-label': t('design.undo'), title: `${t('design.undo')} (Ctrl+Z)`, on: { click: () => step(-1) } }, icon('refresh'));
    const redoBtn = h('button.btn.icon.flip', { type: 'button', 'aria-label': t('design.redo'), title: `${t('design.redo')} (Ctrl+Shift+Z)`, on: { click: () => step(1) } }, icon('refresh'));
    let commitTimer = 0;
    // لا نستبدل الكائن عند كل تعديل: عناصر التحكم مربوطة بكائناته الداخلية. التطبيع عند المعاينة والحفظ.
    function changed({ redraw = false, commitNow = false } = {}) {
        push();
        clearTimeout(commitTimer);
        const commit = () => { const s = JSON.stringify(d); if (s !== history[hIndex]) { history.splice(hIndex + 1); history.push(s); if (history.length > 60) history.shift(); hIndex = history.length - 1; } refreshBar(); };
        if (commitNow) commit(); else commitTimer = setTimeout(commit, 350);
        if (redraw) drawPanel();
        refreshBar();
    }
    function step(dir) {
        const i = hIndex + dir;
        if (i < 0 || i >= history.length) return;
        hIndex = i;
        d = JSON.parse(history[i]);
        push(); drawPanel(); refreshBar();
    }
    const isDirty = () => JSON.stringify(N(d)) !== saved;
    function refreshBar() {
        const dirty = isDirty();
        status.textContent = dirty ? t('design.unsaved') : t('design.saved_state');
        status.className = `dz-status ${dirty ? 'dirty' : ''}`;
        saveBtn.disabled = !canEdit || !dirty;
        undoBtn.disabled = hIndex <= 0;
        redoBtn.disabled = hIndex >= history.length - 1;
    }
    async function doSave() {
        const body = N(d);
        if (JSON.stringify(body).length > 5_500_000) return toast(t('design.too_large'), 'bad', 6000);
        saveBtn.disabled = true;
        try { d = N(await save(body)); saved = JSON.stringify(d); history.splice(0, history.length, saved); hIndex = 0; toast(t('common.saved'), 'ok'); push(); drawPanel(); }
        catch (e) { toast(errText(e), 'bad'); }
        refreshBar();
    }
    const onKey = (e) => {
        if (!(e.ctrlKey || e.metaKey) || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
        if (e.key.toLowerCase() === 'z') { e.preventDefault(); step(e.shiftKey ? 1 : -1); }
        if (e.key.toLowerCase() === 's') { e.preventDefault(); if (canEdit && isDirty()) doSave(); }
    };
    addEventListener('keydown', onKey);
    const onUnload = (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } };
    addEventListener('beforeunload', onUnload);

    /* ───── عناصر التحكم ───── */
    const dis = !canEdit;
    const group = (key, ic, open, ...body) => h('details.dz-group', { open }, h('summary', icon(ic), h('span', t(`design.g_${key}`)), icon('chevron-left')), h('div.dz-group-b', body));
    const row = (label, ...c) => h('div.dz-row', h('label.dz-label', label), h('div.dz-ctl', c));
    const seg = (value, options, labelOf, onPick) => h('div.dz-seg', { role: 'radiogroup' }, options.map((o) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(o === value), class: o === value ? 'on' : '', disabled: dis, on: { click: () => onPick(o) } }, labelOf(o))));
    const colorIn = (value, fallback, onSet, clearable) => h('div.dz-color',
        h('input', { type: 'color', value: value || fallback, disabled: dis, 'aria-label': t('design.color'), on: { input: (e) => onSet(e.target.value) } }),
        h('input.input.mono', { value: value || '', placeholder: clearable ? t('design.inherit') : fallback, dir: 'ltr', disabled: dis, on: { change: (e) => onSet(e.target.value.trim()) } }),
        clearable && value ? h('button.btn.xs.ghost', { type: 'button', title: t('design.inherit'), disabled: dis, on: { click: () => onSet('') } }, icon('x')) : null);
    const slider = (value, min, max, stepV, onSet, fmt = (v) => v) => {
        const out = h('output.dz-out', fmt(value));
        return h('div.dz-slider', h('input', { type: 'range', min, max, step: stepV, value, disabled: dis, on: { input: (e) => { out.textContent = fmt(Number(e.target.value)); onSet(Number(e.target.value)); } } }), out);
    };
    const toggle = (checked, label, onSet) => h('label.check', h('span.switch', h('input', { type: 'checkbox', checked, disabled: dis, on: { change: (e) => onSet(e.target.checked) } }), h('span')), label);
    const text2 = (obj, base, max, area) => h('div.dz-two', ['ar', 'en'].map((l) => h(area ? 'textarea.textarea' : 'input.input', { value: area ? null : obj[`${base}_${l}`], maxlength: max, rows: area ? 3 : null, dir: l === 'ar' ? 'rtl' : 'ltr', placeholder: t(`design.lang_${l}`), disabled: dis, on: { input: (e) => { obj[`${base}_${l}`] = e.target.value; changed(); } } }, area ? obj[`${base}_${l}`] : null)));
    const imagePick = (value, onSet, maxSide = 1920) => h('div.dz-image',
        value ? h('div.dz-thumb', { style: { backgroundImage: `url("${value}")` } }) : h('div.dz-thumb.empty', icon('image')),
        h('div.dz-image-actions',
            h('label.btn.sm', { class: dis ? 'disabled' : '' }, icon('upload'), t('design.upload'), h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, disabled: dis, on: { change: async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try { const url = await readFileAsDataUrl(f, maxSide, 0.82); if (url.length > MAX_IMAGE_CHARS) return toast(t('design.image_large'), 'bad', 5000); onSet(url); } catch { toast(t('design.image_bad'), 'bad'); }
            } } })),
            value ? h('button.btn.sm.ghost', { type: 'button', disabled: dis, on: { click: () => onSet(null) } }, icon('trash'), t('common.delete')) : null),
        h('small.muted', t('design.image_hint')));
    const tile = (cls, label, on, onPick) => h('button.dz-tile', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), disabled: dis, on: { click: onPick } }, h(`div.dz-mini.${cls}`, h('i'), h('i'), h('i'), cls.startsWith('c-') ? [h('i'), h('i'), h('i')] : null), h('span', label));
    const set = (fn, redraw = true) => () => { fn(); changed({ redraw, commitNow: true }); };
    const sectionOn = (k) => !!d.sections.find((s) => s.key === k)?.on;

    const sectionList = () => h('div.dz-sections', d.sections.map((s, i) => h('div.dz-sec', { class: s.on ? '' : 'off', draggable: !dis, on: {
        dragstart: (e) => { e.dataTransfer.setData('text/plain', String(i)); e.currentTarget.classList.add('drag'); },
        dragend: (e) => e.currentTarget.classList.remove('drag'),
        dragover: (e) => e.preventDefault(),
        drop: (e) => { e.preventDefault(); const from = Number(e.dataTransfer.getData('text/plain')); if (Number.isNaN(from) || from === i) return; const [m] = d.sections.splice(from, 1); d.sections.splice(i, 0, m); changed({ redraw: true, commitNow: true }); },
    } },
        h('span.dz-grip', '⋮⋮'),
        toggle(s.on, t(`design.sec_${s.key}`), (v) => { s.on = v; changed({ redraw: true, commitNow: true }); }),
        h('div.dz-sec-move',
            h('button.btn.xs.ghost.icon', { type: 'button', 'aria-label': t('design.move_up'), disabled: dis || i === 0, on: { click: set(() => { [d.sections[i - 1], d.sections[i]] = [d.sections[i], d.sections[i - 1]]; }) } }, '▲'),
            h('button.btn.xs.ghost.icon', { type: 'button', 'aria-label': t('design.move_down'), disabled: dis || i === d.sections.length - 1, on: { click: set(() => { [d.sections[i + 1], d.sections[i]] = [d.sections[i], d.sections[i + 1]]; }) } }, '▼')))));

    const panel = h('div.dz-panel');
    function drawPanel() {
        const scroll = panel.scrollTop;
        const openState = [...panel.querySelectorAll('details')].map((x) => x.open);
        const bg = d.background;
        const th = d.theme;
        const gridOn = scope === 'home' ? sectionOn('latest') : sectionOn('grid');
        clear(panel,
            group('presets', 'zap', true,
                h('div.dz-presets', Object.keys(PRESETS).map((k) => h('button.dz-preset', { type: 'button', class: d.preset === k ? 'on' : '', disabled: dis, on: { click: () => { d = applyPreset(d, k, scope); changed({ redraw: true, commitNow: true }); toast(t('design.preset_applied', { name: t(`design.preset_${k}`) }), 'ok', 1800); } } },
                    h('span.dz-preset-sw', { style: { background: `linear-gradient(135deg, ${PRESET_SWATCH[k][0]} 50%, ${PRESET_SWATCH[k][1]} 50%)` } }), h('b', t(`design.preset_${k}`)), h('small', t(`design.preset_${k}_hint`))))),
                h('button.btn.sm.ghost', { type: 'button', disabled: dis, on: { click: async () => { if (await confirm(t('design.reset_confirm'))) { d = defaultDesign(scope); changed({ redraw: true, commitNow: true }); } } } }, icon('refresh'), t('design.reset'))),
            group('layout', 'layout', true, h('div.dz-tiles', LAYOUTS.map((k) => tile(`m-${k}`, t(`design.layout_${k}`), d.layout === k, set(() => { d.layout = k; })))), h('small.muted.dz-note', t(`design.layout_${d.layout}_hint`))),
            group('colors', 'palette', false,
                row(t('design.primary'), colorIn(th.primary, '#0b5394', (v) => { th.primary = v; changed({ redraw: !v }); }, true)),
                row(t('design.accent'), colorIn(th.accent, '#c8a24a', (v) => { th.accent = v; changed({ redraw: !v }); }, true)),
                row(t('design.mode'), seg(th.mode, MODES, (m) => t(`design.mode_${m}`), (m) => { th.mode = m; changed({ redraw: true, commitNow: true }); })),
                row(t('design.radius'), h('div.dz-pick',
                    toggle(th.radius < 0, t('design.inherit'), (v) => { th.radius = v ? -1 : 12; changed({ redraw: true, commitNow: true }); }),
                    th.radius >= 0 ? slider(th.radius, 0, 28, 1, (v) => { th.radius = v; changed(); }, (v) => `${v}px`) : null)),
                row(t('design.font'), h('select.select', { disabled: dis, on: { change: (e) => { th.font = e.target.value; changed({ commitNow: true }); } } }, FONTS.map((f) => h('option', { value: f, selected: f === th.font, style: f !== 'inherit' ? { fontFamily: f } : null }, f === 'inherit' ? t('design.inherit') : f)))),
                row(t('design.tint'), slider(th.tint, 0, 20, 1, (v) => { th.tint = v; changed(); }, (v) => `${v}%`)), h('small.muted.dz-note', t('design.tint_hint'))),
            group('background', 'layers', false,
                row(t('design.bg_kind'), seg(bg.kind, BG_KINDS, (k) => t(`design.bg_${k}`), (k) => { bg.kind = k; changed({ redraw: true, commitNow: true }); })),
                ['solid', 'gradient', 'pattern'].includes(bg.kind) ? row(t(bg.kind === 'solid' ? 'design.color' : 'design.from'), colorIn(bg.color1, '#0b5394', (v) => { bg.color1 = v; changed(); })) : null,
                ['gradient', 'pattern'].includes(bg.kind) ? row(t('design.to'), colorIn(bg.color2, '#1d2b3a', (v) => { bg.color2 = v; changed(); })) : null,
                ['gradient', 'pattern'].includes(bg.kind) ? row(t('design.angle'), slider(bg.angle, 0, 360, 5, (v) => { bg.angle = v; changed(); }, (v) => `${v}°`)) : null,
                bg.kind === 'pattern' || bg.kind === 'brand' ? row(t('design.pattern'), seg(bg.pattern, PATTERNS, (p) => t(`design.pattern_${p}`), (p) => { bg.pattern = p; changed({ redraw: true, commitNow: true }); })) : null,
                bg.kind === 'image' ? row(t('design.bg_image'), imagePick(bg.image, (v) => { bg.image = v; changed({ redraw: true, commitNow: true }); })) : null,
                row(t('design.overlay'), slider(bg.overlay, 0, 90, 5, (v) => { bg.overlay = v; changed(); }, (v) => `${v}%`)),
                h('div.dz-toggles', ['gradient', 'pattern', 'brand'].includes(bg.kind) ? toggle(bg.animated, t('design.animated'), (v) => { bg.animated = v; changed({ commitNow: true }); }) : null, toggle(d.motion.parallax, t('design.parallax'), (v) => { d.motion.parallax = v; changed({ commitNow: true }); }))),
            group('hero', 'image', false,
                row(t('design.cover'), imagePick(d.hero.cover, (v) => { d.hero.cover = v; changed({ redraw: true, commitNow: true }); })), h('small.muted.dz-note', t('design.cover_hint')),
                row(t('design.logo'), imagePick(d.hero.logo, (v) => { d.hero.logo = v; changed({ redraw: true, commitNow: true }); }, 600)),
                row(t('design.height'), seg(d.hero.height, HERO_HEIGHTS, (x) => t(`design.height_${x}`), (x) => { d.hero.height = x; changed({ redraw: true, commitNow: true }); })),
                row(t('design.align'), seg(d.hero.align, ALIGNS, (x) => t(`design.align_${x}`), (x) => { d.hero.align = x; changed({ redraw: true, commitNow: true }); })),
                row(t('design.title'), text2(d.hero, 'title', 120)), h('small.muted.dz-note', t(scope === 'home' ? 'design.title_hint_home' : 'design.title_hint')),
                row(t('design.tagline'), text2(d.hero, 'tagline', 300, true)),
                h('div.dz-toggles', toggle(d.hero.show_count, t('design.show_count'), (v) => { d.hero.show_count = v; changed({ commitNow: true }); }), toggle(d.hero.show_search, t('design.show_search'), (v) => { d.hero.show_search = v; changed({ commitNow: true }); }))),
            group('cards', 'grid', false,
                h('div.dz-tiles.t4', CARD_STYLES.map((k) => tile(`c-${k}`, t(`design.card_${k}`), d.cards.style === k, set(() => { d.cards.style = k; })))),
                row(t('design.columns'), seg(d.cards.columns, [0, 2, 3, 4, 5, 6], (c) => (c ? String(c) : t('design.auto')), (c) => { d.cards.columns = c; changed({ redraw: true, commitNow: true }); })),
                row(t('design.ratio'), seg(d.cards.ratio, RATIOS, (r) => r.replace('/', ':'), (r) => { d.cards.ratio = r; changed({ redraw: true, commitNow: true }); })),
                row(t('design.hover'), seg(d.cards.hover, HOVERS, (x) => t(`design.hover_${x}`), (x) => { d.cards.hover = x; changed({ redraw: true, commitNow: true }); })),
                row(t('design.title_lines'), slider(d.cards.title_lines, 1, 3, 1, (v) => { d.cards.title_lines = v; changed(); })),
                h('div.dz-toggles',
                    toggle(d.cards.show_duration, t('design.show_duration'), (v) => { d.cards.show_duration = v; changed({ commitNow: true }); }),
                    toggle(d.cards.show_date, t('design.show_date'), (v) => { d.cards.show_date = v; changed({ commitNow: true }); }),
                    toggle(d.cards.show_catalog, t('design.show_catalog'), (v) => { d.cards.show_catalog = v; changed({ commitNow: true }); }),
                    toggle(d.cards.show_channel, t('design.show_channel'), (v) => { d.cards.show_channel = v; changed({ commitNow: true }); }))),
            group('sections', 'list', false, h('small.muted.dz-note', t('design.sections_hint')), sectionList(),
                sectionOn('featured') ? h('div.dz-custom', h('b', t('design.sec_featured')),
                    row(t('design.featured_item'), h('select.select', { disabled: dis, on: { change: (e) => { d.featured.uid = e.target.value; changed({ commitNow: true }); } } },
                        h('option', { value: '' }, t('design.featured_none')), items.map((it) => h('option', { value: it.uid, selected: it.uid === d.featured.uid }, `${pick(it, 'title')}${it.workflow && it.workflow !== 'published' ? ` (${t(`opt.workflow.${it.workflow}`)})` : ''}`)))),
                    items.length ? null : h('small.muted', t('design.featured_empty')),
                    row(t('design.section_title'), text2(d.featured, 'title', 120))) : null,
                scope === 'home' && sectionOn('channels') ? h('div.dz-custom', h('b', t('design.sec_channels')),
                    row(t('design.channels_style'), seg(d.channels.style, CHANNEL_STYLES, (x) => t(`design.channels_${x}`), (x) => { d.channels.style = x; changed({ redraw: true, commitNow: true }); })),
                    toggle(d.channels.show_count, t('design.show_count'), (v) => { d.channels.show_count = v; changed({ commitNow: true }); })) : null,
                gridOn ? h('div.dz-custom', h('b', t(scope === 'home' ? 'design.sec_latest' : 'design.sec_grid')),
                    row(t('design.sort'), seg(d.grid.sort, SORTS, (x) => t(`design.sort_${x}`), (x) => { d.grid.sort = x; changed({ redraw: true, commitNow: true }); })),
                    row(t('design.page_size'), seg(d.grid.page_size, [12, 24, 36, 48], String, (x) => { d.grid.page_size = x; changed({ redraw: true, commitNow: true }); })),
                    row(t('design.section_title'), text2(d.grid, 'title', 120))) : null,
                sectionOn('custom') ? h('div.dz-custom', h('b', t('design.sec_custom')),
                    row(t('design.custom_title'), text2(d.custom, 'title', 120)),
                    row(t('design.custom_body'), text2(d.custom, 'body', 4000, true)),
                    row(t('design.custom_button'), text2(d.custom, 'button', 60)),
                    row(t('design.custom_url'), h('input.input', { value: d.custom.url, dir: 'ltr', placeholder: 'https://…  ·  /c/…', disabled: dis, on: { change: (e) => { d.custom.url = e.target.value.trim(); changed({ commitNow: true }); } } }))) : null),
            group('motion', 'activity', false,
                row(t('design.reveal'), seg(d.motion.reveal, REVEALS, (x) => t(`design.reveal_${x}`), (x) => { d.motion.reveal = x; changed({ redraw: true, commitNow: true }); })),
                scope === 'channel' ? h('div.dz-toggles', toggle(d.watch_theme, t('design.watch_theme'), (v) => { d.watch_theme = v; changed({ commitNow: true }); })) : null,
                scope === 'channel' ? h('small.muted.dz-note', t('design.watch_theme_hint')) : null,
                h('button.btn.sm', { type: 'button', on: { click: () => { frameReady && frame.contentWindow?.postMessage({ type: 'mr-replay' }, location.origin); push(); } } }, icon('eye'), t('design.replay'))));
        [...panel.querySelectorAll('details')].forEach((x, i) => { if (openState.length) x.open = openState[i]; });
        panel.scrollTop = scroll;
    }

    /* ───── المشاركة ───── */
    const share = h('div.dz-share',
        notice || null,
        h('div.dz-share-row', h('div.mono.dz-link', link),
            h('button.btn.sm', { type: 'button', on: { click: () => copy(link) } }, icon('copy'), t('design.copy_link')),
            h('a.btn.sm', { href: link, target: '_blank', rel: 'noopener' }, icon('link'), t('design.open_page')),
            h('button.btn.sm', { type: 'button', on: { click: () => download(`${scope}-qr.svg`, qrSvg(link, 600), 'image/svg+xml') } }, icon('qr'), t('design.download_qr'))),
        h('div.dz-qr', qrEl(link, 112), h('small.muted', t('design.qr_hint'))));

    const deviceSeg = h('div.dz-seg', ['desktop', 'phone'].map((k) => h('button', { type: 'button', class: k === device ? 'on' : '', 'aria-pressed': String(k === device), on: { click: (e) => {
        device = k;
        stage.className = `dz-stage ${k}`;
        [...e.currentTarget.parentNode.children].forEach((b) => { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); });
        fit();
    } } }, icon(k === 'phone' ? 'phone' : 'monitor'), t(`design.device_${k}`))));

    root.append(
        h('div.dz-bar.card', h('div.dz-bar-l', h('div.dz-head', back || null, h('h2', icon('palette'), title)), status), h('div.dz-bar-r', deviceSeg, undoBtn, redoBtn, saveBtn)),
        h('div.dz', panel, h('div.dz-right', h('div.card.dz-preview', stage), h('div.card', h('div.card-b', share)))));
    drawPanel();
    refreshBar();
    fit();
    return () => { removeEventListener('message', onMsg); removeEventListener('keydown', onKey); removeEventListener('beforeunload', onUnload); ro.disconnect(); clearTimeout(commitTimer); };
}

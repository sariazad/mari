// مرئي — صفحة السجل: البيانات والحقول المخصصة، الملفات (رفع قابل للاستئناف + حالة المعالجة لحظياً)،
// الوصول والمشاركة، وسجل التغييرات. سير العمل: مسودة ← مراجعة ← اعتماد ← نشر.
import { h, icon, clear, debounce } from '../../core/dom.js';
import { t, fmtNum, fmtDateTime, fmtAgo, pick, opt, getLang, toLocalInput, fromLocalInput } from '../../core/i18n.js';
import { api, post, put, del } from '../../core/api.js';
import { badge, dialog, toast, errText, confirm, copy, mount, empty, popover } from '../../core/ui.js';
import { fmtDur, fmtBytes, fmtRes } from '../../core/media.js';
import { createPlayer } from '../../core/player.js';
import { resourceForm, refOptions } from '../components/form.js';
import { customForm } from '../components/custom.js';
import { pageHead } from '../main.js';
import { WORKFLOW_NEXT, NEEDS_APPROVE, ASSET_STATES } from '../../../../shared/resources.js';

const TABS = ['details', 'files', 'access', 'history'];
const STAGES = ASSET_STATES.filter((s) => s !== 'failed');
const ACCEPT = ['.mp4', '.mov', '.mkv', '.avi', '.mxf', '.mpg', '.mpeg', '.m2ts', '.mts', '.ts', '.vob', '.wmv', '.webm', '.dv', '.m4v', '.flv', '.3gp'];

export default async function item({ root, params, can, ws, navigate, setTitle }) {
    const id = Number(params[0]);
    const tab = TABS.includes(params[1]) ? params[1] : 'details';
    let it = await api(`items/${id}`);
    const colls = await refOptions('collections', true);
    const schema = () => JSON.parse(colls.find((c) => c.value === it.collection_id)?.row?.field_schema || '[]');
    const canEdit = can('items', 'update');
    const [ai, methods] = await Promise.all([api('ai/status').catch(() => ({})), api('/api/v1/auth/methods').catch(() => ({}))]);
    const head = h('div');
    const body = h('div');
    const cleanups = [];
    let filesReload = () => {};

    const drawHead = () => {
        setTitle(pick(it, 'title'));
        const moves = (WORKFLOW_NEXT[it.workflow] || []).filter((to) => can('items', NEEDS_APPROVE.includes(to) ? 'approve' : 'update'));
        clear(head, pageHead(pick(it, 'title'), h('span', { style: { display: 'inline-flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
            badge('workflow', it.workflow), badge('access_level', it.access_level), h('span.small.muted', [it.catalog_number, it.collection_id__label].filter(Boolean).join(' · ')), h('span.small.faint.mono', it.uid)), [
            h('a.btn', { href: `/v/${it.uid}`, target: '_blank' }, icon('eye'), t('item.view_portal')),
            ...moves.map((to) => h(`button.btn${['published', 'approved', 'in_review'].includes(to) && to !== 'draft' ? '.primary' : ''}`, { type: 'button', on: { click: () => move(to) } }, icon(to === 'published' ? 'globe' : to === 'draft' ? 'edit' : 'check'), t(`item.move_to.${to}`))),
            can('items', 'delete') ? h('button.btn.icon.ghost', { type: 'button', 'aria-label': t('common.delete'), title: t('common.delete'), on: { click: remove } }, icon('trash')) : null,
        ], [{ href: '/app/items', label: t('nav.items') }, { label: it.catalog_number || `#${it.id}` }]),
        h('nav.tabs', TABS.map((k) => h('a', { href: `/app/items/${id}/${k}`, class: k === tab ? 'active' : '' }, icon({ details: 'file-text', files: 'film', access: 'lock', history: 'clock' }[k]), t(`item.tabs.${k}`)))));
    };
    async function move(to) {
        if ((to === 'published' || (to === 'draft' && it.workflow === 'published')) && !(await confirm(t(to === 'published' ? 'item.confirm_published' : 'item.confirm_draft')))) return;
        try { it = await post(`items/${id}/workflow`, { to }); drawHead(); toast(t('common.saved'), 'ok'); } catch (e) { toast(errText(e), 'bad'); }
    }
    async function remove() {
        if (!(await confirm(t('item.delete_confirm'), { danger: true }))) return;
        try { await del(`items/${id}`); navigate('/app/items'); } catch (e) { toast(errText(e), 'bad'); }
    }
    drawHead();
    root.append(head, body);

    ws.sub(`item:${id}`);
    cleanups.push(() => ws.unsub(`item:${id}`));
    cleanups.push(ws.on('item', async (d) => { if (d.id !== id) return; try { it = await api(`items/${id}`); drawHead(); } catch { /* حُذف أو فقدنا الصلاحية */ } }));

    if (tab === 'details') details();
    else if (tab === 'files') await files();
    else if (tab === 'access') access();
    else history();
    return () => cleanups.forEach((fn) => fn());

    /* ───────── البيانات ───────── */
    function details() {
        const form = resourceForm('items', it, { exclude: ['collection_id'] });
        const custom = customForm(schema(), JSON.parse(it.custom || '{}'));
        const save = async () => {
            try {
                it = await put(`items/${id}`, { ...form.values(), custom: custom.values() });
                form.setErrors([]); custom.setErrors([]);
                drawHead();
                toast(t('common.saved'), 'ok');
            } catch (e) { form.setErrors(e.errors); custom.setErrors(e.errors); toast(errText(e), 'bad'); }
        };
        body.append(h('div.grid.g-main',
            h('div.card', h('div.card-b', form.el)),
            h('div', { style: { display: 'grid', gap: '16px', alignContent: 'start' } },
                h('div.card', h('div.card-h', h('h2', t('item.custom')), h('span.small.muted', it.collection_id__label || '')), h('div.card-b', custom.empty ? h('div.muted.small', t('item.no_custom')) : custom.el)),
                h('div.card', h('div.card-b', h('dl.kv', h('dt', t('f.uid')), h('dd.mono', it.uid), h('dt', t('f.workflow')), h('dd', badge('workflow', it.workflow)), h('dt', t('f.published_at')), h('dd', fmtDateTime(it.published_at)), h('dt', t('items.updated')), h('dd', fmtDateTime(it.updated_at))))))),
        canEdit ? h('div.actions', { style: { marginTop: '16px' } }, h('button.btn.primary', { type: 'button', on: { click: save } }, icon('save'), t('common.save')),
            ai.suggest ? h('button.btn', { type: 'button', on: { click: suggest } }, icon('sparkles'), t('item.ai_suggest')) : null) : null);
        async function suggest(e) {
            const btn = e.currentTarget;
            btn.disabled = true;
            toast(t('item.ai_working'));
            try {
                const r = await post(`items/${id}/ai/suggest`);
                const ar = h('textarea.textarea', { rows: 5 }, r.description_ar);
                const en = h('textarea.textarea', { rows: 5, dir: 'ltr' }, r.description_en);
                const use = await dialog({ title: t('item.ai_suggest'), size: 'wide', body: h('div', { style: { display: 'grid', gap: '12px' } }, h('div.hint-box', icon('sparkles'), t('item.ai_review')),
                    h('div.field', h('label', t('f.description_ar')), ar), h('div.field', h('label', t('f.description_en')), en),
                    r.keywords?.length ? h('div', h('div.label', { style: { marginBottom: '6px' } }, t('item.keywords')), h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, r.keywords.map((k) => h('span.chip', k)))) : null),
                    footer: [{ label: t('common.cancel'), value: false }, { label: t('item.ai_apply'), kind: 'primary', value: true }] });
                if (use) {
                    const set = (name, v) => { const el = body.querySelector(`textarea[name=${name}]`); if (el && v) el.value = v; };
                    set('description_ar', ar.value);
                    set('description_en', en.value);
                }
            } catch (er) { toast(errText(er), 'bad'); } finally { btn.disabled = false; }
        }
        if (!canEdit) body.querySelectorAll('input,select,textarea').forEach((x) => { x.disabled = true; });
    }

    /* ───────── الملفات ───────── */
    async function files() {
        const list = h('div', { style: { display: 'grid', gap: '12px' } });
        const rows = new Map();
        const load = async () => {
            const r = await api(`items/${id}/files`);
            rows.clear();
            r.rows.forEach((a) => rows.set(a.id, a));
            draw();
        };
        const draw = () => clear(list, rows.size ? [...rows.values()].sort((a, b) => (a.position - b.position) || (a.id - b.id)).map(assetCard) : [h('div.card', empty(t('files.empty')))]);
        const reload = debounce(() => load().catch(() => {}), 600);
        filesReload = () => load().catch(() => {});
        cleanups.push(ws.on('asset', (a) => {
            if (a.item_id !== id) return;
            const cur = rows.get(a.id);
            if (!cur || (a.state === 'ready' && cur.state !== 'ready') || (a.playable && !cur.playable)) return reload(); // ملف جديد أو صار له غلاف
            rows.set(a.id, { ...cur, ...a });
            draw();
        }));
        const upload = canEdit ? h('div.card', h('div.card-h', h('h2', t('files.upload')), h('span.small.muted', t('files.hint'))), h('div.card-b', { id: 'uppy-box' })) : null;
        body.append(h('div', { style: { display: 'grid', gap: '16px' } }, upload, list));
        await load();
        if (upload) mountUploader(upload.querySelector('#uppy-box'), () => reload());
    }

    async function mountUploader(target, onDone) {
        const [{ default: Uppy }, { default: Dashboard }, { default: Tus }, locale] = await Promise.all([
            import('@uppy/core'), import('@uppy/dashboard'), import('@uppy/tus'),
            getLang() === 'ar' ? import('@uppy/locales/ar_SA').then((m) => m.default) : Promise.resolve(null),
            import('@uppy/core/css/style.min.css'), import('@uppy/dashboard/css/style.min.css'),
        ]);
        const uppy = new Uppy({ autoProceed: false, restrictions: { allowedFileTypes: ACCEPT }, meta: { item: String(id), label: '' }, ...(locale ? { locale } : {}) })
            .use(Dashboard, {
                inline: true, target, height: 300, width: '100%', proudlyDisplayPoweredByUppy: false, showProgressDetails: true,
                theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', note: ACCEPT.join(' '),
                metaFields: [{ id: 'label', name: t('f.label'), placeholder: t('files.label') }],
                locale: { strings: { dropPasteFiles: t('files.drop').replace('{browse}', '%{browseFiles}'), browseFiles: t('files.browse') } },
            })
            .use(Tus, { endpoint: '/api/v1/tus', headers: { 'X-Requested-With': 'mari' }, chunkSize: 64 * 1024 * 1024, retryDelays: [0, 1000, 3000, 5000, 10000, 20000], removeFingerprintOnSuccess: true, allowedMetaFields: ['item', 'label', 'name', 'type'] });
        uppy.on('upload-success', () => { toast(t('files.uploaded_ok'), 'ok'); onDone(); });
        uppy.on('complete', (r) => { if (r.successful?.length && !r.failed?.length) setTimeout(() => uppy.clear(), 1500); });
        uppy.on('upload-error', (_, err) => toast(`${t('errors.upload_failed')}: ${err?.message || ''}`, 'bad', 6000));
        cleanups.push(() => uppy.destroy());
    }

    function assetCard(a) {
        const failed = a.state === 'failed';
        const idx = STAGES.indexOf(a.state);
        const steps = h('div', { style: { display: 'flex', gap: '4px', margin: '8px 0 4px' }, 'aria-label': opt('asset_state', a.state) }, STAGES.map((s, i) => h('div', {
            title: opt('asset_state', s),
            style: { flex: 1, height: '5px', borderRadius: '3px', background: failed ? (i === 0 ? 'var(--bad)' : 'var(--neutral-bg)') : i < idx || a.state === 'ready' ? 'var(--ok)' : i === idx ? 'var(--primary)' : 'var(--neutral-bg)' },
        })));
        const rend = a.renditions?.length ? h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, a.renditions.map((r) => h(`span.badge${r.state === 'done' ? '.ok' : r.state === 'failed' ? '.bad' : r.state === 'processing' ? '.info' : ''}`, { title: r.encoder || '' },
            `${r.height}p${r.state === 'processing' && r.progress != null ? ` · ${Math.round(r.progress)}%` : ''}`))) : null;
        const poster = h('div', { style: { width: '168px', aspectRatio: '16/9', borderRadius: '10px', background: 'var(--neutral-bg)', overflow: 'hidden', display: 'grid', placeItems: 'center', flex: 'none', cursor: a.playable ? 'pointer' : 'default' }, on: { click: () => a.playable && assetDialog(a) } },
            a.poster ? h('img', { src: a.poster, alt: '', loading: 'lazy', style: { width: '100%', height: '100%', objectFit: 'cover' } }) : icon(failed ? 'alert' : 'film'));
        return h('div.card', h('div.card-b', { style: { display: 'flex', gap: '16px', alignItems: 'flex-start', flexWrap: 'wrap' } }, poster,
            h('div', { style: { flex: 1, minWidth: '240px' } },
                h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, h('b', a.label || a.original_name), badge('asset_state', a.state), a.playable && a.state !== 'ready' ? h('span.badge.primary.plain', t('files.playable')) : null, a.transcript_state ? badge('transcript_state', a.transcript_state) : null),
                h('div.small.muted', [a.label ? a.original_name : null, fmtDur(a.duration), fmtRes(a), fmtBytes(a.size), a.interlaced ? t('files.interlaced') : null].filter((x) => x && x !== '—').join(' · ')),
                steps, rend,
                failed && a.failure_reason ? h('div.hint-box.bad', { style: { marginTop: '8px' } }, icon('alert'), h('div.small.mono', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, String(a.failure_reason).slice(0, 600))) : null),
            h('div.actions',
                h('button.btn.sm', { type: 'button', on: { click: () => assetDialog(a) } }, icon('info'), t('common.details')),
                failed && can('pipeline', 'update') ? h('button.btn.sm.primary', { type: 'button', on: { click: () => retry(a) } }, icon('refresh'), t('files.retry')) : null,
                ai.transcribe && canEdit && a.state === 'ready' && a.has_audio && !['queued', 'running'].includes(a.transcript_state) ? h('button.btn.sm', { type: 'button', on: { click: () => transcribe(a) } }, icon('message'), t('files.transcribe')) : null,
                canEdit || can('items', 'delete') ? h('button.btn.sm.icon.ghost', { type: 'button', 'aria-label': t('common.more'), on: { click: (e) => popover(e.currentTarget, [
                    canEdit ? h('button', { type: 'button', on: { click: () => rename(a) } }, icon('edit'), t('files.rename')) : null,
                    can('items', 'delete') ? h('button', { type: 'button', on: { click: () => removeAsset(a) } }, icon('trash'), t('common.delete')) : null,
                ]) } }, icon('more')) : null)));
    }
    async function transcribe(a) { try { await post(`assets/${a.id}/transcribe`); toast(t('files.transcribe_started'), 'ok'); filesReload(); } catch (e) { toast(errText(e), 'bad'); } }
    async function retry(a) { try { await post(`assets/${a.id}/retry`); toast(t('common.saved'), 'ok'); } catch (e) { toast(errText(e), 'bad'); } }
    async function rename(a) {
        const label = h('input.input', { value: a.label || '', placeholder: t('files.label') });
        const pos = h('input.input', { type: 'number', min: 0, max: 999, value: a.position ?? 0, dir: 'ltr' });
        const ok = await dialog({ title: t('files.rename'), size: 'narrow', body: h('div', { style: { display: 'grid', gap: '12px' } }, h('div.field', h('label', t('f.label')), label), h('div.field', h('label', t('f.sort')), pos)),
            footer: [{ label: t('common.cancel'), value: false }, { label: t('common.save'), kind: 'primary', value: true }] });
        if (!ok) return;
        try { await put(`assets/${a.id}`, { label: label.value, position: Number(pos.value) }); filesReload(); } catch (e) { toast(errText(e), 'bad'); }
    }
    async function removeAsset(a) {
        if (!(await confirm(t('files.delete_confirm'), { danger: true }))) return;
        try { await del(`assets/${a.id}`); filesReload(); } catch (e) { toast(errText(e), 'bad'); }
    }
    async function assetDialog(a) {
        let player = null;
        await dialog({ title: a.label || a.original_name, size: 'wide', onClose: () => player?.destroy(), body: (close) => {
            const box = h('div', loading());
            mount(box, () => api(`assets/${a.id}`), (d) => {
                const stage = h('div', { style: { borderRadius: '10px', overflow: 'hidden', background: '#000', marginBottom: '16px' } });
                if (d.media?.hls) createPlayer(stage, { src: d.media.hls, poster: d.media.poster, captions: d.media.captions }).then((p) => { player = p; stage.after(h('div', { style: { margin: '-8px 0 12px' } }, p.quality)); });
                return h('div',
                    d.media?.hls ? stage : null,
                    h('div.grid.g2',
                        h('div', h('h3', { style: { marginBottom: '8px' } }, t('files.technical')), h('dl.kv',
                            h('dt', t('files.original')), h('dd', d.original_name || '—'),
                            h('dt', t('files.duration')), h('dd.num', fmtDur(d.duration)),
                            h('dt', t('files.resolution')), h('dd.num', `${fmtRes(d)}${d.dar ? ` (${d.dar})` : ''}${d.fps ? ` · ${fmtNum(d.fps, { maximumFractionDigits: 2 })} ${t('files.fps')}` : ''}`),
                            h('dt', t('files.size')), h('dd.num', fmtBytes(d.size)),
                            h('dt', t('files.codecs')), h('dd.mono', d.codecs.join(', ') || '—'),
                            h('dt', t('files.attempts')), h('dd.num', fmtNum(d.attempts)),
                            h('dt', t('files.sha256')), h('dd.mono.small', { style: { wordBreak: 'break-all' } }, d.sha256 || '—'))),
                        h('div', h('h3', { style: { marginBottom: '8px' } }, t('files.transitions')), h('div.list', d.transitions.map((x) => h('div.list-item', badge('asset_state', x.to_state), h('span.small.muted', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }, title: x.reason || '' }, x.reason || ''), h('span.small.faint.num', fmtDateTime(x.at))))))),
                    d.transcript ? h('details', { style: { marginTop: '16px' } }, h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, t('files.transcript')), h('div.small', { style: { whiteSpace: 'pre-wrap', maxHeight: '260px', overflow: 'auto', marginTop: '8px', padding: '10px', background: 'var(--surface-2)', borderRadius: '8px', lineHeight: 1.9 } }, d.transcript)) : null,
                    d.jobs.length ? h('div', { style: { marginTop: '16px' } }, h('h3', { style: { marginBottom: '8px' } }, t('files.jobs')), h('div.tbl-wrap', h('table.tbl', h('tbody', d.jobs.map((j) => h('tr', h('td', opt('job_type', j.type)), h('td', badge('job_state', j.state)), h('td.small.num', `${fmtNum(j.attempts)}/${fmtNum(j.max_attempts)}`), h('td.small.mono', { style: { maxWidth: '360px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: j.error || '' }, j.error || ''))))))) : null);
            });
            void close;
            return box;
        } });
    }

    /* ───────── الوصول والمشاركة ───────── */
    function access() {
        const canShare = can('items', 'approve');
        const people = h('div');
        const shares = h('div');
        body.append(h('div.hint-box', { style: { marginBottom: '16px' } }, icon('lock'), h('div', t('item.access_now', { x: opt('access_level', it.access_level) }), ' — ', it.access_level === 'course' && it.course_code ? t('item.course_hint', { c: it.course_code }) : t('item.change_access'))),
            h('div.grid.g2',
                h('div.card', h('div.card-h', h('h2', t('item.people'))), h('div.card-b', h('p.small.muted', { style: { marginTop: 0 } }, t('item.people_hint')), people)),
                h('div.card', h('div.card-h', h('h2', t('item.shares')), canShare ? h('button.btn.sm.primary', { type: 'button', on: { click: newShare } }, icon('plus'), t('item.new_share')) : null), h('div.card-b', h('p.small.muted', { style: { marginTop: 0 } }, t('item.shares_hint')), shares))));
        let selected = [];
        const drawPeople = () => {
            const search = h('input.input', { type: 'search', placeholder: t('item.add_person'), disabled: !canEdit });
            const results = h('div.list');
            search.addEventListener('input', debounce(async () => {
                const q = search.value.trim();
                if (q.length < 2) return results.replaceChildren();
                const [r, dir] = await Promise.all([api('people-options', { query: { q } }), methods.ldap ? api('directory/search', { query: { q } }).catch(() => ({ rows: [] })) : { rows: [] }]);
                const row = (u, onPick, extra) => h('button.list-item', { type: 'button', style: { width: '100%', textAlign: 'start', background: 'none', border: 0, cursor: 'pointer' }, on: { click: onPick } }, icon('plus'), h('span', u.name), h('span.small.muted.mono', u.email), extra);
                const local = r.rows.filter((u) => !selected.some((s) => s.id === u.id));
                const fromDir = dir.rows.filter((d) => !local.some((u) => u.email === d.email) && !selected.some((s) => s.email === d.email));
                results.replaceChildren(...local.map((u) => row(u, () => { selected.push(u); savePeople(); })),
                    ...(fromDir.length ? [h('div.small.faint', { style: { padding: '6px 4px' } }, t('item.from_directory')), ...fromDir.map((d) => row(d, async () => {
                        try { const u = await post('directory/provision', { email: d.email }); selected.push(u); toast(t('item.directory_added'), 'ok'); savePeople(); } catch (e) { toast(errText(e), 'bad'); }
                    }, d.department ? h('span.small.faint', d.department) : null))] : []));
            }, 250));
            clear(people, h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' } }, selected.length ? selected.map((u) => h('span.chip', u.name, canEdit ? h('button.icon-btn', { type: 'button', style: { width: '20px', height: '20px' }, 'aria-label': t('common.remove'), on: { click: () => { selected = selected.filter((x) => x.id !== u.id); savePeople(); } } }, icon('x')) : null)) : h('span.small.faint', t('common.none'))),
                canEdit ? search : null, results);
        };
        const savePeople = async () => { try { await put(`items/${id}/people`, { user_ids: selected.map((u) => u.id) }); drawPeople(); toast(t('common.saved'), 'ok'); } catch (e) { toast(errText(e), 'bad'); } };
        mount(people, () => api(`items/${id}/people`), (r) => { selected = r.rows; setTimeout(drawPeople); return h('div'); });
        const loadShares = () => mount(shares, () => api(`items/${id}/shares`), (r) => (r.rows.length ? h('div.list', r.rows.map((s) => {
            const expired = new Date(s.expires_at) <= new Date();
            return h('div.list-item', icon('link'), h('div', { style: { flex: 1, minWidth: 0 } }, h('div', s.label || `#${s.id}`), h('div.small.muted', `${t('f.expires')}: ${fmtDateTime(s.expires_at)} · ${t('item.uses')}: ${fmtNum(s.uses)}`)),
                s.revoked ? h('span.badge', t('item.revoked')) : expired ? h('span.badge', t('item.expired')) : canShare ? h('button.btn.xs.danger', { type: 'button', on: { click: async () => { if (await confirm(t('item.revoke'))) { await del(`shares/${s.id}`); loadShares(); } } } }, t('item.revoke')) : null);
        })) : empty(t('item.no_shares'))));
        loadShares();
        async function newShare() {
            const label = h('input.input', { placeholder: t('item.share_label') });
            const exp = h('input.input', { type: 'datetime-local', dir: 'ltr', value: toLocalInput(new Date(Date.now() + 7 * 86400_000).toISOString()) });
            const r = await dialog({ title: t('item.new_share'), size: 'narrow', body: h('div', { style: { display: 'grid', gap: '12px' } }, h('div.field', h('label', t('f.label')), label), h('div.field', h('label', t('f.expires')), exp)), footer: [
                { label: t('common.cancel'), value: null },
                { label: t('common.create'), kind: 'primary', onClick: async (close) => { try { close(await post(`items/${id}/shares`, { label: label.value, expires_at: fromLocalInput(exp.value) })); } catch (e) { toast(errText(e), 'bad'); } } }] });
            if (!r) return;
            loadShares();
            await dialog({ title: t('item.new_share'), size: 'narrow', body: h('div', h('p.muted', t('item.share_created')), h('div.mono.small', { style: { wordBreak: 'break-all', padding: '10px', background: 'var(--surface-2)', borderRadius: '8px', margin: '10px 0' } }, r.url), h('button.btn.sm', { type: 'button', on: { click: () => copy(r.url) } }, icon('copy'), t('common.copy'))) });
        }
    }

    /* ───────── السجل ───────── */
    function history() {
        mount(body, () => api(`items/${id}/history`), (r) => h('div.card', r.rows.length ? h('div.tbl-wrap', h('table.tbl', h('thead', h('tr', h('th', t('audit.when')), h('th', t('audit.actor')), h('th', t('audit.action')), h('th', t('audit.changes')))),
            h('tbody', r.rows.map((x) => {
                const parse = (s) => { try { return JSON.parse(s || 'null') || {}; } catch { return {}; } };
                const b = parse(x.before), a = parse(x.after);
                const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]) && k !== 'updated_at');
                return h('tr', h('td.small.num', { title: fmtDateTime(x.at) }, fmtAgo(x.at)), h('td', x.actor || '—'), h('td.mono.small', x.action),
                    h('td.small', keys.slice(0, 6).map((k) => h('div', h('span.muted', `${k}: `), h('span', { style: { color: 'var(--bad)', textDecoration: 'line-through' } }, short(b[k])), ' → ', h('span', { style: { color: 'var(--ok)' } }, short(a[k]))))));
            })))) : empty(t('item.no_history'))));
    }
}

const short = (v) => { const s = v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v); return s.length > 60 ? `${s.slice(0, 60)}…` : s; };
const loading = () => h('div.state', h('div.spinner'));

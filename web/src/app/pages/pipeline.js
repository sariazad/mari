// مرئي — مسار المعالجة: كل الملفات بمرحلتها وتقدّم كل جودة لحظياً، وإعادة معالجة الفاشلة.
import { h, icon, debounce } from '../../core/dom.js';
import { t, fmtNum, fmtAgo, pick, opt } from '../../core/i18n.js';
import { api, post } from '../../core/api.js';
import { badge, toast, errText, confirm } from '../../core/ui.js';
import { fmtDur, fmtRes } from '../../core/media.js';
import { dataTable } from '../components/table.js';
import { pageHead } from '../main.js';

const TABS = ['active', 'failed', 'ready', 'all'];

export default async function pipeline({ root, params, can, ws, navigate }) {
    const tab = TABS.includes(params[0]) ? params[0] : 'active';
    const counts = h('div.kpis');
    const retryBtn = tab === 'failed' && can('pipeline', 'update') ? h('button.btn', { type: 'button', on: { click: retryAll } }, icon('refresh'), t('pipe.retry_all')) : null;
    const tbl = dataTable({
        fetch: (p) => api('pipeline', { query: { ...p, state: tab === 'all' ? undefined : tab } }),
        search: false,
        onData: (r) => drawCounts(r),
        columns: [
            { key: 'title', label: t('pipe.file'), render: (a) => h('div', h('div.cell-main', pick(a, 'title')), h('div.cell-sub', [a.label || a.original_name, fmtDur(a.duration), fmtRes(a)].filter((x) => x && x !== '—').join(' · '))) },
            { key: 'state', label: t('pipe.stage'), render: (a) => h('div', badge('asset_state', a.state), a.attempts ? h('span.small.faint', { style: { marginInlineStart: '6px' } }, `×${fmtNum(a.attempts + 1)}`) : null) },
            { key: 'renditions', label: t('pipe.progress'), render: (a) => (a.state === 'failed' ? h('div.small.mono', { style: { color: 'var(--bad)', maxWidth: '380px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: a.failure_reason || '' }, a.failure_reason || '')
                : h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } }, (a.renditions || []).map((r) => h(`span.badge${r.state === 'done' ? '.ok' : r.state === 'failed' ? '.bad' : r.state === 'processing' ? '.info' : ''}`, `${r.height}p${r.state === 'processing' && r.progress != null ? ` ${Math.round(r.progress)}%` : ''}`)))) },
            { key: 'updated_at', label: t('pipe.updated'), render: (a) => h('span.small', fmtAgo(a.updated_at)) },
        ],
        rowClick: (a) => navigate(`/app/items/${a.item_id}/files`),
        actions: (a) => [a.state === 'failed' && can('pipeline', 'update') ? h('button.btn.xs', { type: 'button', on: { click: async () => { try { await post(`assets/${a.id}/retry`); tbl.reload(); } catch (e) { toast(errText(e), 'bad'); } } } }, icon('refresh'), t('files.retry')) : null],
        emptyTitle: t('pipe.empty'),
    });
    root.append(pageHead(t('nav.pipeline'), t('pipe.subtitle'), [retryBtn]), counts,
        h('nav.tabs', TABS.map((k) => h('a', { href: `/app/pipeline/${k}`, class: k === tab ? 'active' : '' }, t(`pipe.tab_${k}`)))), tbl.el);

    function drawCounts(r) {
        const c = r.counts || {};
        const active = ['uploaded', 'probing', 'transcoding', 'packaging', 'enriching'].reduce((s, k) => s + (c[k] || 0), 0);
        const kpi = (ic, v, l, s) => h('div.card.kpi', h('div.kpi-ico', icon(ic)), h('div', h('div.kpi-v', fmtNum(v)), h('div.kpi-l', l), s ? h('div.kpi-s', s) : null));
        counts.replaceChildren(
            kpi('cpu', active, t('pipe.tab_active'), t('dash.queue', { q: fmtNum(r.queue?.queued || 0), r: fmtNum(r.queue?.running || 0) })),
            kpi('check-circle', c.ready || 0, opt('asset_state', 'ready')),
            kpi('alert', c.failed || 0, opt('asset_state', 'failed')));
    }
    async function retryAll() {
        if (!(await confirm(t('pipe.retry_all')))) return;
        let n = 0;
        for (const a of tbl.rows().filter((x) => x.state === 'failed')) { try { await post(`assets/${a.id}/retry`); n++; } catch { /* تجاوز */ } }
        toast(t('pipe.retried', { n: fmtNum(n) }), 'ok');
        tbl.reload();
    }
    const reload = debounce(() => tbl.reload(), 1200);
    const off = ws.on('asset', reload);
    return () => off();
}

// مرئي — لوحة التحكم: حجم الأرشيف ونسبة الرقمنة، مسار المعالجة لحظياً، والرفع اليومي.
import { h, icon, clear } from '../../core/dom.js';
import { t, fmtNum, fmtAgo, fmtShortDate, pick, opt } from '../../core/i18n.js';
import { api } from '../../core/api.js';
import { badge, progress, mount, empty } from '../../core/ui.js';
import { barChart, donut } from '../../core/charts.js';
import { fmtBytes } from '../../core/media.js';
import { pageHead } from '../main.js';
import { ASSET_STATES } from '../../../../shared/resources.js';

const STATE_COLOR = { uploaded: 'var(--faint)', probing: 'var(--s2)', transcoding: 'var(--s1)', packaging: 'var(--s3)', enriching: 'var(--s4)', ready: 'var(--ok)', failed: 'var(--bad)' };

export default async function dashboard({ root, ws, can, me }) {
    const body = h('div');
    root.append(pageHead(t('dash.title'), t('dash.subtitle', { name: me.name.split(' ')[0] }), [
        can('pipeline') ? h('a.btn', { href: '/app/pipeline' }, icon('cpu'), t('nav.pipeline')) : null,
        can('items', 'create') ? h('a.btn.primary', { href: '/app/items?new=1' }, icon('plus'), t('dash.new_item')) : null,
    ]), body);
    const refresh = () => api('dashboard').then((d) => clear(body, render(d))).catch(() => {});
    await mount(body, () => api('dashboard'), render);
    let pending = null;
    const off = ws.on('asset', () => { clearTimeout(pending); pending = setTimeout(refresh, 1500); });
    const timer = setInterval(refresh, 60_000);
    return () => { off(); clearInterval(timer); clearTimeout(pending); };
}

function render(d) {
    const kpi = (ic, v, l, s, accent, href) => h(href ? 'a.card.kpi' : `div.card.kpi${accent ? '.accent' : ''}`, href ? { href, style: { color: 'inherit', textDecoration: 'none' } } : {}, h('div.kpi-ico', icon(ic)), h('div', h('div.kpi-v', v), h('div.kpi-l', l), s ? h('div.kpi-s', s) : null));
    const it = d.items;
    // سلسلة 30 يوماً كاملة (الأيام بلا رفع = صفر)
    const byDay = new Map(d.ingest_by_day.map((x) => [x.d, x.n]));
    const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86400_000).toISOString().slice(0, 10));
    const states = ASSET_STATES.map((s) => ({ label: opt('asset_state', s), value: d.states[s] || 0, color: STATE_COLOR[s] })).filter((x) => x.value);
    return h('div',
        h('div.kpis',
            kpi('film', fmtNum(it.total), t('dash.items'), `${t('dash.live')}: ${fmtNum(it.live || 0)} · ${t('dash.no_files')}: ${fmtNum(it.no_files || 0)}`, false, '/app/items'),
            kpi('clock', fmtNum(d.hours), t('dash.hours'), null, true),
            kpi('check-circle', fmtNum(it.review || 0), t('dash.review'), null, false, '/app/items?f_workflow=in_review'),
            kpi('cpu', fmtNum(d.in_flight), t('dash.in_flight'), t('dash.queue', { q: fmtNum(d.queue.queued || 0), r: fmtNum(d.queue.running || 0) }), false, (d.states.failed ? '/app/pipeline/failed' : '/app/pipeline')),
            kpi('hard-drive', fmtBytes(d.storage_bytes), t('dash.storage'), d.states.failed ? `${t('dash.failed')}: ${fmtNum(d.states.failed)}` : null)),
        h('div.grid.g-main',
            h('div.card', h('div.card-h', h('h2', t('dash.ingest')), h('span.small.muted', t('dash.last_30'))),
                h('div.card-b', barChart({ labels: days.map((x) => fmtShortDate(`${x}T12:00:00Z`)), series: [{ name: t('items.files'), values: days.map((x) => byDay.get(x) || 0) }], ariaLabel: t('dash.ingest') }))),
            h('div.card', h('div.card-h', h('h2', t('dash.states'))), h('div.card-b', states.length ? donut(states, { center: fmtNum(states.reduce((a, b) => a + b.value, 0)) }) : empty(t('common.empty'))))),
        h('div.grid.g2', { style: { marginTop: '16px' } },
            h('div.card', h('div.card-h', h('h2', t('dash.digitization'))),
                h('div.list', d.collections.length ? d.collections.map((c) => {
                    const pct = c.items ? ((c.digitized || 0) / c.items) * 100 : 0;
                    return h('div.list-item', { style: { display: 'block' } },
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } }, h('b', pick(c, 'name')), h('span.small.muted.num', `${Math.round(pct)}%`)),
                        h('div', { style: { margin: '6px 0 2px' } }, progress(pct, { warnAt: 101, badAt: 1000 })),
                        h('div.small.faint', t('dash.digitized', { d: fmtNum(c.digitized || 0), n: fmtNum(c.items) })));
                }) : [empty(t('common.empty'))])),
            h('div.card', h('div.card-h', h('h2', t('dash.recent')), h('a.small', { href: '/app/pipeline/all' }, t('common.view_all'))),
                h('div', d.recent.length ? d.recent.map((r) => h('a.feed-item', { href: `/app/items/${r.item_id}/files`, style: { color: 'inherit', textDecoration: 'none' } },
                    h('div', { style: { flex: 1, minWidth: 0 } }, h('div', { style: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, pick(r, 'title')),
                        h('div.small.muted', [r.label, r.to_state === 'failed' && r.reason ? String(r.reason).slice(0, 80) : null].filter(Boolean).join(' · '))),
                    badge('asset_state', r.to_state), h('span.small.faint', { style: { minWidth: '70px', textAlign: 'end' } }, fmtAgo(r.at)))) : [empty(t('dash.no_activity'))]))));
}

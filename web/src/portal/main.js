// مرئي — البوابة العامة: الرئيسية، المجموعات، البحث العربي، وصفحة المشاهدة (HLS متكيّف).
// الوصول يقرره الخادم: عام للجميع، «منسوبو الجامعة» بعد الدخول، المقرر والأشخاص المحددون، وروابط المشاركة.
import '../core/style.css';
import './portal.css';
import './page.css';
import { h, icon, clear } from '../core/dom.js';
import { t, setLang, getLang, onLang, pick, fmtNum, fmtDate } from '../core/i18n.js';
import { api } from '../core/api.js';
import { loadBranding, getBranding, setTheme, getTheme } from '../core/theme.js';
import { loading, toast, copy, badge } from '../core/ui.js';
import { fmtDur } from '../core/media.js';
import { createPlayer } from '../core/player.js';
import { renderChannel, renderHome, applyPageTheme } from './page.js';

// design_preview: الصفحة داخل مصمم لوحة التحكم — تستقبل التصميم غير المحفوظ وتعيد الرسم فوراً دون تنقل.
const PREVIEW = new URLSearchParams(location.search).has('design_preview');
const state = { session: { name: null }, cleanup: null, override: null, redraw: null, anim: null };

async function boot() {
    await loadBranding();
    state.session = await api('/api/public/session').catch(() => ({ name: null }));
    window.addEventListener('popstate', route);
    if (PREVIEW) {
        addEventListener('message', (e) => {
            if (e.origin !== location.origin || e.source !== window.parent) return;
            if (e.data?.type === 'mr-design') { state.override = e.data.design; state.redraw?.(); }
            if (e.data?.type === 'mr-replay') { window.scrollTo(0, 0); state.anim?.replay(); }
        });
        document.addEventListener('click', (e) => { if (e.target.closest('a[href], form button[type=submit]')) e.preventDefault(); }, true);
        document.addEventListener('submit', (e) => e.preventDefault(), true);
    }
    document.addEventListener('click', (e) => {
        const a = e.target.closest('a[href]');
        if (!a || e.ctrlKey || e.metaKey || e.shiftKey || a.target === '_blank') return;
        const href = a.getAttribute('href');
        if (!/^\/(?:$|c\/|v\/|search)/.test(href)) return;
        e.preventDefault();
        go(href);
    });
    onLang(() => render());
    render();
    if (PREVIEW) window.parent?.postMessage({ type: 'mr-preview-ready' }, location.origin);
}
export function go(path) { history.pushState({}, '', path); route(); }

function render() {
    const b = getBranding();
    const q = new URLSearchParams(location.search).get('q') || '';
    const search = h('input', { type: 'search', name: 'q', value: location.pathname === '/search' ? q : '', placeholder: t('portal.search'), 'aria-label': t('portal.search'), autocomplete: 'off' });
    const s = state.session;
    const top = h('header.p-top', h('div.p-top-in',
        h('a.p-brand', { href: '/' }, h('div.brand-logo', b.logo ? h('img', { src: b.logo, alt: '' }) : icon('film')), h('div', h('b', pick(b, 'name')), h('small', pick(b, 'tagline')))),
        h('form.p-search', { role: 'search', on: { submit: (e) => { e.preventDefault(); const v = search.value.trim(); if (v) go(`/search?q=${encodeURIComponent(v)}`); } } }, icon('search'), search),
        h('div.p-acts',
            h('button.icon-btn', { type: 'button', 'aria-label': t('top.lang'), on: { click: () => setLang(getLang() === 'ar' ? 'en' : 'ar') } }, t('common.other_lang')),
            h('button.icon-btn', { type: 'button', 'aria-label': t('top.theme'), on: { click: () => { setTheme(getTheme() === 'dark' ? 'light' : 'dark'); render(); } } }, icon(getTheme() === 'dark' ? 'sun' : 'moon')),
            s.name ? (s.staff ? h('a.btn.sm', { href: '/app' }, icon('grid'), h('span.uname', t('portal.dashboard'))) : h('button.btn.sm', { type: 'button', on: { click: logout }, title: t('top.logout') }, icon('user'), h('span.uname', s.name)))
                : h('a.btn.sm', { href: `/login?next=${encodeURIComponent(location.pathname + location.search)}` }, icon('log-in'), t('portal.sign_in')))));
    const main = h('main.p-main', { id: 'main', tabindex: '-1' });
    clear(document.getElementById('root'), h('a.skip', { href: '#main' }, t('common.skip')), top, main, h('footer.p-foot', `${pick(b, 'name')} · ${t('portal.footer')}`, ' · ', h('a', { href: '/docs' }, 'API')),
        PREVIEW ? h('div.pg-preview-bar', icon('eye'), t('design.live_preview')) : null);
    route();
}
async function logout() { await api('auth/logout', { method: 'POST', body: {} }).catch(() => {}); location.reload(); }

async function route() {
    const main = document.getElementById('main');
    if (!main) return;
    state.cleanup?.();
    state.cleanup = null;
    state.redraw = null;
    state.anim = null;
    const p = location.pathname.replace(/\/+$/, '') || '/';
    const q = Object.fromEntries(new URLSearchParams(location.search));
    clear(main, loading());
    let m;
    try {
        if (p === '/') await home(main, q);
        else if ((m = p.match(/^\/c\/([a-z0-9-]+)$/))) await collection(main, m[1], q);
        else if ((m = p.match(/^\/v\/([a-z0-9]+)$/))) await watch(main, m[1]);
        else if (p === '/search') await results(main, q.q || '');
        else clear(main, notice('alert', t('portal.not_found')));
    } catch (e) {
        clear(main, e.status === 401 ? notice('lock', t('portal.need_login'), h('a.btn.primary', { href: `/login?next=${encodeURIComponent(location.pathname)}` }, icon('log-in'), t('portal.sign_in')))
            : e.status === 403 ? notice('lock', t('portal.forbidden')) : e.status === 404 ? notice('alert', t('portal.not_found')) : notice('alert', t('errors.network')));
    }
    window.scrollTo(0, 0);
}
const setTitle = (s) => { document.title = s ? `${s} — ${pick(getBranding(), 'name')}` : pick(getBranding(), 'name'); };
const notice = (ic, text, action) => h('div.p-empty', icon(ic), h('div', { style: { fontSize: '16px' } }, text), action ? h('div', { style: { marginTop: '16px' } }, action) : null);

function card(i) {
    return h('a.p-card', { href: `/v/${i.uid}` },
        h('div.p-thumb', i.poster ? h('img', { src: i.poster, alt: '', loading: 'lazy' }) : icon('film'), i.duration ? h('span.p-dur', fmtDur(i.duration)) : null),
        h('h3', pick(i, 'title')),
        h('div.small', [pick(i, 'collection'), i.catalog_number].filter(Boolean).join(' · ')));
}
/** شبكة مع «عرض المزيد» */
function pagedGrid(first, fetchPage) {
    const grid = h('div.p-grid', first.rows.map(card));
    let page = first.page || 1;
    const more = h('button.btn', { type: 'button', on: { click: async () => {
        more.disabled = true;
        const r = await fetchPage(page + 1);
        page = r.page;
        grid.append(...r.rows.map(card));
        more.disabled = false;
        more.style.display = page * r.size < r.total ? '' : 'none';
    } } }, t('portal.load_more'));
    more.style.display = page * first.size < first.total ? '' : 'none';
    return h('div', first.rows.length ? grid : notice('film', t('portal.empty')), h('div', { style: { textAlign: 'center', marginTop: '22px' } }, more));
}

/** يرسم صفحة مصممة ويحفظ طريقة إعادة رسمها (للمعاينة الحية)، مع تنظيف المظهر والحركة عند المغادرة. */
function designed(draw, themeOf) {
    let undoTheme = () => {};
    const paint = () => {
        state.anim?.stop();
        undoTheme();
        const r = draw(state.override);
        undoTheme = applyPageTheme(themeOf(state.override));
        state.anim = r;
    };
    paint();
    state.redraw = paint;
    state.cleanup = () => { state.anim?.stop(); undoTheme(); };
}

async function home(main, q) {
    const d = await api('/api/public/home');
    setTitle('');
    const notice = q.share === 'expired' ? h('div.hint-box.warn', icon('alert'), t('portal.share_expired')) : null;
    designed((o) => renderHome(main, d, o || d.design, { go, branding: getBranding(), notice }), (o) => (o || d.design).theme);
}

async function collection(main, slug, q) {
    const fetchPage = (page) => api(`/api/public/collections/${slug}`, { query: { q: q.q, page } });
    const first = await fetchPage(1);
    setTitle(pick(first.collection, 'name'));
    designed((o) => renderChannel(main, first, o || first.design, { go, slug, q: q.q || '', fetchPage }), (o) => (o || first.design).theme);
}

async function results(main, q) {
    setTitle(q);
    if (!q.trim()) return clear(main, notice('search', t('portal.search')));
    const first = await api('/api/public/search', { query: { q } });
    clear(main, h('div.p-sec', h('h1', t('portal.results', { q })), h('span.muted.small', t('portal.results_n', { n: fmtNum(first.total) }))),
        first.rows.length ? pagedGrid(first, (page) => api('/api/public/search', { query: { q, page } })) : notice('search', t('portal.no_results')));
}

async function watch(main, uid) {
    const d = await api(`/api/public/items/${uid}`);
    setTitle(pick(d, 'title'));
    const undoTheme = applyPageTheme(d.collection.theme);
    const stage = h('div.p-player');
    let player = null;
    let current = 0;
    const qualityBox = h('div');
    const play = async (i) => {
        current = i;
        player?.destroy();
        const part = d.parts[i];
        partsBox.querySelectorAll('.p-part').forEach((el, k) => el.classList.toggle('on', k === i));
        player = await createPlayer(stage, { src: part.media.hls, poster: part.media.poster, captions: part.media.captions, onError: () => toast(t('portal.player_error'), 'bad') });
        qualityBox.replaceChildren(h('label.small.muted', { style: { display: 'inline-flex', gap: '8px', alignItems: 'center' } }, t('portal.quality'), player.quality));
    };
    const partsBox = h('div.p-parts', d.parts.length > 1 ? d.parts.map((p, i) => h('button.p-part', { type: 'button', on: { click: () => play(i).then(() => player.video.play().catch(() => {})) } },
        h('div.p-thumb', p.media.poster ? h('img', { src: p.media.poster, alt: '', loading: 'lazy' }) : icon('film'), p.duration ? h('span.p-dur', fmtDur(p.duration)) : null),
        h('div', h('b', p.label || t('files.part', { n: fmtNum(i + 1) }))))) : []);
    const fields = [
        [t('portal.collection'), h('a', { href: `/c/${d.collection.slug}` }, pick(d.collection, 'name'))],
        d.catalog_number ? [t('portal.catalog'), h('span.mono', d.catalog_number)] : null,
        d.published_at ? [t('portal.published'), fmtDate(d.published_at)] : null,
        ...d.fields.map((f) => [pick(f, 'label'), f.type === 'bool' ? t(f.value ? 'common.yes' : 'common.no') : String(f.value)]),
    ].filter(Boolean);
    clear(main,
        d.workflow !== 'published' ? h('div.hint-box.warn', { style: { marginBottom: '16px' } }, icon('eye'), t('portal.preview_mode', { x: badge('workflow', d.workflow).textContent })) : null,
        h('div.p-watch',
            h('div',
                d.parts.length ? stage : h('div.p-player', h('div.p-player-ph', h('div', icon(d.processing ? 'clock' : 'film'), h('div', d.processing ? t('portal.processing') : t('portal.no_video'))))),
                h('h1.p-title', pick(d, 'title')),
                h('div.p-meta', h('a', { href: `/c/${d.collection.slug}` }, pick(d.collection, 'name')), d.catalog_number ? h('span.mono', d.catalog_number) : null, d.parts.length ? qualityBox : null,
                    h('span', { style: { marginInlineStart: 'auto', display: 'flex', gap: '6px' } },
                        h('button.btn.sm', { type: 'button', on: { click: () => copy(location.origin + location.pathname) } }, icon('link'), t('portal.copy_link')),
                        d.can_edit && d.item_id ? h('a.btn.sm', { href: `/app/items/${d.item_id}` }, icon('edit'), t('portal.edit')) : null)),
                pick(d, 'description') ? h('div.card', { style: { marginTop: '18px' } }, h('div.card-b.p-desc', pick(d, 'description'))) : null),
            h('aside', { style: { display: 'grid', gap: '16px' } },
                d.parts.length > 1 ? h('div', h('h3', { style: { marginBottom: '10px' } }, t('portal.parts')), partsBox) : null,
                h('div.card', h('div.card-h', h('h2', t('portal.about'))), h('div.card-b', h('dl.kv', fields.flatMap(([k, v]) => [h('dt', k), h('dd', v)])))))));
    state.cleanup = () => { player?.destroy(); undoTheme(); };
    if (d.parts.length) await play(current);
}

boot();

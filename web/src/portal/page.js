// مرئي — عرض الصفحات المصممة في البوابة: صفحة القناة والصفحة الرئيسية حسب تصميمها (shared/page-design.js).
// نفس الدالة تعرض الصفحة الحقيقية والمعاينة الحية داخل المصمم، فما يراه المشرف هو ما يراه الزائر.
import { h, icon, clear } from '../core/dom.js';
import { t, pick, fmtNum, fmtDate } from '../core/i18n.js';
import { fmtDur } from '../core/media.js';
import { normalizeDesign } from '../../../shared/page-design.js';

/* ───────── المظهر على مستوى الصفحة ───────── */
const THEME_PROPS = ['--primary', '--accent', '--radius', '--font'];
/** يطبّق ألوان القناة ووضعها وخطها على الصفحة كلها، ويعيد دالة الاسترجاع. */
export function applyPageTheme(theme) {
    const root = document.documentElement;
    const prev = { props: THEME_PROPS.map((p) => [p, root.style.getPropertyValue(p)]), mode: root.dataset.theme, body: document.body.style.background };
    if (!theme) return () => {};
    if (theme.primary) root.style.setProperty('--primary', theme.primary);
    if (theme.accent) root.style.setProperty('--accent', theme.accent);
    if (theme.radius >= 0) root.style.setProperty('--radius', `${theme.radius}px`);
    if (theme.font && theme.font !== 'inherit') root.style.setProperty('--font', `'${theme.font}', 'IBM Plex Sans Arabic', Tahoma, system-ui, sans-serif`);
    if (theme.mode === 'light' || theme.mode === 'dark') root.dataset.theme = theme.mode;
    document.body.style.background = theme.tint ? `color-mix(in srgb, var(--primary) ${theme.tint}%, var(--bg))` : '';
    return () => {
        for (const [p, v] of prev.props) { if (v) root.style.setProperty(p, v); else root.style.removeProperty(p); }
        if (prev.mode) root.dataset.theme = prev.mode;
        document.body.style.background = prev.body;
    };
}

const PATTERN = {
    dots: ['radial-gradient(rgba(255,255,255,.13) 1.2px, transparent 1.5px)', '22px 22px'],
    grid: ['linear-gradient(rgba(255,255,255,.09) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.09) 1px, transparent 1px)', '28px 28px, 28px 28px'],
    diagonal: ['repeating-linear-gradient(45deg, rgba(255,255,255,.08) 0 2px, transparent 2px 14px)', 'auto'],
    waves: ['url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2780%27 height=%2724%27%3E%3Cpath d=%27M0 12 Q20 0 40 12 T80 12%27 fill=%27none%27 stroke=%27white%27 stroke-opacity=%27.16%27 stroke-width=%272%27/%3E%3C/svg%3E")', '80px 24px'],
};
/** خلفية الغلاف: لون الهوية، لون، تدرج، نقش، أو صورة (والغلاف يحل محل اللون في التخطيطين العريضين). */
function heroBackground(d) {
    const bg = d.background;
    const coverAsBg = d.hero.cover && ['banner', 'center'].includes(d.layout) && bg.kind !== 'image';
    const img = bg.kind === 'image' && bg.image ? bg.image : coverAsBg ? d.hero.cover : null;
    if (img) return { style: { backgroundImage: `url("${img}")`, backgroundSize: 'cover', backgroundPosition: 'center' }, image: true };
    const brand = 'radial-gradient(circle at 85% 20%, color-mix(in srgb, var(--accent) 38%, transparent), transparent 42%), linear-gradient(135deg, var(--sidebar), var(--primary))';
    const grad = `linear-gradient(${bg.angle}deg, ${bg.color1}, ${bg.color2})`;
    const base = bg.kind === 'solid' ? bg.color1 : bg.kind === 'gradient' || bg.kind === 'pattern' ? grad : brand;
    const withPattern = bg.kind === 'pattern' || bg.kind === 'brand';
    const [pi, ps] = PATTERN[bg.pattern] || PATTERN.dots;
    return { style: { backgroundImage: withPattern ? `${pi}, ${base}` : base, backgroundSize: withPattern ? `${ps}, ${bg.animated ? '200% 200%' : 'auto'}` : bg.animated ? '200% 200%' : 'auto', backgroundColor: bg.kind === 'solid' ? bg.color1 : null }, image: false };
}

/** الغلاف: التخطيط (عريض/منقسم/وسط/بسيط) والارتفاع والمحاذاة والشعار والعنوان والوصف والعدّاد والبحث. */
function hero(d, { title, tagline, chips = [], search, crumbs }) {
    const bg = heroBackground(d);
    const minimal = d.layout === 'minimal';
    const text = h('div.pg-hero-text',
        crumbs || null,
        d.hero.logo ? h('img.pg-logo', { src: d.hero.logo, alt: '' }) : null,
        h('h1.pg-title', title),
        tagline ? h('p.pg-tagline', tagline) : null,
        chips.length ? h('div.pg-chips', chips.map((c) => h('span.pg-chip', c))) : null,
        search || null);
    const media = d.layout === 'split' ? h('div.pg-hero-media', d.hero.cover ? h('img', { src: d.hero.cover, alt: '' }) : h('div.pg-hero-ph', icon('film'))) : null;
    return h('section.pg-hero', { class: `l-${d.layout} h-${d.hero.height} a-${d.hero.align} ${d.background.animated ? 'anim' : ''} ${bg.image ? 'has-img' : ''} rv` },
        minimal ? null : h('div.pg-hero-bg', { style: bg.style }),
        minimal || !bg.image ? null : h('div.pg-hero-ov', { style: { background: `rgba(0,0,0,${d.background.overlay / 100})` } }),
        h('div.pg-hero-in', text, media));
}

/* ───────── البطاقات ───────── */
export function card(i, c) {
    const meta = [c.show_channel ? pick(i, 'collection') : null, c.show_catalog ? i.catalog_number : null, c.show_date && i.published_at ? fmtDate(i.published_at, { hijri: false }) : null].filter(Boolean).join(' · ');
    const thumb = h('div.pg-thumb', i.poster ? h('img', { src: i.poster, alt: '', loading: 'lazy' }) : icon('film'), c.show_duration && i.duration ? h('span.p-dur', fmtDur(i.duration)) : null, h('span.pg-play', icon('play')));
    return h('a.pg-card.rv', { href: `/v/${i.uid}` }, thumb, h('div.pg-card-b', h('h3', pick(i, 'title')), meta ? h('div.small', meta) : null));
}
export function grid(rows, c) {
    return h('div.pg-grid', { class: `s-${c.style} hv-${c.hover}${c.columns ? ' fixed' : ''}`, style: { '--cols': c.columns || null, '--ratio': c.ratio, '--lines': c.title_lines } }, rows.map((i) => card(i, c)));
}
/** شبكة مع «عرض المزيد» */
function pagedGrid(first, c, fetchPage, onAppend) {
    const g = grid(first.rows, c);
    let page = first.page || 1;
    const more = h('button.btn', { type: 'button', on: { click: async () => {
        more.disabled = true;
        const r = await fetchPage(page + 1);
        page = r.page;
        const add = r.rows.map((i) => card(i, c));
        g.append(...add);
        onAppend?.(add);
        more.disabled = false;
        more.style.display = page * r.size < r.total ? '' : 'none';
    } } }, t('portal.load_more'));
    more.style.display = page * first.size < first.total ? '' : 'none';
    return h('div', first.rows.length ? g : h('div.p-empty', icon('film'), h('div', t('portal.empty'))), h('div', { style: { textAlign: 'center', marginTop: '22px' } }, more));
}

/* ───────── الأقسام المشتركة ───────── */
const secHead = (title, extra) => h('div.p-sec', h('h2', title), extra || null);
function featuredSec(d, f) {
    if (!f) return null;
    return h('section.pg-sec.pg-featured.rv',
        h('a.pg-feat-media', { href: `/v/${f.uid}` }, f.poster ? h('img', { src: f.poster, alt: '' }) : h('div.pg-hero-ph', icon('film')), h('span.pg-play.big', icon('play')), f.duration ? h('span.p-dur', fmtDur(f.duration)) : null),
        h('div.pg-feat-b',
            h('span.pg-badge', icon('star'), pick(d.featured, 'title') || t('portal.featured')),
            h('h2', pick(f, 'title')),
            pick(f, 'description') ? h('p.pg-clamp', pick(f, 'description')) : null,
            h('div.small.muted', [pick(f, 'collection'), f.catalog_number].filter(Boolean).join(' · ')),
            h('a.btn.primary', { href: `/v/${f.uid}` }, icon('play'), t('portal.watch'))));
}
function customSec(d) {
    const c = d.custom;
    const title = pick(c, 'title');
    const body = pick(c, 'body');
    if (!title && !body) return null;
    const btn = pick(c, 'button');
    const ext = /^https?:/i.test(c.url);
    return h('section.pg-sec.pg-custom.rv', title ? h('h2', title) : null, body ? h('div.pg-custom-body', body) : null,
        btn && c.url ? h('a.btn.primary', { href: c.url, target: ext ? '_blank' : null, rel: ext ? 'noopener' : null }, btn, ext ? icon('link') : null) : null);
}

/* ───────── الحركة ───────── */
/** يُظهر العناصر عند وصولها للشاشة، ويحرّك خلفية الغلاف بالتمرير. يعيد دالة الإيقاف. */
export function animate(root, d) {
    const reveal = d.motion.reveal;
    root.dataset.reveal = reveal;
    let io = null;
    const observe = (els) => { if (io) els.forEach((el) => io.observe(el)); else els.forEach((el) => el.classList.add('in')); };
    if (reveal !== 'none' && 'IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -40px 0px' });
    }
    observe([...root.querySelectorAll('.rv')]);
    const bg = root.querySelector('.pg-hero-bg');
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (bg) bg.style.transform = `translate3d(0, ${Math.min(window.scrollY, 600) * 0.3}px, 0)`; }); };
    if (d.motion.parallax && bg) addEventListener('scroll', onScroll, { passive: true });
    return { observe, replay: () => { root.querySelectorAll('.rv').forEach((el) => el.classList.remove('in')); requestAnimationFrame(() => observe([...root.querySelectorAll('.rv')])); }, stop: () => { io?.disconnect(); removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); } };
}

/* ───────── صفحة القناة ───────── */
export function renderChannel(main, data, rawDesign, { go, slug, q, fetchPage }) {
    const d = normalizeDesign(rawDesign, 'channel');
    const c = data.collection;
    const filter = h('form.pg-search', { role: 'search', on: { submit: (e) => { e.preventDefault(); const v = e.target.q.value.trim(); go(`/c/${slug}${v ? `?q=${encodeURIComponent(v)}` : ''}`); } } },
        icon('search'), h('input', { type: 'search', name: 'q', value: q || '', placeholder: t('portal.filter'), 'aria-label': t('portal.filter') }));
    const crumbs = h('div.pg-crumbs', h('a', { href: '/' }, t('portal.home')), h('span', '/'), h('span', pick(c, 'name')));
    const chips = d.hero.show_count ? [t('portal.items_n', { n: fmtNum(data.total) })] : [];
    let anim = null;
    const sections = {
        about: () => (pick(c, 'description') ? h('section.pg-sec.pg-about.rv', h('div.pg-about-ico', icon('info')), h('div', h('h2', t('portal.about_channel')), h('p', pick(c, 'description')))) : null),
        featured: () => featuredSec(d, data.featured),
        custom: () => customSec(d),
        grid: () => h('section.pg-sec.pg-gridsec',
            secHead(q ? t('portal.results', { q }) : pick(d.grid, 'title') || t('portal.all_items'), h('span.muted.small', t('portal.items_n', { n: fmtNum(data.total) }))),
            d.hero.show_search ? null : h('div', { style: { margin: '0 0 18px' } }, filter),
            pagedGrid(data, d.cards, fetchPage, (els) => anim?.observe(els))),
    };
    const page = h('div.pg', { class: `cards-${d.cards.style}` },
        hero(d, { title: pick(d.hero, 'title') || pick(c, 'name'), tagline: pick(d.hero, 'tagline'), chips, search: d.hero.show_search ? filter : null, crumbs }),
        h('div.pg-body', d.sections.filter((s) => s.on && (!q || s.key === 'grid')).map((s) => sections[s.key]?.())));
    clear(main, page);
    anim = animate(page, d);
    return anim;
}

/* ───────── الصفحة الرئيسية ───────── */
export function renderHome(main, data, rawDesign, { go, branding, notice }) {
    const d = normalizeDesign(rawDesign, 'home');
    const total = data.collections.reduce((n, c) => n + (c.items || 0), 0);
    const search = h('form.pg-search.big', { role: 'search', on: { submit: (e) => { e.preventDefault(); const v = e.target.q.value.trim(); if (v) go(`/search?q=${encodeURIComponent(v)}`); } } },
        icon('search'), h('input', { type: 'search', name: 'q', placeholder: t('portal.search'), 'aria-label': t('portal.search') }), h('button', { type: 'submit' }, t('common.search')));
    const chColor = (c) => c.theme?.primary || 'var(--primary)';
    const channelEl = (c) => {
        const n = h('div.small.muted', d.channels.show_count ? t('portal.items_n', { n: fmtNum(c.items) }) : null, c.assigned ? h('span.pg-mine', icon('user'), t('portal.assigned_badge')) : null);
        if (d.channels.style === 'chips') return h('a.pg-ch-chip.rv', { href: `/c/${c.slug}`, style: { '--ch': chColor(c) } }, h('i'), pick(c, 'name'), d.channels.show_count ? h('span', fmtNum(c.items)) : null);
        if (d.channels.style === 'covers') {
            const bgImg = c.cover || (c.bg?.kind === 'image' ? c.bg.image : null);
            const bgStyle = bgImg ? { backgroundImage: `url("${bgImg}")` } : { backgroundImage: c.bg && ['gradient', 'pattern', 'solid'].includes(c.bg.kind) ? `linear-gradient(${c.bg.angle}deg, ${c.bg.color1}, ${c.bg.kind === 'solid' ? c.bg.color1 : c.bg.color2})` : `linear-gradient(135deg, var(--sidebar), ${chColor(c)})` };
            return h('a.pg-ch-cover.rv', { href: `/c/${c.slug}`, style: { '--ch': chColor(c) } }, h('div.pg-ch-img', { style: bgStyle }, c.logo ? h('img', { src: c.logo, alt: '' }) : null), h('div.pg-ch-b', h('b', pick(c, 'name')), n));
        }
        return h('a.p-coll.pg-ch-tile.rv', { href: `/c/${c.slug}`, style: { '--ch': chColor(c) } }, h('div.kpi-ico', c.logo ? h('img', { src: c.logo, alt: '' }) : icon('layers')), h('div', h('b', pick(c, 'name')), n));
    };
    const sections = {
        hero: () => hero(d, { title: pick(d.hero, 'title') || pick(branding, 'tagline') || t('portal.hero'), tagline: pick(d.hero, 'tagline') || t('portal.hero_sub'),
            chips: d.hero.show_count ? [t('portal.channels_n', { n: fmtNum(data.collections.length) }), t('portal.items_n', { n: fmtNum(total) })] : [], search: d.hero.show_search ? search : null }),
        channels: () => (data.collections.length ? h('section.pg-sec', secHead(t('portal.collections')), h('div', { class: `pg-channels st-${d.channels.style}` }, data.collections.map(channelEl))) : null),
        // «مُسند لك»: الفيديوهات المسندة للمستخدم بعينه أو من قنوات أُسندت له (يظهر لمن سجّل دخوله فقط)
        assigned: () => (data.assigned?.rows?.length ? h('section.pg-sec.pg-assigned', secHead(t('portal.assigned'), h('span.muted.small', t('portal.items_n', { n: fmtNum(data.assigned.total) }))), grid(data.assigned.rows, d.cards)) : null),
        featured: () => featuredSec(d, data.featured),
        latest: () => h('section.pg-sec', secHead(pick(d.grid, 'title') || t('portal.latest')), data.latest.length ? grid(data.latest, d.cards) : h('div.p-empty', icon('film'), h('div', t('portal.empty')))),
        custom: () => customSec(d),
    };
    const page = h('div.pg.pg-home', { class: `cards-${d.cards.style}` }, notice || null, d.sections.filter((s) => s.on).map((s) => sections[s.key]?.()));
    clear(main, page);
    return animate(page, d);
}

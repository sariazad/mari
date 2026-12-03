// مرئي — مصمم صفحة القناة (المجموعة): مظهر مستقل لكل قناة في البوابة، يمتد اختيارياً لصفحات مشاهدة فيديوهاتها.
import { h, icon } from '../../core/dom.js';
import { t, pick } from '../../core/i18n.js';
import { api, put } from '../../core/api.js';
import { designer } from '../components/designer.js';

export default async function channelDesign({ root, params, can, setTitle }) {
    const id = Number(params[0]);
    const r = await api(`collections/${id}/design`);
    const c = r.collection;
    setTitle(`${t('design.title_channel')} — ${pick(c, 'name')}`);
    return designer({
        root, scope: 'channel', design: r.design, canEdit: r.can_edit, items: r.items,
        title: `${t('design.title_channel')}: ${pick(c, 'name')}`,
        back: h('a.btn.icon.ghost.flip-rtl', { href: '/app/collections', 'aria-label': t('common.back'), title: t('common.back') }, icon('arrow-right')),
        previewSrc: `/c/${c.slug}`, link: `${location.origin}/c/${c.slug}`,
        notice: c.listed ? null : h('div.hint-box.warn', icon('lock'), h('div', t('design.hidden_channel'))),
        save: async (design) => (await put(`collections/${id}/design`, { design })).design,
    });
}

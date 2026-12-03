// مرئي — الإشعارات عبر التكاملات: بريد لمن يعنيه الأمر (حسب صلاحيته ونطاقه)، ورسالة نصية لأرقام تنبيهات الفريق،
// وأحداث Webhook للأنظمة الأخرى. كلها في الخلفية: فشل الإرسال لا يُفشل العملية الأصلية.
import { one, all } from '../db.js';
import { grantsOf } from '../auth.js';
import { can } from '../../shared/permissions.js';
import { fillTerms } from '../../shared/terms.js';

const T = {
    review: { ar: ['بانتظار الاعتماد: {title}', '{item?أُرسل|أُرسلت} {the_item} «{title}» ({catalog}) للمراجعة في {the_coll} «{collection}».', 'مراجعة {the_item}'], en: ['Awaiting approval: {title}', 'The {item} “{title}” ({catalog}) in the {coll} “{collection}” was sent for review.', 'Review {item}'] },
    published: { ar: ['نُشر: {title}', '{item?نُشر|نُشرت} {the_item} «{title}» في البوابة.', 'مشاهدة'], en: ['Published: {title}', 'The {item} “{title}” is now on the portal.', 'Watch'] },
    failed: { ar: ['فشلت معالجة ملف: {title}', 'تعذّرت معالجة «{file}» في {the_item} «{title}».\n{reason}', 'فتح الملفات'], en: ['Processing failed: {title}', 'Processing “{file}” failed for “{title}”.\n{reason}', 'Open files'] },
    storage_low: { ar: ['تنبيه: مساحة التخزين منخفضة ({free_gb} GB)', 'المساحة المتبقية في تخزين الوسائط ({where}) وصلت إلى {free_gb} GB من {total_gb} GB، وهي أقل من حد التنبيه ({threshold} GB).\nوسّع المساحة أو انقل الأرشيف قبل أن يتوقف الرفع والمعالجة.', 'إعدادات التخزين'], en: ['Warning: low storage ({free_gb} GB free)', 'Free space on media storage ({where}) is down to {free_gb} GB of {total_gb} GB, below the warning threshold ({threshold} GB).\nExpand it or move the archive before uploads and processing stop.', 'Storage settings'] },
    storage_down: { ar: ['تعذّر الوصول لتخزين الوسائط', 'تعذّر تركيب مجلد NFS ‏{server}:{folder} ({reason}). الرفع والمعالجة متوقفان مؤقتاً وسيُعاد المحاولة تلقائياً كل 5 دقائق.', 'إعدادات التخزين'], en: ['Media storage unreachable', 'Could not mount the NFS folder {server}:{folder} ({reason}). Uploads and processing are paused and will retry every 5 minutes.', 'Storage settings'] },
    transcribed: { ar: ['اكتمل التفريغ الصوتي: {title}', 'أصبح كلام «{file}» نصاً قابلاً للبحث، مع ترجمة مصاحبة في المشغّل.', 'فتح {the_item}'], en: ['Transcript ready: {title}', 'Speech in “{file}” is now searchable text, with captions in the player.', 'Open {item}'] },
};
const fill = (s, p) => String(s).replace(/\{(\w+)\}/g, (m, k) => (p[k] != null ? p[k] : ''));
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function makeNotify(app) {
    const { db } = app;
    const I = () => app.integrations;
    const bg = (fn) => setImmediate(() => Promise.resolve().then(fn).catch((e) => app.log({ level: 'warn', msg: `notify: ${e.message}` })));

    /** المستخدمون النشطون الذين يملكون الإجراء على مجموعة السجل (بلا تكرار، وبحد معقول). */
    function recipients(module, action, collectionId, extraIds = []) {
        const users = all(db, "SELECT id, name, email, lang FROM users WHERE status = 'active'");
        return users.filter((u) => extraIds.includes(u.id) || can(grantsOf(db, u.id), module, action, { collectionId })).slice(0, 200);
    }
    function itemInfo(itemId) {
        const i = one(db, 'SELECT i.*, c.name_ar c_ar, c.name_en c_en FROM items i JOIN collections c ON c.id = i.collection_id WHERE i.id = ?', itemId);
        if (!i) return null;
        return { ...i, data: { id: i.id, uid: i.uid, title_ar: i.title_ar, title_en: i.title_en, catalog_number: i.catalog_number, collection: i.c_ar, access_level: i.access_level, workflow: i.workflow, url: `${app.cfg.publicUrl}/v/${i.uid}` } };
    }
    async function mail(users, kind, params, link) {
        for (const u of users) {
            const lang = u.lang === 'en' ? 'en' : 'ar';
            const terms = app.terms();
            const [subject, body, cta] = T[kind][lang].map((s) => fill(fillTerms(s, terms, lang), { ...params, title: lang === 'en' ? params.title_en || params.title : params.title }));
            const dir = lang === 'ar' ? 'rtl' : 'ltr';
            const html = `<div dir="${dir}" style="font-family:Tahoma,Arial,sans-serif;font-size:14px;line-height:1.8;color:#142030">
<p>${escHtml(body).replace(/\n/g, '<br>')}</p>
<p><a href="${escHtml(link)}" style="display:inline-block;background:#0b5394;color:#fff;padding:8px 16px;border-radius:8px;text-decoration:none">${escHtml(cta)}</a></p>
<p style="color:#8a96a4;font-size:12px">${lang === 'ar' ? 'مرئي — جامعة الملك سعود' : "Mar'i — King Saud University"}</p></div>`;
            await I().sendMail({ to: u.email, subject, html, text: `${body}\n\n${link}` }).catch(() => {});
        }
    }

    return {
        /** انتقال سير العمل: بريد للمعتمدين عند طلب المراجعة، ولمنشئ السجل عند النشر، وأحداث Webhook. */
        workflow(itemId, from, to, actorId) {
            bg(async () => {
                const it = itemInfo(itemId);
                if (!it) return;
                I().emit('item.workflow', { ...it.data, from, to });
                if (to === 'published') I().emit('item.published', it.data);
                if (from === 'published') I().emit('item.unpublished', it.data);
                const params = { title: it.title_ar, title_en: it.title_en, catalog: it.catalog_number || `#${it.id}`, collection: it.c_ar };
                if (to === 'in_review') await mail(recipients('items', 'approve', it.collection_id).filter((u) => u.id !== actorId), 'review', params, `${app.cfg.publicUrl}/app/items/${it.id}`);
                if (to === 'published' && it.created_by && it.created_by !== actorId) await mail(all(db, "SELECT id, name, email, lang FROM users WHERE id = ? AND status = 'active'", it.created_by), 'published', params, it.data.url);
            });
        },
        itemCreated(itemId) { bg(() => { const it = itemInfo(itemId); if (it) I().emit('item.created', it.data); }); },
        shareCreated(itemId, share) { bg(() => { const it = itemInfo(itemId); if (it) I().emit('share.created', { item: it.data, share }); }); },
        /** التخزين: مساحة منخفضة أو انقطاع NFS — بريد لمن يدير الإعدادات ورسالة نصية لأرقام التنبيه. */
        storage(kind, params) {
            bg(async () => {
                I().emit(`storage.${kind}`, params);
                await mail(recipients('settings', 'update', null), `storage_${kind}`, params, `${app.cfg.publicUrl}/app/settings/storage`);
                const sms = kind === 'low' ? `مرئي: المساحة المتبقية في التخزين ${params.free_gb} GB (الحد ${params.threshold} GB)` : `مرئي: تعذّر الوصول لتخزين NFS ${params.server}:${params.folder} — الرفع والمعالجة متوقفان`; // i18n-ok: رسالة نصية للفريق
                for (const to of I().alertNumbers()) await I().sendSms({ to, message: sms }).catch(() => {});
            });
        },
        /** حالة ملف: جاهز أو فاشل (بريد لمن يعيد المعالجة + رسالة نصية لأرقام التنبيه) أو اكتمل تفريغه. */
        asset(asset, event) {
            bg(async () => {
                const it = itemInfo(asset.item_id);
                if (!it) return;
                const data = { item: it.data, asset: { id: asset.id, uid: asset.uid, label: asset.label, original_name: asset.original_name, state: asset.state, duration: asset.duration, failure_reason: asset.failure_reason } };
                I().emit(`asset.${event}`, data);
                const params = { title: it.title_ar, title_en: it.title_en, file: asset.label || asset.original_name, reason: String(asset.failure_reason || '').slice(0, 300) };
                const link = `${app.cfg.publicUrl}/app/items/${it.id}/files`;
                if (event === 'failed') {
                    await mail(recipients('pipeline', 'update', it.collection_id), 'failed', params, link);
                    for (const to of I().alertNumbers()) await I().sendSms({ to, message: `مرئي: فشلت معالجة «${params.file}» — ${it.title_ar}` }).catch(() => {}); // i18n-ok: رسالة نصية للفريق
                }
                if (event === 'transcribed' && asset.created_by) await mail(all(db, "SELECT id, name, email, lang FROM users WHERE id = ? AND status = 'active'", asset.created_by), 'transcribed', params, `${app.cfg.publicUrl}/app/items/${it.id}/files`);
            });
        },
    };
}

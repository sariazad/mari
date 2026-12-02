// مرئي — بيانات أولية: ثلاث مجموعات بحقولها المخصصة، وسجلات تجريبية للمكتبة الفلمية (بلا ملفات: أشرطة لم تُرقمن بعد).
import { one, run } from './db.js';
import { newUid } from './security.js';

/* i18n-ok: كل النصوص هنا بيانات أولية وليست واجهة */
export const COLLECTIONS = [
    {
        slug: 'film-library', name_ar: 'المكتبة الفلمية', name_en: 'Film Library', sort: 1, default_access: 'members',
        description_ar: 'الأفلام والتسجيلات التاريخية لجامعة الملك سعود المحفوظة على أشرطة، وتُرقمن تباعاً.',
        description_en: "King Saud University's historical films and recordings on tape, digitized progressively.",
        field_schema: [
            { key: 'category', label_ar: 'التصنيف', label_en: 'Category', type: 'text', filterable: true },
            { key: 'tape_format', label_ar: 'نوع الشريط', label_en: 'Tape format', type: 'text', filterable: true },
            { key: 'tape_number', label_ar: 'رقم الشريط', label_en: 'Tape number', type: 'text' },
            { key: 'production_year', label_ar: 'سنة الإنتاج', label_en: 'Production year', type: 'year', filterable: true },
            { key: 'language', label_ar: 'اللغة', label_en: 'Language', type: 'select', options: ['العربية', 'الإنجليزية', 'أخرى'], filterable: true },
            { key: 'notes', label_ar: 'ملاحظات', label_en: 'Notes', type: 'textarea' },
        ],
    },
    {
        slug: 'lectures', name_ar: 'المحاضرات', name_en: 'Lectures', sort: 2, default_access: 'members',
        field_schema: [
            { key: 'speaker', label_ar: 'المحاضر', label_en: 'Speaker', type: 'text', filterable: true },
            { key: 'college', label_ar: 'الكلية', label_en: 'College', type: 'text', filterable: true },
            { key: 'recorded_on', label_ar: 'تاريخ التسجيل', label_en: 'Recorded on', type: 'date' },
        ],
    },
    {
        slug: 'events', name_ar: 'الفعاليات', name_en: 'Events', sort: 3, default_access: 'public',
        field_schema: [
            { key: 'venue', label_ar: 'المكان', label_en: 'Venue', type: 'text' },
            { key: 'event_date', label_ar: 'تاريخ الفعالية', label_en: 'Event date', type: 'date' },
        ],
    },
];

const FILMS = [
    ['FL-0001', 'حفل تخرج الدفعة الأولى', 'First graduation ceremony', { category: 'حفلات التخرج', tape_format: 'U-matic', production_year: 1961 }],
    ['FL-0002', 'افتتاح المدينة الجامعية في الدرعية', 'Opening of the Diriyah campus', { category: 'المناسبات الرسمية', tape_format: 'U-matic', production_year: 1984 }],
    ['FL-0003', 'زيارة رسمية لكلية الهندسة', 'Official visit to the College of Engineering', { category: 'الزيارات الرسمية', tape_format: 'Betacam', production_year: 1991 }],
    ['FL-0004', 'ندوة اللغة العربية في التعليم الجامعي', 'Symposium on Arabic in higher education', { category: 'الندوات', tape_format: 'Betacam', production_year: 1997 }],
];

export function seedDemo(app) {
    const { db } = app;
    let collections = 0, items = 0;
    for (const c of COLLECTIONS) {
        if (one(db, 'SELECT id FROM collections WHERE slug = ?', c.slug)) continue;
        run(db, 'INSERT INTO collections (slug, name_ar, name_en, description_ar, description_en, field_schema, default_access, sort) VALUES (?,?,?,?,?,?,?,?)',
            c.slug, c.name_ar, c.name_en, c.description_ar || null, c.description_en || null, JSON.stringify(c.field_schema), c.default_access, c.sort);
        collections++;
    }
    const film = one(db, "SELECT id FROM collections WHERE slug = 'film-library'");
    for (const [num, ar, en, custom] of FILMS) {
        if (one(db, 'SELECT id FROM items WHERE collection_id = ? AND catalog_number = ?', film.id, num)) continue;
        const id = Number(run(db, "INSERT INTO items (uid, collection_id, catalog_number, title_ar, title_en, custom, access_level, workflow, published_at) VALUES (?,?,?,?,?,?,'public','published',strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
            newUid(), film.id, num, ar, en, JSON.stringify({ language: 'العربية', ...custom })).lastInsertRowid);
        app.catalog.reindex(id);
        items++;
    }
    return { collections, items };
}

/** سجل منشور للفيديو التجريبي. */
export function demoItem(app) {
    const { db } = app;
    seedDemo(app);
    const c = one(db, "SELECT id FROM collections WHERE slug = 'events'");
    const uid = newUid();
    const id = Number(run(db, "INSERT INTO items (uid, collection_id, catalog_number, title_ar, title_en, description_ar, access_level, workflow, published_at) VALUES (?,?,?,?,?,?,'public','published',strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
        uid, c.id, `DEMO-${Date.now()}`, 'فيديو تجريبي للمنصة', 'Platform demo video', 'مقطع اختبار مُولَّد آلياً للتحقق من مسار المعالجة كاملاً.').lastInsertRowid);
    app.catalog.reindex(id);
    return { id, uid };
}

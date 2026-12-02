// مرئي — اختبارات الوحدات: التطبيع العربي والبحث، سلّم الجودات، فحص الملفات، الحقول المخصصة، الصلاحيات، والروابط الموقّعة.
import { describe, it, expect } from 'vitest';
import { normalizeArabic, ftsQuery } from '../shared/arabic.js';
import { ladderFor, LADDER, PREVIEW_MAX } from '../server/media/ladder.js';
import { parseProbe } from '../server/media/probe.js';
import { spriteVtt } from '../server/media/ffmpeg.js';
import { extOf } from '../server/media/paths.js';
import { cleanSchema, cleanValues, searchableText } from '../shared/fields.js';
import { can, scopeOf, flatten, isStaff, DEFAULT_ROLES } from '../shared/permissions.js';
import { WORKFLOW_NEXT, NEEDS_APPROVE, coerce, RESOURCES } from '../shared/resources.js';
import { mediaToken, checkMediaToken, newUid, keys } from '../server/security.js';

describe('التطبيع العربي', () => {
    it('يوحّد الهمزات والتاء المربوطة والألف المقصورة ويزيل التشكيل والتطويل', () => {
        expect(normalizeArabic('إِفْتِتَاحُ المَدِينَة')).toBe(normalizeArabic('افتتاح المدينه'));
        expect(normalizeArabic('مُستشفى')).toBe('مستشفي');
        expect(normalizeArabic('أحمد آل سعود')).toBe('احمد ال سعود');
        expect(normalizeArabic('الجامعـــــة')).toBe('الجامعه');
    });
    it('يحوّل الأرقام العربية والفارسية', () => {
        expect(normalizeArabic('١٤٤٧ ۱۲')).toBe('1447 12');
    });
    it('استعلام FTS: كلمات مقتبسة مع بادئة على الأخيرة، ولا حقن', () => {
        expect(ftsQuery('حفل التخرج')).toBe('"حفل" AND "التخرج"*');
        expect(ftsQuery('  ')).toBe('');
        expect(ftsQuery('a" OR 1')).not.toContain('" OR ');
    });
});

describe('سلّم الجودات', () => {
    it('لا تكبير: شريط SD بارتفاع 480 يبقى حتى 480', () => {
        expect(ladderFor(480, 4 / 3).map((r) => r.height)).toEqual([240, 360, 480]);
    });
    it('العرض يتبع نسبة العرض الفعلية ويكون زوجياً', () => {
        for (const r of ladderFor(576, 4 / 3)) { expect(r.width % 2).toBe(0); expect(Math.abs(r.width / r.height - 4 / 3)).toBeLessThan(0.02); }
        expect(ladderFor(1080, 16 / 9).at(-1)).toMatchObject({ height: 1080, width: 1920 });
    });
    it('مصدر أصغر من أدنى جودة يُرمَّز بارتفاعه الأصلي', () => {
        const l = ladderFor(144, 4 / 3);
        expect(l).toHaveLength(1);
        expect(l[0].height).toBe(144);
    });
    it('جودات المعاينة موجودة دائماً تحت الحد', () => {
        expect(LADDER.some((r) => r.height <= PREVIEW_MAX)).toBe(true);
        expect(ladderFor(0, 1)).toEqual([]);
    });
});

describe('فحص الملفات', () => {
    it('فيديو جوال عمودي (تدوير 90)', () => {
        const p = parseProbe({ format: { duration: '12.5' }, streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, side_data_list: [{ rotation: -90 }], avg_frame_rate: '30000/1001' }, { codec_type: 'audio', codec_name: 'aac' }] });
        expect(p).toMatchObject({ width: 1080, height: 1920, interlaced: false, hasAudio: true, hasVideo: true, duration: 12.5 });
        expect(p.dar).toBeCloseTo(0.5625, 3);
        expect(p.fps).toBeCloseTo(29.97, 2);
    });
    it('شريط PAL متشابك بنسبة 4:3 وبكسلات غير مربعة', () => {
        const p = parseProbe({ format: { duration: '60' }, streams: [{ codec_type: 'video', codec_name: 'dvvideo', width: 720, height: 576, sample_aspect_ratio: '16:15', display_aspect_ratio: '4:3', field_order: 'bb', avg_frame_rate: '25/1' }] });
        expect(p.interlaced).toBe(true);
        expect(p.dar).toBeCloseTo(4 / 3, 3);
        expect(p.hasAudio).toBe(false);
    });
    it('يتجاهل صورة الغلاف المرفقة ويختار الفيديو الحقيقي', () => {
        const p = parseProbe({ format: { duration: '5' }, streams: [{ codec_type: 'video', codec_name: 'mjpeg', width: 600, height: 600, disposition: { attached_pic: 1 } }, { codec_type: 'video', codec_name: 'h264', width: 1280, height: 720 }] });
        expect(p.videoCodec).toBe('h264');
        expect(p.width).toBe(1280);
    });
    it('ملف صوتي فقط ليس فيديو', () => {
        expect(parseProbe({ format: { duration: '3' }, streams: [{ codec_type: 'audio', codec_name: 'mp3' }] }).hasVideo).toBe(false);
    });
    it('امتدادات الفيديو المسموحة فقط', () => {
        expect(extOf('Tape 01.MXF')).toBe('mxf');
        expect(extOf('x.exe')).toBeFalsy();
        expect(extOf('noext')).toBeFalsy();
    });
    it('فهرس الصور المصغرة WebVTT', () => {
        const v = spriteVtt('sprite.jpg', 25, 10, 3, 10);
        expect(v.startsWith('WEBVTT')).toBe(true);
        expect(v).toContain('00:00:10.000 --> 00:00:20.000');
        expect(v).toContain('sprite.jpg#xywh=320,0,160,90');
    });
});

describe('الحقول المخصصة', () => {
    const schema = cleanSchema([
        { key: 'tape_format', label_ar: 'نوع الشريط', type: 'select', options: 'VHS، U-matic, Betacam', required: true },
        { key: 'production_year', label_ar: 'سنة الإنتاج', type: 'year' },
        { key: 'color', label_ar: 'ملون', type: 'bool' },
    ]);
    it('ينظّف التعريف ويفصل الخيارات بالفاصلة العربية والإنجليزية', () => {
        expect(schema[0].options).toEqual(['VHS', 'U-matic', 'Betacam']);
    });
    it('يرفض مفتاحاً غير صالح أو مكرراً', () => {
        expect(() => cleanSchema([{ key: 'Bad Key', label_ar: 'x' }])).toThrow();
        expect(() => cleanSchema([{ key: 'a', label_ar: 'x' }, { key: 'a', label_ar: 'y' }])).toThrow();
    });
    it('يتحقق من القيم ويحذف غير المعرّف', () => {
        expect(cleanValues(schema, { tape_format: 'VHS', production_year: '1987', color: 'true', junk: 1 })).toEqual({ tape_format: 'VHS', production_year: 1987, color: true });
        try { cleanValues(schema, { production_year: 3000 }); throw new Error('no'); } catch (e) {
            expect(e.errors).toEqual(expect.arrayContaining([{ field: 'custom.tape_format', code: 'required' }, { field: 'custom.production_year', code: 'number' }]));
        }
        expect(() => cleanValues(schema, { tape_format: 'DVD' })).toThrow();
    });
    it('النص القابل للبحث يستبعد القيم المنطقية', () => {
        expect(searchableText(schema, { tape_format: 'VHS', color: true })).toBe('VHS');
    });
});

describe('الصلاحيات وسير العمل', () => {
    const role = (key) => DEFAULT_ROLES.find((r) => r.key === key).permissions;
    it('أخصائي الأرشفة بنطاق مجموعة لا يتجاوزها ولا يعتمد', () => {
        const g = [{ permissions: role('archivist'), scope_type: 'collection', scope_id: 2 }];
        expect(can(g, 'items', 'update', { collectionId: 2 })).toBe(true);
        expect(can(g, 'items', 'update', { collectionId: 3 })).toBe(false);
        expect(can(g, 'items', 'approve', { collectionId: 2 })).toBe(false);
        expect(scopeOf(g, 'items')).toEqual({ all: false, collections: [2] });
    });
    it('المحرر يعتمد، ومدير النظام يملك كل شيء، والمنسوب ليس من الفريق', () => {
        expect(can([{ permissions: role('editor'), scope_type: 'all' }], 'items', 'approve', { collectionId: 9 })).toBe(true);
        expect(can([{ permissions: role('super_admin'), scope_type: 'all' }], 'settings', 'update')).toBe(true);
        expect(isStaff([{ permissions: role('member'), scope_type: 'all' }])).toBe(false);
        expect(flatten([{ permissions: role('archivist'), scope_type: 'all' }]).items).toContain('create');
    });
    it('انتقالات سير العمل', () => {
        expect(WORKFLOW_NEXT.draft).toEqual(['in_review']);
        expect(WORKFLOW_NEXT.published).toContain('draft');
        expect(NEEDS_APPROVE).toEqual(['approved', 'published']);
    });
    it('تحقق الحقول العامة', () => {
        const slug = RESOURCES.collections.fields.find((f) => f.key === 'slug');
        expect(() => coerce(slug, 'Film Library')).toThrow();
        expect(coerce(slug, 'film-library')).toBe('film-library');
        expect(coerce({ key: 'd', type: 'datetime' }, '2026-01-01T10:00:00+03:00')).toBe('2026-01-01T07:00:00.000Z');
    });
});

describe('الروابط الموقّعة', () => {
    const k = keys('x'.repeat(64)).media;
    it('رمز صالح حتى انتهائه فقط ومربوط بالملف', () => {
        const exp = Math.floor(Date.now() / 1000) + 600;
        const tok = mediaToken(k, 'abc12345', exp);
        expect(tok).toHaveLength(22);
        expect(checkMediaToken(k, 'abc12345', exp, tok)).toBe(true);
        expect(checkMediaToken(k, 'other1234', exp, tok)).toBe(false);
        expect(checkMediaToken(k, 'abc12345', exp + 300, tok)).toBe(false);
        const old = Math.floor(Date.now() / 1000) - 1;
        expect(checkMediaToken(k, 'abc12345', old, mediaToken(k, 'abc12345', old))).toBe(false);
    });
    it('المعرّفات العامة قصيرة وغير متكررة', () => {
        const s = new Set(Array.from({ length: 2000 }, newUid));
        expect(s.size).toBe(2000);
        for (const u of s) expect(u).toMatch(/^[a-z0-9]{14}$/);
    });
});

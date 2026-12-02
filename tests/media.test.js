// مرئي — اختبار طرفي للمعالجة بأدوات حقيقية (ffmpeg + Shaka Packager): شريط PAL متشابك 4:3 ← جودات بلا تكبير،
// CMAF يخدم HLS وDASH، غلاف وصور مصغرة، ثم تشغيله من البوابة بروابط موقّعة. يُتخطى إن لم تتوفر الأدوات.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, client, one } from './helpers.js';

const has = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const ready = has(process.env.FFMPEG || 'ffmpeg', ['-version']) && has(process.env.PACKAGER || 'packager', ['--version']);

describe.skipIf(!ready)('مسار المعالجة الكامل', () => {
    let S, clip;
    beforeAll(async () => {
        S = await startServer();
        clip = path.join(S.dir, 'tape.mov');
        // 6 ثوانٍ PAL ‏720×576 متشابك بنسبة 4:3 (بكسلات 16:15) مع صوت — يشبه رقمنة شريط
        execFileSync(process.env.FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=720x576:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
            '-vf', 'setsar=16/15', '-c:v', 'libx264', '-preset', 'ultrafast', '-flags', '+ildct+ilme', '-x264opts', 'tff=1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
    }, 120_000);
    afterAll(() => S?.close());

    it('من الرفع حتى التشغيل', async () => {
        const { db, app } = S;
        const coll = one(db, "SELECT id FROM collections WHERE slug = 'film-library'").id;
        const itemId = Number(db.prepare("INSERT INTO items (uid, collection_id, title_ar, access_level, workflow, published_at) VALUES ('tapeitem000001', ?, 'شريط تجريبي', 'public', 'published', ?)").run(coll, new Date().toISOString()).lastInsertRowid);
        const asset = app.pipeline.ingest({ itemId, file: clip, move: false, originalName: 'tape.mov', ext: 'mov', label: 'الشريط 1' });
        app.cfg.noWorkers = false;
        await app.pipeline.drain();
        const a = one(db, 'SELECT * FROM assets WHERE id = ?', asset.id);
        expect(a.failure_reason).toBeNull();
        expect(a.state).toBe('ready');
        expect(a.interlaced).toBe(1);
        expect(a.dar).toBeCloseTo(4 / 3, 2);
        expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
        const states = db.prepare('SELECT to_state FROM asset_transitions WHERE asset_id = ? ORDER BY id').all(a.id).map((x) => x.to_state);
        expect(states).toEqual(['uploaded', 'probing', 'transcoding', 'packaging', 'enriching', 'ready']);
        // بلا تكبير فوق 576، والعرض زوجي بنسبة 4:3
        const r = db.prepare("SELECT height, width, state FROM renditions WHERE asset_id = ? ORDER BY height").all(a.id);
        expect(r.map((x) => x.height)).toEqual([240, 360, 480]);
        for (const x of r) { expect(x.state).toBe('done'); expect(x.width % 2).toBe(0); expect(x.width / x.height).toBeCloseTo(4 / 3, 1); }
        const cmaf = app.paths.cmafDir(a.uid);
        expect(fs.existsSync(path.join(cmaf, 'master.m3u8'))).toBe(true);
        expect(fs.existsSync(path.join(cmaf, 'manifest.mpd'))).toBe(true);
        expect(fs.readFileSync(path.join(cmaf, 'master.m3u8'), 'utf8')).toMatch(/v480\.m3u8/);
        expect(a.poster).toBeTruthy();
        expect(fs.readFileSync(path.join(app.paths.renditionsDir(a.uid), a.sprite_vtt), 'utf8')).toMatch(/^WEBVTT/);
        // المساحة المؤقتة تُنظَّف
        expect(fs.existsSync(app.paths.scratch(a.uid))).toBe(false);

        // البوابة تعطي روابط موقّعة تعمل
        const pub = await client(S.base).get('/api/public/items/tapeitem000001');
        expect(pub.status).toBe(200);
        expect(pub.data.parts).toHaveLength(1);
        const m = pub.data.parts[0].media;
        const master = await fetch(S.base + m.hls);
        expect(master.status).toBe(200);
        const variant = (await master.text()).split('\n').find((l) => l.endsWith('.m3u8') && l.startsWith('v'));
        const pl = await (await fetch(S.base + m.hls.replace('master.m3u8', variant))).text();
        const seg = pl.split('\n').find((l) => l && !l.startsWith('#') && l.endsWith('.m4s'));
        const sr = await fetch(S.base + m.hls.replace('master.m3u8', seg), { headers: { range: 'bytes=0-63' } });
        expect(sr.status).toBe(206);
        expect((await fetch(S.base + m.poster)).headers.get('content-type')).toBe('image/jpeg');
        expect((await fetch(S.base + m.dash)).headers.get('content-type')).toBe('application/dash+xml');
    }, 300_000);
});

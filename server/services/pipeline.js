// مرئي — مسار المعالجة: آلة حالات صريحة للملف + طابور مهام في SQLite + عمّال داخل العملية يشغّلون ffmpeg/packager.
//
//   uploaded → probing → transcoding → packaging → enriching → ready
//         ↖──────────── failed (إعادة المحاولة) ←── أي حالة قيد المعالجة
//
// المهام: probe ← transcode (جودة لكل مهمة، الصغيرة أولاً) ← package(preview) ← package(final) ← enrich
// وبعد الجاهزية (اختياري): transcribe — تفريغ الكلام بمزوّد الذكاء الاصطناعي، لا يغيّر حالة الملف.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { one, all, run, tx } from '../db.js';
import { fail as httpFail, readJson } from '../http.js';
import { newUid } from '../security.js';
import { probe as ffprobe } from '../media/probe.js';
import { ladderFor, PREVIEW_MAX } from '../media/ladder.js';
import { transcode, frame, sprite, spriteVtt } from '../media/ffmpeg.js';
import { packageCmaf, HLS_MASTER, DASH_MANIFEST } from '../media/packager.js';
import { copyDir } from '../media/paths.js';
import { MediaError } from '../media/run.js';
import { toVtt } from './integrations.js';

export const TRANSITIONS = {
    uploaded: ['probing', 'failed'],
    probing: ['transcoding', 'failed'],
    transcoding: ['packaging', 'failed'],
    packaging: ['enriching', 'failed'],
    enriching: ['ready', 'failed'],
    ready: [],
    failed: ['uploaded'],
};
export const IN_FLIGHT = ['uploaded', 'probing', 'transcoding', 'packaging', 'enriching'];

export class TransitionError extends Error {
    constructor(from, to) { super(`cannot move from ${from} to ${to}`); this.code = 'transition'; this.status = 409; }
}

export function makePipeline(app) {
    const { db, cfg, paths } = app;
    const now = () => new Date().toISOString();
    const getAsset = (id) => one(db, 'SELECT * FROM assets WHERE id = ?', id);

    /* ───────── آلة الحالات: الكاتب الوحيد لعمود state ───────── */
    function transition(assetId, to, reason = null) {
        const after = tx(db, () => {
            const a = getAsset(assetId) || httpFail(404, 'not_found');
            if (!(TRANSITIONS[a.state] || []).includes(to)) throw new TransitionError(a.state, to);
            const set = { state: to, updated_at: now() };
            if (to === 'failed') set.failure_reason = String(reason || 'unknown').slice(0, 4000);
            if (to === 'uploaded') { set.failure_reason = null; set.attempts = a.attempts + 1; }
            if (to === 'ready') set.ready_at = now();
            const cols = Object.keys(set);
            run(db, `UPDATE assets SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => set[c]), assetId);
            run(db, 'INSERT INTO asset_transitions (asset_id, from_state, to_state, reason) VALUES (?,?,?,?)', assetId, a.state, to, reason ? String(reason).slice(0, 4000) : null);
            return getAsset(assetId);
        });
        announce(after);
        if (to === 'ready' || to === 'failed') app.notify?.asset(after, to);
        return after;
    }

    /** فشل نهائي: آمن للاستدعاء أكثر من مرة، ولا يُنزل ملفاً جاهزاً. */
    function failAsset(assetId, reason) {
        const a = getAsset(assetId);
        if (!a || a.state === 'ready') return a;
        if (a.state === 'failed') {
            run(db, 'UPDATE assets SET failure_reason = ?, updated_at = ? WHERE id = ?', String(reason).slice(0, 4000), now(), assetId);
            return getAsset(assetId);
        }
        return transition(assetId, 'failed', reason);
    }

    function announce(asset) {
        if (!asset || !app.hub) return;
        const data = summary(asset);
        app.hub.publish('pipeline', 'asset', data);
        app.hub.publish(`item:${asset.item_id}`, 'asset', data);
    }

    function summary(a) {
        return {
            id: a.id, uid: a.uid, item_id: a.item_id, label: a.label, state: a.state, failure_reason: a.failure_reason,
            duration: a.duration, width: a.width, height: a.height, interlaced: !!a.interlaced, size: a.size,
            original_name: a.original_name, playable: !!a.playable_at, updated_at: a.updated_at,
            renditions: all(db, 'SELECT height, width, state, progress, encoder FROM renditions WHERE asset_id = ? ORDER BY height', a.id),
            transcript_state: a.transcript_state || null, has_audio: !!a.has_audio,
        };
    }

    /* ───────── الطابور ───────── */
    function enqueue(type, assetId, payload = {}, { maxAttempts = 2, delayMs = 0 } = {}) {
        run(db, 'INSERT INTO jobs (type, asset_id, payload, max_attempts, run_after) VALUES (?,?,?,?,?)', type, assetId, JSON.stringify(payload), maxAttempts, Date.now() + delayMs);
        setImmediate(tick);
    }
    const pendingJob = (assetId, type, match = () => true) => all(db, "SELECT * FROM jobs WHERE asset_id = ? AND type = ? AND state IN ('queued','running')", assetId, type)
        .some((j) => match(JSON.parse(j.payload)));

    /* ───────── الإدخال: ملف موجود على القرص يصبح أصلاً في الأرشيف ───────── */
    function ingest({ itemId, file, move = true, originalName, ext, userId = null, label = null }) {
        const uid = newUid();
        const dest = paths.original(uid, ext);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (move) {
            try { fs.renameSync(file, dest); } catch { fs.copyFileSync(file, dest); fs.unlinkSync(file); }
        } else fs.copyFileSync(file, dest);
        const size = fs.statSync(dest).size;
        const asset = tx(db, () => {
            const pos = (one(db, 'SELECT MAX(position) m FROM assets WHERE item_id = ?', itemId)?.m ?? 0) + 1;
            const id = Number(run(db, 'INSERT INTO assets (uid, item_id, label, position, original_name, ext, size, created_by) VALUES (?,?,?,?,?,?,?,?)',
                uid, itemId, label || null, pos, String(originalName || '').slice(0, 250), ext, size, userId).lastInsertRowid);
            run(db, "INSERT INTO asset_transitions (asset_id, from_state, to_state, reason) VALUES (?, NULL, 'uploaded', 'ingested')", id);
            return getAsset(id);
        });
        app.audit.record({ userId, name: userId ? one(db, 'SELECT name FROM users WHERE id = ?', userId)?.name : 'system' }, 'assets.ingest', 'assets', asset.id, null, { item_id: itemId, original_name: originalName, size });
        enqueue('probe', asset.id, {}, { maxAttempts: 3 });
        announce(asset);
        return asset;
    }

    function retry(assetId) {
        const a = transition(assetId, 'uploaded', 'retry');
        run(db, "UPDATE jobs SET state = 'failed', error = 'superseded by retry' WHERE asset_id = ? AND state IN ('queued','running')", assetId);
        run(db, 'DELETE FROM renditions WHERE asset_id = ?', assetId);
        run(db, 'UPDATE assets SET preview_packaged = 0 WHERE id = ?', assetId);
        fs.rmSync(paths.scratch(a.uid), { recursive: true, force: true });
        enqueue('probe', assetId, {}, { maxAttempts: 3 });
        return getAsset(assetId);
    }

    /* ───────── المعالجات ───────── */
    const handlers = {
        async probe(job, a) {
            if (a.state === 'uploaded') a = transition(a.id, 'probing');
            else if (a.state !== 'probing') return;
            const src = paths.original(a.uid, a.ext);
            const { info, raw } = await ffprobe(cfg, src);
            if (!info.hasVideo) throw new MediaError('no video stream');
            if (!(info.duration > 0)) throw new MediaError('unknown duration');
            const sha = await hashFile(src);
            const ladder = ladderFor(info.height, info.dar);
            tx(db, () => {
                run(db, 'UPDATE assets SET probe = ?, sha256 = ?, duration = ?, width = ?, height = ?, dar = ?, fps = ?, interlaced = ?, has_audio = ?, updated_at = ? WHERE id = ?',
                    JSON.stringify(raw), sha, info.duration, info.width, info.height, info.dar, info.fps, info.interlaced ? 1 : 0, info.hasAudio ? 1 : 0, now(), a.id);
                run(db, 'DELETE FROM renditions WHERE asset_id = ?', a.id);
                for (const r of ladder) run(db, 'INSERT INTO renditions (asset_id, height, width, kbps) VALUES (?,?,?,?)', a.id, r.height, r.width, r.kbps);
            });
            transition(a.id, 'transcoding', `${info.width}x${info.height}${info.interlaced ? 'i' : 'p'} ${info.duration}s → ${ladder.map((r) => `${r.height}p`).join('/')}`);
            for (const r of all(db, 'SELECT id FROM renditions WHERE asset_id = ? ORDER BY height', a.id)) enqueue('transcode', a.id, { rendition: r.id });
        },

        async transcode(job, a, payload) {
            if (a.state !== 'transcoding') return;
            const r = one(db, 'SELECT * FROM renditions WHERE id = ? AND asset_id = ?', payload.rendition, a.id);
            if (!r || r.state === 'done') return orchestrate(a.id);
            run(db, "UPDATE renditions SET state = 'processing', progress = 0, error = NULL WHERE id = ?", r.id);
            announce(getAsset(a.id));
            const dir = paths.scratch(a.uid);
            fs.mkdirSync(dir, { recursive: true });
            try {
                const encoder = await transcode(cfg, {
                    input: paths.original(a.uid, a.ext), output: path.join(dir, `${r.height}.mp4`),
                    width: r.width, height: r.height, kbps: r.kbps, info: infoOf(a),
                    onProgress: (pct) => { run(db, 'UPDATE renditions SET progress = ? WHERE id = ?', pct, r.id); announce(getAsset(a.id)); },
                });
                run(db, "UPDATE renditions SET state = 'done', progress = 100, encoder = ? WHERE id = ?", encoder, r.id);
            } catch (e) {
                run(db, "UPDATE renditions SET state = 'failed', error = ? WHERE id = ?", e.message.slice(0, 4000), r.id);
                throw e;
            }
            announce(getAsset(a.id));
            orchestrate(a.id);
        },

        async package(job, a, payload) {
            const preview = !!payload.preview;
            if (preview) { if (a.state !== 'transcoding') return; }
            else if (a.state === 'transcoding') a = transition(a.id, 'packaging');
            else if (a.state !== 'packaging') return;
            const rends = all(db, "SELECT * FROM renditions WHERE asset_id = ? AND state = 'done' ORDER BY height", a.id).filter((r) => !preview || r.height <= PREVIEW_MAX);
            if (!rends.length) throw new MediaError('no finished renditions');
            if (!preview && rends.length !== one(db, 'SELECT COUNT(*) n FROM renditions WHERE asset_id = ?', a.id).n) throw new MediaError('renditions incomplete');
            const scratch = paths.scratch(a.uid);
            const out = path.join(scratch, `pkg-${job.id}`);
            fs.rmSync(out, { recursive: true, force: true });
            fs.mkdirSync(out, { recursive: true });
            const videos = Object.fromEntries(rends.map((r) => [r.height, path.join(scratch, `${r.height}.mp4`)]));
            await packageCmaf(cfg, videos, a.has_audio ? videos[rends[rends.length - 1].height] : null, out);
            copyDir(out, paths.cmafDir(a.uid));
            fs.rmSync(out, { recursive: true, force: true });
            run(db, 'UPDATE assets SET playable_at = COALESCE(playable_at, ?), preview_packaged = 1, updated_at = ? WHERE id = ?', now(), now(), a.id);
            announce(getAsset(a.id));
            if (!preview) enqueue('enrich', a.id);
        },

        async enrich(job, a) {
            if (a.state === 'packaging') a = transition(a.id, 'enriching');
            else if (a.state !== 'enriching') return;
            const src = paths.original(a.uid, a.ext);
            const thumbs = paths.thumbsDir(a.uid);
            fs.mkdirSync(thumbs, { recursive: true });
            // صور مرشحة للغلاف: الأكثر تفصيلاً (الأكبر حجماً) تتجنب الإطارات السوداء ولحظات التلاشي
            const candidates = [];
            for (const [i, f] of [0.1, 0.3, 0.5].entries()) {
                const file = path.join(thumbs, `poster-${i}.jpg`);
                await frame(cfg, src, a.duration * f, file);
                if (fs.existsSync(file)) candidates.push({ name: `poster-${i}.jpg`, size: fs.statSync(file).size });
            }
            candidates.sort((x, y) => y.size - x.size);
            const lowest = one(db, "SELECT height FROM renditions WHERE asset_id = ? AND state = 'done' ORDER BY height LIMIT 1", a.id);
            const lowFile = lowest ? path.join(paths.scratch(a.uid), `${lowest.height}.mp4`) : null;
            const layout = await sprite(cfg, { input: lowFile && fs.existsSync(lowFile) ? lowFile : src, duration: a.duration, output: path.join(thumbs, 'sprite.jpg') });
            fs.writeFileSync(path.join(thumbs, 'sprite.vtt'), spriteVtt('sprite.jpg', a.duration, 10, layout.count, layout.columns));
            run(db, 'UPDATE assets SET poster = ?, sprite_vtt = ?, updated_at = ? WHERE id = ?', candidates[0] ? `thumbs/${candidates[0].name}` : null, 'thumbs/sprite.vtt', now(), a.id);
            fs.rmSync(paths.scratch(a.uid), { recursive: true, force: true });
            transition(a.id, 'ready');
            app.catalog?.reindex(a.item_id);
            if (a.has_audio && app.integrations?.aiConfig()?.transcribe_model && app.integrations.aiConfig().auto_transcribe) requestTranscript(a.id);
        },

        /** تفريغ صوتي ← ترجمة مصاحبة WebVTT + نص يدخل فهرس البحث. */
        async transcribe(job, a) {
            if (a.state !== 'ready' || !a.has_audio) return;
            setTranscriptState(a.id, 'running');
            const out = await app.integrations.transcribe(paths.original(a.uid, a.ext), { scratch: path.join(cfg.scratchDir, `${a.uid}-asr`) });
            const rel = `captions/${out.language || 'ar'}.vtt`;
            const dir = path.join(paths.renditionsDir(a.uid), 'captions');
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(paths.renditionsDir(a.uid), rel);
            fs.writeFileSync(`${file}.tmp`, toVtt(out.cues));
            fs.renameSync(`${file}.tmp`, file);
            run(db, "UPDATE assets SET captions = ?, transcript = ?, transcript_state = 'done', updated_at = ? WHERE id = ?", out.cues.length ? rel : null, out.text.slice(0, 2_000_000) || null, now(), a.id);
            app.catalog?.reindex(a.item_id);
            const after = getAsset(a.id);
            announce(after);
            app.notify?.asset(after, 'transcribed');
        },
    };

    function setTranscriptState(assetId, st) {
        run(db, 'UPDATE assets SET transcript_state = ?, updated_at = ? WHERE id = ?', st, now(), assetId);
        announce(getAsset(assetId));
    }
    /** يطلب تفريغاً صوتياً (مرة واحدة لكل ملف في الطابور). */
    function requestTranscript(assetId) {
        if (pendingJob(assetId, 'transcribe')) return false;
        setTranscriptState(assetId, 'queued');
        enqueue('transcribe', assetId, {}, { maxAttempts: 2 });
        return true;
    }

    /** بعد كل جودة: حزمة معاينة عند اكتمال الصغيرة، والحزمة النهائية عند اكتمال الكل. */
    function orchestrate(assetId) {
        const a = getAsset(assetId);
        if (!a || a.state !== 'transcoding') return;
        const rends = all(db, 'SELECT height, state FROM renditions WHERE asset_id = ?', assetId);
        const low = rends.filter((r) => r.height <= PREVIEW_MAX);
        const high = rends.filter((r) => r.height > PREVIEW_MAX);
        if (rends.every((r) => r.state === 'done')) {
            if (!pendingJob(assetId, 'package', (p) => !p.preview)) enqueue('package', assetId, { preview: false });
        } else if (high.length && low.length && low.every((r) => r.state === 'done') && !a.preview_packaged && !pendingJob(assetId, 'package', (p) => p.preview)) {
            enqueue('package', assetId, { preview: true }, { maxAttempts: 1 });
        }
    }

    const infoOf = (a) => ({ duration: a.duration, fps: a.fps, interlaced: !!a.interlaced, hasAudio: !!a.has_audio });

    /* ───────── العمّال ───────── */
    // ثلاثة مسارات: التحويل الثقيل، التفريغ الصوتي الطويل، والبقية (فحص/تحزيم/صور) حتى لا يحجب أحدها الآخر
    const busy = { transcode: 0, asr: 0, other: 0 };
    const LANE_SQL = "CASE type WHEN 'transcode' THEN 'transcode' WHEN 'transcribe' THEN 'asr' ELSE 'other' END";
    const inflight = new Set();
    const claim = db.prepare(`UPDATE jobs SET state = 'running', attempts = attempts + 1, started_at = datetime('now')
        WHERE id = (SELECT id FROM jobs WHERE state = 'queued' AND run_after <= ? AND ${LANE_SQL} = ? ORDER BY id LIMIT 1) RETURNING *`);

    function tick() {
        if (cfg.noWorkers || stopped || app.storage?.paused) return;
        for (const lane of ['transcode', 'asr', 'other']) {
            const limit = cfg.workers[lane] ?? 1;
            while (busy[lane] < limit) {
                const job = claim.get(Date.now(), lane);
                if (!job) break;
                busy[lane]++;
                const p = execute(job).finally(() => { busy[lane]--; inflight.delete(p); setImmediate(tick); });
                inflight.add(p);
            }
        }
    }

    async function execute(job) {
        const a = getAsset(job.asset_id);
        try {
            if (a) await handlers[job.type](job, a, JSON.parse(job.payload || '{}'));
            run(db, "UPDATE jobs SET state = 'done', finished_at = datetime('now'), error = NULL WHERE id = ?", job.id);
        } catch (e) {
            const msg = String(e?.message || e).slice(0, 4000);
            if (job.attempts < job.max_attempts) {
                run(db, "UPDATE jobs SET state = 'queued', error = ?, run_after = ? WHERE id = ?", msg, Date.now() + 15_000 * job.attempts, job.id);
            } else {
                run(db, "UPDATE jobs SET state = 'failed', finished_at = datetime('now'), error = ? WHERE id = ?", msg, job.id);
                // فشل حزمة المعاينة لا يُفشل الملف: الحزمة النهائية تأتي بعد اكتمال كل الجودات
                const previewOnly = job.type === 'package' && JSON.parse(job.payload || '{}').preview;
                // فشل التفريغ لا يمس الملف الجاهز
                if (job.type === 'transcribe') setTranscriptState(job.asset_id, 'failed');
                else if (!(e instanceof TransitionError) && !previewOnly) failAsset(job.asset_id, `${job.type}: ${msg}`);
            }
            app.log({ level: 'warn', msg: `job ${job.id} ${job.type} failed (attempt ${job.attempts}/${job.max_attempts})`, error: msg });
        }
    }

    let timer = null;
    let stopped = false;
    function start() {
        // ما كان قيد التشغيل عند إيقاف الخادم يعود للطابور
        run(db, "UPDATE jobs SET state = 'queued', run_after = 0 WHERE state = 'running'");
        run(db, "UPDATE renditions SET state = 'pending', progress = 0 WHERE state = 'processing'");
        timer = setInterval(tick, 2000);
        tick();
    }
    function stop() { stopped = true; clearInterval(timer); }

    /** للاختبارات والأوامر: يشغّل الطابور حتى يفرغ. */
    /** ينتظر انتهاء المهام الجارية فقط (دون بدء جديدة) — قبل تحويل التخزين. */
    async function settle(timeoutMs = 600_000) {
        const t0 = Date.now();
        while (inflight.size && Date.now() - t0 < timeoutMs) await Promise.race([...inflight, new Promise((r) => setTimeout(r, 1000))]);
        return !inflight.size;
    }
    async function drain(timeoutMs = 600_000) {
        const t0 = Date.now();
        for (;;) {
            run(db, "UPDATE jobs SET run_after = 0 WHERE state = 'queued'");
            tick();
            if (!inflight.size) {
                if (!one(db, "SELECT id FROM jobs WHERE state IN ('queued','running') LIMIT 1")) return;
            } else await Promise.race([...inflight]);
            if (Date.now() - t0 > timeoutMs) throw new Error('drain timeout');
            await new Promise((r) => setImmediate(r));
        }
    }

    return { transition, failAsset, ingest, retry, enqueue, summary, start, stop, drain, settle, tick, orchestrate, requestTranscript };
}

function hashFile(file) {
    return new Promise((resolve, reject) => {
        const h = crypto.createHash('sha256');
        fs.createReadStream(file, { highWaterMark: 8 * 1024 * 1024 }).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
    });
}

/* ───────── المسارات ───────── */
export function registerPipeline(r, app) {
    const { db } = app;
    const P = app.pipeline;
    const assetOr404 = (id) => one(db, 'SELECT a.*, i.collection_id FROM assets a JOIN items i ON i.id = a.item_id WHERE a.id = ?', Number(id)) || httpFail(404, 'not_found');

    r.get('/api/v1/pipeline', { tag: 'pipeline', summary: 'الملفات في مسار المعالجة (state=…)' }, (ctx) => {
        app.auth.need(ctx, 'pipeline', 'view');
        const q = ctx.query;
        const where = [];
        const args = [];
        if (q.state === 'active') where.push(`a.state IN (${IN_FLIGHT.map(() => '?').join(',')})`), args.push(...IN_FLIGHT);
        else if (q.state) where.push('a.state = ?'), args.push(q.state);
        const sc = app.resources.scopeWhere(ctx, app.resources.def('items'), 'items');
        if (sc.sql) where.push(sc.sql.replace('collection_id', 'i.collection_id')), args.push(...sc.args);
        const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const size = Math.min(Number(q.size) || 25, 200);
        const page = Math.max(Number(q.page) || 1, 1);
        const rows = all(db, `SELECT a.*, i.title_ar, i.title_en, i.id item_id FROM assets a JOIN items i ON i.id = a.item_id ${w} ORDER BY a.updated_at DESC LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size)
            .map((a) => ({ ...P.summary(a), title_ar: a.title_ar, title_en: a.title_en, attempts: a.attempts }));
        const counts = Object.fromEntries(all(db, `SELECT a.state, COUNT(*) n FROM assets a JOIN items i ON i.id = a.item_id ${sc.sql ? `WHERE ${sc.sql.replace('collection_id', 'i.collection_id')}` : ''} GROUP BY a.state`, ...sc.args).map((x) => [x.state, x.n]));
        return { rows, total: one(db, `SELECT COUNT(*) n FROM assets a JOIN items i ON i.id = a.item_id ${w}`, ...args).n, page, size, counts,
            queue: one(db, "SELECT SUM(state = 'queued') queued, SUM(state = 'running') running FROM jobs") };
    });

    r.get('/api/v1/assets/:id', { tag: 'pipeline', summary: 'ملف: البيانات الفنية والجودات وسجل الحالات' }, (ctx) => {
        const a = assetOr404(ctx.params.id);
        app.auth.need(ctx, 'items', 'view', { collectionId: a.collection_id });
        const probe = a.probe ? JSON.parse(a.probe) : null;
        return {
            ...P.summary(a), sha256: a.sha256, fps: a.fps, dar: a.dar, ext: a.ext, attempts: a.attempts, ready_at: a.ready_at, playable_at: a.playable_at, created_at: a.created_at,
            codecs: probe ? [...new Set(probe.streams.map((s) => s.codec_name).filter(Boolean))] : [],
            transitions: all(db, 'SELECT from_state, to_state, reason, at FROM asset_transitions WHERE asset_id = ? ORDER BY id', a.id),
            jobs: all(db, 'SELECT id, type, state, attempts, max_attempts, error, started_at, finished_at FROM jobs WHERE asset_id = ? ORDER BY id DESC LIMIT 30', a.id),
            media: app.delivery.urlsFor(a),
            transcript: a.transcript ? a.transcript.slice(0, 50_000) : null,
        };
    });

    r.post('/api/v1/assets/:id/transcribe', { tag: 'pipeline', summary: 'تفريغ صوتي للملف (يتطلب مزوّد ذكاء اصطناعي)' }, (ctx) => {
        const a = assetOr404(ctx.params.id);
        app.auth.need(ctx, 'items', 'update', { collectionId: a.collection_id });
        if (!app.integrations.aiConfig()?.transcribe_model) httpFail(409, 'ai_off');
        if (a.state !== 'ready') httpFail(409, 'transition');
        if (!a.has_audio) httpFail(409, 'no_audio');
        P.requestTranscript(a.id);
        app.audit.record(app.auth.actorOf(ctx), 'assets.transcribe', 'assets', a.id);
        return P.summary(one(db, 'SELECT * FROM assets WHERE id = ?', a.id));
    });

    r.put('/api/v1/assets/:id', { tag: 'pipeline', summary: 'تسمية الملف وترتيبه' }, async (ctx) => {
        const a = assetOr404(ctx.params.id);
        app.auth.need(ctx, 'items', 'update', { collectionId: a.collection_id });
        const b = await readJson(ctx.req, 5000);
        const label = 'label' in b ? (String(b.label || '').trim().slice(0, 120) || null) : a.label;
        const position = 'position' in b ? Math.max(0, Math.min(999, Number(b.position) || 0)) : a.position;
        run(db, 'UPDATE assets SET label = ?, position = ?, updated_at = ? WHERE id = ?', label, position, new Date().toISOString(), a.id);
        app.audit.record(app.auth.actorOf(ctx), 'assets.update', 'assets', a.id, { label: a.label, position: a.position }, { label, position });
        return P.summary(one(db, 'SELECT * FROM assets WHERE id = ?', a.id));
    });

    r.post('/api/v1/assets/:id/retry', { tag: 'pipeline', summary: 'إعادة معالجة ملف فاشل من البداية' }, (ctx) => {
        const a = assetOr404(ctx.params.id);
        app.auth.need(ctx, 'pipeline', 'update', { collectionId: a.collection_id });
        if (a.state !== 'failed') httpFail(409, 'transition');
        const out = P.retry(a.id);
        app.audit.record(app.auth.actorOf(ctx), 'assets.retry', 'assets', a.id, { state: 'failed', failure_reason: a.failure_reason }, { state: out.state });
        return P.summary(out);
    });

    r.del('/api/v1/assets/:id', { tag: 'pipeline', summary: 'حذف ملف وكل ما اشتُق منه (لا يُحذف أثناء المعالجة)' }, (ctx) => {
        const a = assetOr404(ctx.params.id);
        app.auth.need(ctx, 'items', 'delete', { collectionId: a.collection_id });
        if (IN_FLIGHT.includes(a.state)) httpFail(409, 'in_flight');
        fs.rmSync(path.dirname(app.paths.original(a.uid, a.ext)), { recursive: true, force: true });
        fs.rmSync(app.paths.renditionsDir(a.uid), { recursive: true, force: true });
        run(db, 'DELETE FROM assets WHERE id = ?', a.id);
        app.audit.record(app.auth.actorOf(ctx), 'assets.delete', 'assets', a.id, { uid: a.uid, original_name: a.original_name, sha256: a.sha256, size: a.size }, null);
        app.catalog.reindex(a.item_id);
        return { ok: true };
    });
}

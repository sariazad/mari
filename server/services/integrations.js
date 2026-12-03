// مرئي — طبقة التكامل (بنفس تصميم «تنظيم»): البريد (SMTP)، الرسائل النصية (محوّل HTTP)، Active Directory،
// الهوية الموحدة (OIDC)، التقويم (ICS)، Webhooks الصادرة، ومزوّد ذكاء اصطناعي متوافق مع OpenAI داخل الشبكة
// (اقتراح الوصف + تفريغ الكلام إلى نص وترجمة مصاحبة). الإعدادات مشفّرة في قاعدة البيانات، والأسرار لا تُعاد للواجهة.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { one, all, run } from '../db.js';
import { fail, readJson, send } from '../http.js';
import { decrypt, randomToken, sha256 } from '../security.js';
import { run as exec } from '../media/run.js';

export const INTEGRATION_KINDS = ['smtp', 'sms', 'ldap', 'oidc', 'calendar', 'webhook', 'ai', 'zoom'];
const SECRET_KEYS = ['password', 'client_secret', 'bind_password', 'api_key', 'secret', 'secret_token'];
export const WEBHOOK_EVENTS = ['item.created', 'item.workflow', 'item.published', 'item.unpublished', 'asset.ready', 'asset.failed', 'asset.transcribed', 'share.created', 'storage.low', 'storage.down'];
const UA = "Mari/1.0 (+KSU)";

export function makeIntegrations(app) {
    const { db } = app;
    const decode = (row) => { try { return JSON.parse(decrypt(app.keys.enc, row.config_enc) || '{}'); } catch { return {}; } };
    const config = (kind) => {
        const row = one(db, 'SELECT * FROM integrations WHERE kind = ? AND enabled = 1 ORDER BY id LIMIT 1', kind);
        return row ? { ...decode(row), __id: row.id } : null;
    };
    const logIt = (id, ok, action, message) => {
        if (!id) return;
        run(db, 'INSERT INTO integration_logs (integration_id, ok, action, message) VALUES (?,?,?,?)', id, ok ? 1 : 0, action, String(message || '').slice(0, 500));
        run(db, "UPDATE integrations SET status = ?, last_error = ?, last_sync = datetime('now') WHERE id = ?", ok ? 'ok' : 'error', ok ? null : String(message).slice(0, 300), id);
        if (!ok) app.log({ level: 'warn', msg: `integration ${id} ${action}: ${message}` });
    };
    const masked = (cfg) => Object.fromEntries(Object.entries(cfg).map(([k, v]) => [k, SECRET_KEYS.includes(k) && v ? '••••••' : v]));

    /* ───────── البريد ───────── */
    let transport = null, transportKey = '';
    async function mailer(c) {
        const { default: nodemailer } = await import('nodemailer');
        return nodemailer.createTransport({ host: c.host, port: Number(c.port || 587), secure: Number(c.port) === 465, auth: c.user ? { user: c.user, pass: c.password } : undefined, connectionTimeout: 15000, tls: { rejectUnauthorized: !c.insecure_tls } });
    }
    async function sendMail({ to, subject, html, text }) {
        const c = config('smtp');
        if (!c) { app.log({ msg: 'mail.logged', to: maskEmail(to), subject }); return { channel: 'log' }; }
        const key = JSON.stringify(c);
        if (!transport || key !== transportKey) { transport = await mailer(c); transportKey = key; }
        try {
            await transport.sendMail({ from: c.from || c.user, to, subject, html, text });
            logIt(c.__id, true, 'send', `mail → ${maskEmail(to)}`);
            return { channel: 'smtp' };
        } catch (e) { logIt(c.__id, false, 'send', e.message); throw e; }
    }

    /* ───────── الرسائل النصية: محوّل HTTP عام يناسب مزودي SMS المحليين ───────── */
    async function sendSms({ to, message }) {
        const c = config('sms');
        if (!c || c.provider !== 'http') { app.log({ msg: 'sms.logged', to: String(to).slice(0, 5) + '•••' }); return { channel: 'log' }; }
        const fill = (s) => String(s || '').replaceAll('{to}', encodeURIComponent(to)).replaceAll('{message}', encodeURIComponent(message)).replaceAll('{sender}', encodeURIComponent(c.sender || ''));
        const fillJson = (s) => String(s || '').replaceAll('{to}', JSON.stringify(String(to)).slice(1, -1)).replaceAll('{message}', JSON.stringify(message).slice(1, -1)).replaceAll('{sender}', c.sender || '');
        try {
            const headers = { 'Content-Type': c.content_type || 'application/json', 'User-Agent': UA };
            if (c.api_key) headers[c.auth_header || 'Authorization'] = (c.auth_prefix ?? 'Bearer ') + c.api_key;
            const method = c.method || 'POST';
            const r = await fetch(fill(c.url), { method, headers, body: method === 'GET' ? undefined : fillJson(c.body_template || '{"to":"{to}","message":"{message}","sender":"{sender}"}'), signal: AbortSignal.timeout(15000) });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            logIt(c.__id, true, 'send', 'sms sent');
            return { channel: 'sms' };
        } catch (e) { logIt(c.__id, false, 'send', e.message); throw e; }
    }
    /** أرقام تنبيهات الفريق المضبوطة في تكامل الرسائل النصية. */
    const alertNumbers = () => String(config('sms')?.alert_numbers || '').split(/[,،\s]+/).map((s) => s.trim()).filter(Boolean);

    /* ───────── Active Directory / LDAP ───────── */
    async function ldapClient(c) {
        const { Client } = await import('ldapts');
        return new Client({ url: c.url, timeout: 8000, connectTimeout: 8000, tlsOptions: c.insecure_tls ? { rejectUnauthorized: false } : undefined });
    }
    async function ldapAuthenticate(username, password) {
        const c = config('ldap');
        if (!c || !password) return null;
        const client = await ldapClient(c);
        try {
            await client.bind(c.bind_dn, c.bind_password);
            const u = username.replace(/@.*$/, '') || username;
            const filter = (c.user_filter || '(|(sAMAccountName={u})(userPrincipalName={u})(mail={u})(uid={u}))').replaceAll('{u}', ldapEscape(u));
            const { searchEntries } = await client.search(c.base_dn, { scope: 'sub', filter, attributes: ['dn', 'mail', 'displayName', 'cn', 'sAMAccountName', 'uid', 'memberOf'], sizeLimit: 2 });
            if (searchEntries.length !== 1) return null;
            const e = searchEntries[0];
            const userClient = await ldapClient(c);
            try { await userClient.bind(e.dn, password); } finally { await userClient.unbind().catch(() => {}); }
            logIt(c.__id, true, 'auth', 'bind ok');
            return {
                email: String(e.mail || `${e.sAMAccountName || e.uid}@${c.domain || 'ksu.edu.sa'}`).toLowerCase(), name: String(e.displayName || e.cn || username), username: String(e.sAMAccountName || e.uid || username),
                defaultRole: c.default_role, courses: coursesFromGroups([].concat(e.memberOf || []).map(String), c.course_pattern),
            };
        } catch (e) {
            if (!/invalid credentials|49/i.test(e.message)) logIt(c.__id, false, 'auth', e.message);
            return null;
        } finally { await client.unbind().catch(() => {}); }
    }
    async function ldapSearch(q, limit = 20) {
        const c = config('ldap');
        if (!c) fail(404, 'ldap_off');
        const client = await ldapClient(c);
        try {
            await client.bind(c.bind_dn, c.bind_password);
            const v = ldapEscape(q);
            const filter = `(&(|(objectClass=user)(objectClass=inetOrgPerson))(|(cn=*${v}*)(displayName=*${v}*)(mail=*${v}*)(sAMAccountName=*${v}*)(uid=*${v}*)))`;
            const { searchEntries } = await client.search(c.base_dn, { scope: 'sub', filter, attributes: ['mail', 'displayName', 'cn', 'department', 'sAMAccountName', 'uid'], sizeLimit: limit });
            logIt(c.__id, true, 'search', `${searchEntries.length} results`);
            return searchEntries.filter((e) => e.mail).map((e) => ({ name: String(e.displayName || e.cn), email: String(e.mail).toLowerCase(), username: String(e.sAMAccountName || e.uid || ''), department: e.department ? String(e.department) : null }));
        } catch (e) { logIt(c.__id, false, 'search', e.message); throw e; } finally { await client.unbind().catch(() => {}); }
    }

    /** إنشاء أو تحديث حساب قادم من AD أو SSO، ومزامنة مقرراته إن وُجدت. */
    function provisionUser({ email, name, username, source, defaultRole, courses }) {
        if (!email) fail(400, 'no_email');
        email = String(email).toLowerCase();
        let u = one(db, 'SELECT * FROM users WHERE email = ?', email);
        if (!u) {
            const id = Number(run(db, 'INSERT INTO users (name, email, username, source) VALUES (?,?,?,?)', name || email, email, username || null, source).lastInsertRowid);
            u = one(db, 'SELECT * FROM users WHERE id = ?', id);
            const role = defaultRole && defaultRole !== 'none' ? one(db, "SELECT id FROM roles WHERE key = ? AND key != 'super_admin'", defaultRole) : null;
            if (role) run(db, "INSERT OR IGNORE INTO user_roles (user_id, role_id, scope_type) VALUES (?, ?, 'all')", u.id, role.id);
            app.audit.record({ name: 'system' }, 'users.provision', 'users', u.id, null, { email, source });
        } else if (u.source !== 'local' && u.source !== source) run(db, 'UPDATE users SET source = ? WHERE id = ?', source, u.id);
        if (Array.isArray(courses)) syncCourses(u.id, courses, source);
        return one(db, 'SELECT * FROM users WHERE id = ?', u.id);
    }
    function syncCourses(userId, codes, source) {
        run(db, 'DELETE FROM course_members WHERE user_id = ? AND source = ?', userId, source);
        for (const code of [...new Set(codes)].slice(0, 200)) run(db, 'INSERT OR IGNORE INTO course_members (course_code, user_id, source) VALUES (?,?,?)', code, userId, source);
    }

    /* ───────── OIDC ───────── */
    const discoCache = new Map();
    async function oidcDiscovery(c) {
        const hit = discoCache.get(c.issuer);
        if (hit && Date.now() - hit.at < 3600_000) return hit.doc;
        const r = await fetch(`${c.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error(`discovery HTTP ${r.status}`);
        const doc = await r.json();
        discoCache.set(c.issuer, { doc, at: Date.now() });
        return doc;
    }
    async function oidcExchange(c, code, verifier, nonce, redirectUri) {
        const disc = await oidcDiscovery(c);
        const r = await fetch(disc.token_endpoint, {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: c.client_id, client_secret: c.client_secret || '', code_verifier: verifier }),
            signal: AbortSignal.timeout(10000),
        });
        const tok = await r.json().catch(() => ({}));
        if (!r.ok || !tok.id_token) { logIt(c.__id, false, 'token', tok.error || r.status); fail(401, 'sso_failed'); }
        const [h, p, s] = tok.id_token.split('.');
        const header = JSON.parse(Buffer.from(h, 'base64url').toString());
        const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
        const alg = { RS256: 'sha256', RS384: 'sha384', RS512: 'sha512', ES256: 'sha256' }[header.alg];
        if (!alg) fail(401, 'sso_alg');
        const jwks = await (await fetch(disc.jwks_uri, { signal: AbortSignal.timeout(10000) })).json();
        const jwk = jwks.keys.find((k) => k.kid === header.kid) || (jwks.keys.length === 1 ? jwks.keys[0] : null);
        if (!jwk) fail(401, 'sso_failed');
        const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
        const ok = crypto.verify(alg, Buffer.from(`${h}.${p}`), header.alg.startsWith('ES') ? { key, dsaEncoding: 'ieee-p1363' } : key, Buffer.from(s, 'base64url'));
        const audOk = Array.isArray(claims.aud) ? claims.aud.includes(c.client_id) : claims.aud === c.client_id;
        if (!ok || !audOk || claims.iss !== disc.issuer || !(claims.exp > Date.now() / 1000) || claims.nonce !== nonce) { logIt(c.__id, false, 'verify', 'id_token rejected'); fail(401, 'sso_failed'); }
        logIt(c.__id, true, 'login', 'sso ok');
        return { ...claims, courses: c.courses_claim ? [].concat(claims[c.courses_claim] || []).map(String) : undefined };
    }

    /* ───────── Webhooks الصادرة: موقّعة HMAC مع إعادة المحاولة ───────── */
    function emit(event, data) {
        for (const h of all(db, "SELECT * FROM integrations WHERE kind = 'webhook' AND enabled = 1")) {
            const c = decode(h);
            if (c.events?.length && !c.events.includes(event)) continue;
            run(db, 'INSERT INTO webhook_deliveries (integration_id, event, payload, next_at) VALUES (?,?,?,?)', h.id, event, JSON.stringify({ event, at: new Date().toISOString(), data }), Date.now());
        }
        setImmediate(() => deliverWebhooks().catch(() => {}));
    }
    const sign = (secret, body) => `sha256=${crypto.createHmac('sha256', secret || '').update(body).digest('hex')}`;
    let delivering = false;
    async function deliverWebhooks() {
        if (delivering) return;
        delivering = true;
        try {
            const due = all(db, "SELECT d.*, i.config_enc FROM webhook_deliveries d JOIN integrations i ON i.id = d.integration_id WHERE d.status = 'pending' AND d.next_at <= ? ORDER BY d.id LIMIT 20", Date.now());
            for (const d of due) {
                const c = decode(d);
                let status = 0;
                try {
                    const r = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'X-Mari-Event': d.event, 'X-Mari-Signature': sign(c.secret, d.payload), 'X-Mari-Delivery': String(d.id) }, body: d.payload, signal: AbortSignal.timeout(10000) });
                    status = r.status;
                } catch { status = 0; }
                const ok = status >= 200 && status < 300;
                const attempts = d.attempts + 1;
                const backoff = [60, 300, 1800, 7200][attempts - 1];
                run(db, 'UPDATE webhook_deliveries SET status = ?, attempts = ?, next_at = ?, last_status = ? WHERE id = ?', ok ? 'delivered' : backoff ? 'pending' : 'failed', attempts, Date.now() + (backoff || 0) * 1000, status, d.id);
                if (ok) run(db, "UPDATE integrations SET status = 'ok', last_error = NULL, last_sync = datetime('now') WHERE id = ?", d.integration_id);
                else if (!backoff) logIt(d.integration_id, false, 'deliver', `${d.event} failed after ${attempts} attempts (HTTP ${status})`);
            }
        } finally { delivering = false; }
    }

    /* ───────── التقويم: مواعيد النشر والانتهاء المجدولة (ICS) ───────── */
    function ics(entries) {
        const esc = (s) => String(s || '').replace(/[\\;,]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
        const dt = (s) => new Date(s).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        const host = new URL(app.cfg.publicUrl).host;
        const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//KSU//Mari//AR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Mari'];
        for (const e of entries) {
            lines.push('BEGIN:VEVENT', `UID:${e.uid}@${host}`, `DTSTAMP:${dt(new Date())}`, `DTSTART:${dt(e.start)}`, `DTEND:${dt(new Date(new Date(e.start).getTime() + 30 * 60_000))}`, `SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc(e.description)}`, `URL:${e.url}`, 'END:VEVENT');
        }
        lines.push('END:VCALENDAR');
        return lines.join('\r\n');
    }

    /* ───────── الذكاء الاصطناعي: نموذج لغوي + تفريغ صوتي (متوافق مع OpenAI، داخل الشبكة) ───────── */
    const aiConfig = () => { const c = config('ai'); return c && c.provider === 'openai_compatible' && c.base_url ? c : null; };
    const aiUrl = (c, p) => `${c.base_url.replace(/\/$/, '')}${p}`;
    const aiHeaders = (c) => ({ 'User-Agent': UA, ...(c.api_key ? { Authorization: `Bearer ${c.api_key}` } : {}) });
    async function aiComplete(prompt, { max = 600, json = false } = {}) {
        const c = aiConfig();
        if (!c || !c.model) fail(409, 'ai_off');
        try {
            const r = await fetch(aiUrl(c, '/chat/completions'), {
                method: 'POST', headers: { 'Content-Type': 'application/json', ...aiHeaders(c) },
                body: JSON.stringify({ model: c.model, max_tokens: max, temperature: 0.2, messages: [{ role: 'user', content: prompt }], ...(json ? { response_format: { type: 'json_object' } } : {}) }),
                signal: AbortSignal.timeout(60_000),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
            logIt(c.__id, true, 'complete', 'ok');
            return j.choices?.[0]?.message?.content || '';
        } catch (e) { logIt(c.__id, false, 'complete', e.message); fail(502, 'ai_failed'); }
    }
    /** يقترح وصفاً عربياً وإنجليزياً وكلمات مفتاحية من بيانات السجل وتفريغه الصوتي. لا يحفظ شيئاً. */
    async function suggest(item, { collection, fields, transcript }) {
        const facts = [
            `العنوان: ${item.title_ar}`, item.title_en ? `Title: ${item.title_en}` : null, `المجموعة: ${collection}`, item.catalog_number ? `رقم الفهرسة: ${item.catalog_number}` : null,
            ...fields.map((f) => `${f.label}: ${f.value}`), item.description_ar ? `الوصف الحالي: ${item.description_ar}` : null,
            transcript ? `مقتطف من التفريغ الصوتي:\n${transcript.slice(0, 6000)}` : null,
        ].filter(Boolean).join('\n');
        const out = await aiComplete(`أنت أخصائي أرشفة في جامعة الملك سعود. اكتب وصفاً أرشيفياً موضوعياً لهذه المادة المرئية اعتماداً على المعطيات فقط، دون اختلاق أسماء أو تواريخ غير مذكورة.
أعد JSON فقط بالمفاتيح: description_ar (فقرة من 2-4 جمل)، description_en (ترجمتها)، keywords (5-10 كلمات عربية).

${facts}`, { max: 700, json: true });
        const m = String(out).match(/\{[\s\S]*\}/);
        let j = {};
        try { j = JSON.parse(m ? m[0] : out); } catch { j = { description_ar: String(out).trim() }; }
        return { description_ar: String(j.description_ar || '').slice(0, 4000), description_en: String(j.description_en || '').slice(0, 4000), keywords: [].concat(j.keywords || []).map(String).slice(0, 15) };
    }

    /** تفريغ صوتي: الصوت على أجزاء 10 دقائق (mp3 أحادي 16kHz) ← /audio/transcriptions ← مقاطع زمنية مدمجة. */
    async function transcribe(input, { scratch, chunkSeconds = 600 }) {
        const c = aiConfig();
        if (!c || !c.transcribe_model) fail(409, 'ai_off');
        fs.rmSync(scratch, { recursive: true, force: true });
        fs.mkdirSync(scratch, { recursive: true });
        try {
            await exec([app.cfg.ffmpeg, '-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k',
                '-f', 'segment', '-segment_time', String(chunkSeconds), '-reset_timestamps', '1', path.join(scratch, 'part-%04d.mp3')], { timeoutMs: 3 * 3600_000 });
            const parts = fs.readdirSync(scratch).filter((f) => f.endsWith('.mp3')).sort();
            const cues = [];
            const texts = [];
            for (const [i, f] of parts.entries()) {
                const form = new FormData();
                form.append('file', new Blob([fs.readFileSync(path.join(scratch, f))], { type: 'audio/mpeg' }), f);
                form.append('model', c.transcribe_model);
                form.append('response_format', 'verbose_json');
                if (c.transcribe_language) form.append('language', c.transcribe_language);
                const r = await fetch(aiUrl(c, '/audio/transcriptions'), { method: 'POST', headers: aiHeaders(c), body: form, signal: AbortSignal.timeout(20 * 60_000) });
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j.error?.message || `transcription HTTP ${r.status}`);
                const offset = i * chunkSeconds;
                const segs = Array.isArray(j.segments) && j.segments.length ? j.segments : [{ start: 0, end: Math.min(chunkSeconds, j.duration || chunkSeconds), text: j.text || '' }];
                for (const s of segs) { const text = String(s.text || '').trim(); if (text) cues.push({ start: offset + Number(s.start || 0), end: offset + Number(s.end || s.start || 0), text }); }
                texts.push(String(j.text || segs.map((s) => s.text).join(' ')).trim());
            }
            logIt(c.__id, true, 'transcribe', `${parts.length} parts, ${cues.length} cues`);
            return { cues, text: texts.filter(Boolean).join('\n'), language: c.transcribe_language || null };
        } catch (e) { logIt(c.__id, false, 'transcribe', e.message); throw e; } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
    }

    /* ───────── اختبار الاتصال ───────── */
    async function test(id, body = {}) {
        const row = one(db, 'SELECT * FROM integrations WHERE id = ?', id) || fail(404, 'not_found');
        const c = { ...decode(row), __id: row.id };
        try {
            let message = 'ok';
            if (row.kind === 'smtp') {
                const t = await mailer(c);
                await t.verify();
                if (body.to) await t.sendMail({ from: c.from || c.user, to: body.to, subject: "Mar'i test — اختبار مرئي", text: 'SMTP OK' });
                message = body.to ? `sent to ${maskEmail(body.to)}` : 'SMTP verified';
            } else if (row.kind === 'sms') {
                if (c.provider !== 'http') message = 'log mode';
                else if (body.to) { await sendSms({ to: body.to, message: "Mar'i test — اختبار مرئي" }); message = 'sent'; } else message = `endpoint ${new URL(String(c.url).replaceAll('{to}', '0').replaceAll('{message}', 't').replaceAll('{sender}', '')).host}`;
            } else if (row.kind === 'ldap') {
                const client = await ldapClient(c);
                await client.bind(c.bind_dn, c.bind_password);
                await client.unbind();
                message = 'bind ok';
            } else if (row.kind === 'oidc') {
                discoCache.delete(c.issuer);
                message = `issuer ${(await oidcDiscovery(c)).issuer}`;
            } else if (row.kind === 'webhook') {
                const payload = JSON.stringify({ event: 'ping', at: new Date().toISOString() });
                const r = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'X-Mari-Event': 'ping', 'X-Mari-Signature': sign(c.secret, payload) }, body: payload, signal: AbortSignal.timeout(10000) });
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                message = `HTTP ${r.status}`;
            } else if (row.kind === 'calendar') {
                message = `${app.cfg.publicUrl}/api/public/calendar/${c.feed_token}.ics`;
            } else if (row.kind === 'zoom') {
                message = await app.zoom.test();
            } else if (row.kind === 'ai') {
                if (c.provider !== 'openai_compatible') message = 'off';
                else {
                    const r = await fetch(aiUrl(c, '/models'), { headers: aiHeaders(c), signal: AbortSignal.timeout(10000) });
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    const ids = ((await r.json()).data || []).map((m) => m.id);
                    const missing = [c.model, c.transcribe_model].filter((m) => m && ids.length && !ids.includes(m));
                    message = missing.length ? `connected; models not listed: ${missing.join(', ')}` : `connected (${ids.length} models)`;
                }
            }
            logIt(row.id, true, 'test', message);
            return { ok: true, message };
        } catch (e) {
            logIt(row.id, false, 'test', e.message);
            return { ok: false, message: e.message };
        }
    }

    return { config, decode, masked, logIt, sendMail, sendSms, alertNumbers, ldapAuthenticate, ldapSearch, provisionUser, oidcDiscovery, oidcExchange, emit, deliverWebhooks, ics, aiConfig, aiComplete, suggest, transcribe, test };
}

export const maskEmail = (e) => String(e || '').replace(/^(.{2}).*(@.*)$/, '$1•••$2');
/** هروب قيم فلاتر LDAP (RFC 4515). */
export const ldapEscape = (s) => String(s).replace(/[\\*()\0]/g, (ch) => '\\' + ch.charCodeAt(0).toString(16).padStart(2, '0'));
/** رموز المقررات من مجموعات AD، مثل النمط ^CN=COURSE-([A-Z]+\d+) ← PHYS101 */
export function coursesFromGroups(groups, pattern) {
    if (!pattern) return undefined;
    let rx;
    try { rx = new RegExp(pattern, 'i'); } catch { return undefined; }
    return groups.map((g) => g.match(rx)?.[1]).filter(Boolean).map((s) => s.toUpperCase());
}
/** ترجمة مصاحبة WebVTT من مقاطع زمنية. */
export function toVtt(cues) {
    const ts = (t) => { const ms = Math.max(0, Math.round(t * 1000)); const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
    return ['WEBVTT', '', ...cues.flatMap((c, i) => [String(i + 1), `${ts(c.start)} --> ${ts(Math.max(c.end, c.start + 0.5))}`, c.text.replace(/-->/g, '→'), ''])].join('\n');
}

/** المسارات: إدارة التكاملات، مفاتيح API، البحث في الدليل، الذكاء الاصطناعي، وموجز التقويم. */
export function registerIntegrations(r, app) {
    const { db } = app;
    const I = app.integrations;
    const view = (row) => ({ ...row, config_enc: undefined, config: I.masked(I.decode(row)) });

    r.get('/api/v1/integrations', { tag: 'integrations', summary: 'قائمة التكاملات' }, (ctx) => {
        app.auth.need(ctx, 'integrations', 'view');
        return { rows: all(db, 'SELECT * FROM integrations ORDER BY kind, id').map(view), kinds: INTEGRATION_KINDS, webhook_events: WEBHOOK_EVENTS };
    });
    const save = async (ctx, id) => {
        const body = await readJson(ctx.req);
        const before = id ? one(db, 'SELECT * FROM integrations WHERE id = ?', id) || fail(404, 'not_found') : null;
        app.auth.need(ctx, 'integrations', id ? 'update' : 'create');
        const kind = before?.kind || body.kind;
        if (!INTEGRATION_KINDS.includes(kind)) fail(422, 'invalid', { errors: [{ field: 'kind', code: 'option' }] });
        if (!before && kind !== 'webhook' && one(db, 'SELECT id FROM integrations WHERE kind = ?', kind)) fail(409, 'conflict');
        const cfg = { ...(before ? I.decode(before) : {}) };
        for (const [k, v] of Object.entries(body.config || {})) {
            if (SECRET_KEYS.includes(k) && v === '••••••') continue; // لم يتغير
            if (k === 'secret' && kind === 'webhook') continue; // يُولَّد في الخادم
            cfg[k] = typeof v === 'string' ? v.trim() : v;
        }
        if (kind === 'calendar' && !cfg.feed_token) cfg.feed_token = randomToken(18);
        if (kind === 'webhook' && !cfg.secret) cfg.secret = randomToken(24);
        for (const k of ['url', 'issuer', 'base_url', 'api_base', 'oauth_base']) if (cfg[k] && !/^(https?|ldaps?):\/\//.test(cfg[k])) fail(422, 'invalid', { errors: [{ field: k, code: 'url' }] });
        if (cfg.course_pattern) { try { new RegExp(cfg.course_pattern); } catch { fail(422, 'invalid', { errors: [{ field: 'course_pattern', code: 'pattern' }] }); } }
        const name = String(body.name || before?.name || kind).slice(0, 100);
        const enabled = body.enabled === undefined ? (before?.enabled ?? 1) : body.enabled ? 1 : 0;
        let newId = id;
        if (id) run(db, "UPDATE integrations SET name = ?, config_enc = ?, enabled = ?, status = CASE WHEN ? = 0 THEN 'disabled' WHEN status = 'disabled' THEN 'unknown' ELSE status END WHERE id = ?", name, app.encrypt(JSON.stringify(cfg)), enabled, enabled, id);
        else newId = Number(run(db, 'INSERT INTO integrations (kind, name, config_enc, enabled) VALUES (?,?,?,?)', kind, name, app.encrypt(JSON.stringify(cfg)), enabled).lastInsertRowid);
        app.audit.record(app.auth.actorOf(ctx), `integrations.${id ? 'update' : 'create'}`, 'integrations', newId, before ? { name: before.name, enabled: before.enabled } : null, { kind, name, enabled, config: I.masked(cfg) });
        return view(one(db, 'SELECT * FROM integrations WHERE id = ?', newId));
    };
    r.post('/api/v1/integrations', { tag: 'integrations', summary: 'إضافة تكامل' }, (ctx) => save(ctx, null));
    r.put('/api/v1/integrations/:id', { tag: 'integrations', summary: 'تعديل تكامل' }, (ctx) => save(ctx, Number(ctx.params.id)));
    r.del('/api/v1/integrations/:id', { tag: 'integrations', summary: 'حذف تكامل' }, (ctx) => {
        app.auth.need(ctx, 'integrations', 'delete');
        const before = one(db, 'SELECT id, kind, name FROM integrations WHERE id = ?', Number(ctx.params.id)) || fail(404, 'not_found');
        run(db, 'DELETE FROM integrations WHERE id = ?', before.id);
        app.audit.record(app.auth.actorOf(ctx), 'integrations.delete', 'integrations', before.id, before, null);
        return { ok: true };
    });
    r.post('/api/v1/integrations/:id/test', { tag: 'integrations', summary: 'اختبار الاتصال' }, async (ctx) => {
        app.auth.need(ctx, 'integrations', 'update');
        const res = await I.test(Number(ctx.params.id), await readJson(ctx.req));
        app.audit.record(app.auth.actorOf(ctx), 'integrations.test', 'integrations', ctx.params.id, null, res);
        return res;
    });
    r.get('/api/v1/integrations/:id/logs', { tag: 'integrations', summary: 'سجل العمليات والأخطاء' }, (ctx) => {
        app.auth.need(ctx, 'integrations', 'view');
        return { rows: all(db, 'SELECT * FROM integration_logs WHERE integration_id = ? ORDER BY id DESC LIMIT 100', Number(ctx.params.id)),
            deliveries: all(db, 'SELECT id, event, status, attempts, last_status, created_at FROM webhook_deliveries WHERE integration_id = ? ORDER BY id DESC LIMIT 50', Number(ctx.params.id)) };
    });

    /* البحث في Active Directory وإضافة شخص منه (لمستوى «أشخاص محددون») */
    r.get('/api/v1/directory/search', { tag: 'integrations', summary: 'بحث في Active Directory' }, async (ctx) => {
        if (!app.auth.can(ctx, 'items', 'update')) app.auth.need(ctx, 'users', 'create');
        const q = String(ctx.query.q || '').trim().slice(0, 60);
        if (q.length < 2) return { rows: [] };
        return { rows: await I.ldapSearch(q) };
    });
    r.post('/api/v1/directory/provision', { tag: 'integrations', summary: 'إنشاء حساب من الدليل (بلا دور إداري)' }, async (ctx) => {
        if (!app.auth.can(ctx, 'items', 'update')) app.auth.need(ctx, 'users', 'create');
        if (!I.config('ldap')) fail(404, 'ldap_off');
        const b = await readJson(ctx.req, 2000);
        const hit = (await I.ldapSearch(String(b.email || ''), 5)).find((x) => x.email === String(b.email || '').toLowerCase()) || fail(404, 'not_found');
        const u = I.provisionUser({ ...hit, source: 'ldap', defaultRole: 'none' });
        return { id: u.id, name: u.name, email: u.email };
    });

    /* مفاتيح API */
    r.get('/api/v1/api-keys', { tag: 'integrations', summary: 'مفاتيح API' }, (ctx) => {
        app.auth.need(ctx, 'integrations', 'view');
        return { rows: all(db, 'SELECT k.id, k.name, k.prefix, k.role_id, r.key role, k.last_used, k.revoked, k.created_at FROM api_keys k LEFT JOIN roles r ON r.id = k.role_id ORDER BY k.id DESC') };
    });
    r.post('/api/v1/api-keys', { tag: 'integrations', summary: 'إنشاء مفتاح API (يظهر مرة واحدة)' }, async (ctx) => {
        app.auth.need(ctx, 'integrations', 'create');
        const b = await readJson(ctx.req);
        const role = one(db, "SELECT id, key FROM roles WHERE id = ? AND key != 'super_admin'", Number(b.role_id));
        if (!role || !String(b.name || '').trim()) fail(422, 'invalid', { errors: [{ field: !role ? 'role_id' : 'name', code: 'required' }] });
        const key = `mrk_${randomToken(30)}`;
        const id = Number(run(db, 'INSERT INTO api_keys (name, prefix, key_hash, role_id, created_by) VALUES (?,?,?,?,?)', String(b.name).trim().slice(0, 80), key.slice(0, 10), sha256(key), role.id, ctx.actor.userId).lastInsertRowid);
        app.audit.record(app.auth.actorOf(ctx), 'api_keys.create', 'api_keys', id, null, { name: b.name, role: role.key });
        return { id, key };
    });
    r.del('/api/v1/api-keys/:id', { tag: 'integrations', summary: 'إلغاء مفتاح API' }, (ctx) => {
        app.auth.need(ctx, 'integrations', 'delete');
        run(db, 'UPDATE api_keys SET revoked = 1 WHERE id = ?', Number(ctx.params.id));
        app.audit.record(app.auth.actorOf(ctx), 'api_keys.revoke', 'api_keys', ctx.params.id);
        return { ok: true };
    });

    /* الذكاء الاصطناعي */
    r.get('/api/v1/ai/status', { tag: 'ai', summary: 'هل الاقتراح والتفريغ متاحان؟' }, () => { const c = I.aiConfig(); return { suggest: !!c?.model, transcribe: !!c?.transcribe_model }; });
    r.post('/api/v1/items/:id/ai/suggest', { tag: 'ai', summary: 'اقتراح وصف وكلمات مفتاحية (لا يُحفظ تلقائياً)' }, async (ctx) => {
        const it = app.catalog.itemFor(ctx, ctx.params.id, 'update');
        if (app.limited('ai:' + ctx.ip, 20, 60_000)) fail(429, 'slow_down');
        const c = one(db, 'SELECT name_ar, field_schema FROM collections WHERE id = ?', it.collection_id);
        const custom = JSON.parse(it.custom || '{}');
        const fields = JSON.parse(c.field_schema || '[]').filter((f) => custom[f.key] != null && custom[f.key] !== '').map((f) => ({ label: f.label_ar, value: custom[f.key] }));
        const transcript = all(db, 'SELECT transcript FROM assets WHERE item_id = ? AND transcript IS NOT NULL ORDER BY position, id', it.id).map((x) => x.transcript).join('\n');
        return I.suggest(it, { collection: c.name_ar, fields, transcript });
    });

    /* موجز التقويم (برمز سري في الرابط): مواعيد النشر والانتهاء القادمة والحديثة */
    r.get('/api/public/calendar/:file', { public: true, tag: 'integrations', summary: 'موجز ICS لمواعيد النشر' }, (ctx) => {
        const token = String(ctx.params.file).replace(/\.ics$/, '');
        if (!all(db, "SELECT * FROM integrations WHERE kind = 'calendar' AND enabled = 1").some((row) => I.decode(row).feed_token === token)) fail(404, 'not_found');
        const since = new Date(Date.now() - 30 * 86400_000).toISOString();
        const rows = all(db, "SELECT id, uid, title_ar, catalog_number, published_at, expires_at FROM items WHERE workflow IN ('approved','published') AND ((published_at >= ?) OR (expires_at >= ?))", since, since);
        const entries = rows.flatMap((i) => [
            i.published_at >= since ? { uid: `pub-${i.uid}`, start: i.published_at, title: `▶ ${i.title_ar}`, description: i.catalog_number || '', url: `${app.cfg.publicUrl}/app/items/${i.id}` } : null,
            i.expires_at && i.expires_at >= since ? { uid: `exp-${i.uid}`, start: i.expires_at, title: `■ ${i.title_ar}`, description: i.catalog_number || '', url: `${app.cfg.publicUrl}/app/items/${i.id}` } : null,
        ]).filter(Boolean);
        send(ctx.res, 200, I.ics(entries), { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-cache' });
    });
}

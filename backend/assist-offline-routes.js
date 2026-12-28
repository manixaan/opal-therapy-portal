'use strict';

/**
 * OFFLINE COPY OF OPAL ASSIST CHATS — the portal's half.
 *
 *   signed in, in a browser
 *     GET    /api/assist-offline/devices       my linked Macs
 *     POST   /api/assist-offline/devices       link one
 *     DELETE /api/assist-offline/devices/:id   unlink one; its copy is then wiped
 *   the Mac itself
 *     POST   /api/assist-offline/standing      may this Mac keep its copy? (no secret)
 *     POST   /api/assist-offline/copy          my recent chats
 *     POST   /api/assist-offline/additions     one question and answer written offline
 *
 * The Mac's secret opens these last two routes and nothing else in the portal,
 * and only for its owner's own chats. The Mac holds it encrypted under the
 * person's PIN. The account is looked up afresh each time, so suspending
 * someone, or a changed password, ends it at once.
 *
 * No model is called here. What a Mac sends has names hidden before it is
 * stored (assist/offline-chats.js), and it is never logged.
 */

const crypto = require('crypto');
const express = require('express');
const db = require('./database');
const { requireAuth, getPermissions } = require('./permissions');
const { offlineChatsConfig } = require('./opa-offline-config');
const { hideNames, storable, namesFor, tokensIn } = require('./assist/offline-chats');
const documents = require('./assist/assist-document');
const directory = require('./assist/identity-directory');
const caseload = require('./splose-caseload');
const { RETENTION_DAYS } = require('./assist-routes');
const log = require('./logger').createLogger('assist-offline');

const router = express.Router();
const { pool } = db;

const MAX_DEVICES = 5;
const MAX_CHATS = 50;
const MAX_MESSAGES = 100;
const UNUSED_MINUTES = 15; // a link never taken up lapses
const LIMIT = { user: 8000, answer: 16000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLIENT = /^splose:patient:([A-Za-z0-9_-]{1,40})$/;
const isUuid = (v) => typeof v === 'string' && UUID.test(v);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
/** Threads read in the order things were written, wherever that was. */
const IN_ORDER = 'COALESCE(written_offline_at, created_at), id';

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  log.error('assist offline route error', { code: err.code || err.name });
  if (!res.headersSent) res.status(500).json({ error: 'Internal error' });
});

const audit = (req, action, targetType, targetId, metadata = {}) => db.logAuditEvent({
  actorUserId: req.user.id, organisationId: req.user.organisation_id || null, action, targetType, targetId, metadata, ipAddress: req.ip,
}).catch(() => {});

router.use('/api/assist-offline', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// ── Linking, from the person's signed-in browser ────────────────────────────
const mayUse = (user) => !['read_only', 'pre_employee'].includes(user.role);
const signedIn = [requireAuth, (req, res, next) => (mayUse(req.user) ? next() : res.status(403).json({ error: 'Not available for this account' }))];

router.get('/api/assist-offline/devices', signedIn, safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, label, created_at AS "linkedAt", last_seen_at AS "lastSeenAt" FROM assist_offline_devices
      WHERE user_id = $1 AND revoked_at IS NULL AND last_seen_at IS NOT NULL ORDER BY created_at DESC`, [req.user.id]);
  res.json({ ...offlineChatsConfig(), devices: rows });
}));

router.post('/api/assist-offline/devices', signedIn, safe(async (req, res) => {
  if (!offlineChatsConfig().enabled) return res.status(403).json({ error: 'Offline chats are not switched on', code: 'off' });
  const { id, hash, label } = req.body || {};
  if (!isUuid(id) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return res.status(400).json({ error: 'Invalid link' });
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM assist_offline_devices WHERE user_id = $1 AND revoked_at IS NULL AND last_seen_at IS NOT NULL`, [req.user.id]);
  if (rows[0].n >= MAX_DEVICES) return res.status(409).json({ error: 'Too many linked Macs', code: 'too_many' });
  const added = await pool.query(
    `INSERT INTO assist_offline_devices (id, user_id, organisation_id, token_hash, label) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
    [id, req.user.id, req.user.organisation_id || null, hash, typeof label === 'string' ? label.trim().slice(0, 60) || null : null]);
  if (!added.rowCount) return res.status(409).json({ error: 'Already used', code: 'used' });
  await audit(req, 'assist.offline_linked', 'assist_offline_device', id);
  return res.json({ linked: true });
}));

router.delete('/api/assist-offline/devices/:id', signedIn, safe(async (req, res) => {
  const gone = isUuid(req.params.id) && await pool.query(
    'UPDATE assist_offline_devices SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [req.params.id, req.user.id]);
  if (!gone || !gone.rowCount) return res.status(404).json({ error: 'Not found' });
  await audit(req, 'assist.offline_unlinked', 'assist_offline_device', req.params.id);
  return res.json({ ok: true });
}));

// ── The Mac ─────────────────────────────────────────────────────────────────
/**
 * active  carry on
 * paused  keep the copy but do not open or refresh it
 * ended   delete the copy
 */
async function standingOf(id) {
  const { rows } = await pool.query(
    `SELECT *, (last_seen_at IS NULL AND created_at < NOW() - INTERVAL '${UNUSED_MINUTES} minutes') AS lapsed FROM assist_offline_devices WHERE id = $1`, [id]);
  const device = rows[0];
  if (!device || device.revoked_at || device.lapsed) return { standing: 'ended' };
  const user = await db.getUser(device.user_id);
  if (!user || user.is_active === false || (user.account_status || 'active') !== 'active' || !mayUse(user)
      // Whoever linked this may have been using the old password.
      || (user.password_changed_at && new Date(user.password_changed_at) > new Date(device.created_at))) return { standing: 'ended' };
  if (!offlineChatsConfig().enabled || user.must_change_password === true) return { standing: 'paused', device, user };
  user.permissions = getPermissions(user.role, user.permissions || []);
  return { standing: 'active', device, user };
}

// `service` lets the Mac tell a real answer from anything else before it acts on "ended".
const reply = (standing, extra = {}) => ({ service: 'opal-portal', standing, ...extra });

/** Open, as a locked Mac cannot show its secret. It learns one word about an id it already has. */
router.post('/api/assist-offline/standing', safe(async (req, res) => {
  const id = req.body && req.body.id;
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' });
  return res.json(reply((await standingOf(id)).standing));
}));

async function fromMac(req, res, next) {
  try {
    const m = /^Bearer ([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') || '');
    if (!m || !isUuid(m[1])) return res.status(401).json({ error: 'Not recognised' });
    const { rows } = await pool.query('SELECT token_hash FROM assist_offline_devices WHERE id = $1', [m[1]]);
    const given = Buffer.from(sha256(m[2]));
    if (!rows.length || !crypto.timingSafeEqual(given, Buffer.from(rows[0].token_hash))) return res.status(401).json({ error: 'Not recognised' });
    const { standing, device, user } = await standingOf(m[1]);
    if (standing !== 'active') return res.json(reply(standing));
    await pool.query('UPDATE assist_offline_devices SET last_seen_at = NOW() WHERE id = $1', [device.id]);
    req.user = user; req.device = device;
    return next();
  } catch (err) {
    log.error('assist offline device check failed', { code: err.code || err.name });
    return res.status(500).json({ error: 'Internal error' });
  }
}

function plain(row) {
  if (row.kind !== 'document' && row.kind !== 'casenote') return row.content;
  try { return documents.documentToText(JSON.parse(row.content)); } catch (_) { return ''; }
}

router.post('/api/assist-offline/copy', fromMac, safe(async (req, res) => {
  const all = (await pool.query(
    `SELECT id, title, client_ref, updated_at, expires_at, offline_id, offline_tokens FROM assist_conversations
      WHERE user_id = $1 AND expires_at > NOW() ORDER BY updated_at DESC`, [req.user.id])).rows;
  // Only clients this person may see today. If that can't be checked, client
  // chats are left out, and the Mac keeps the ones it already has.
  let clients = null;
  if (all.some((c) => c.client_ref)) {
    try { clients = new Map((await caseload.listOwnClients(req)).clients.map((c) => [`splose:patient:${c.id}`, c.fullName])); } catch (err) {
      // A firm "no" (no practitioner link, say) means no clients, not "could not check".
      clients = err instanceof caseload.CaseloadError ? new Map() : null;
    }
  }
  const chats = [];
  for (const c of all) {
    if (chats.length === MAX_CHATS) break;
    if (c.client_ref && !(clients && clients.get(c.client_ref))) continue;
    const { rows } = await pool.query(
      `SELECT * FROM (SELECT id, role, content, kind, created_at, written_offline_at FROM assist_messages WHERE conversation_id = $1
        ORDER BY COALESCE(written_offline_at, created_at) DESC, id DESC LIMIT ${MAX_MESSAGES}) m ORDER BY ${IN_ORDER}`, [c.id]);
    const names = await namesFor(c.offline_tokens);
    if (c.client_ref) names.CLIENT_1 = clients.get(c.client_ref);
    chats.push({
      id: c.id, offlineId: c.offline_id, title: c.title || 'Chat', clientRef: c.client_ref, client: c.client_ref ? names.CLIENT_1 : null,
      updatedAt: c.updated_at, expiresAt: c.expires_at, names,
      messages: rows.map((m) => ({ role: m.role, text: plain(m), at: m.written_offline_at || m.created_at, offline: !!m.written_offline_at })),
    });
  }
  await audit(req, 'assist.offline_copied', 'assist_offline_device', req.device.id, { chats: chats.length });
  return res.json(reply('active', {
    owner: req.user.id, name: req.user.display_name || req.user.name || 'You',
    chats, existing: all.map((c) => c.id), clientsUnavailable: !clients && all.some((c) => c.client_ref),
  }));
}));

const words = (list) => (Array.isArray(list) ? list.filter((w) => typeof w === 'string').slice(0, 50) : []);

/**
 * result  saved     stored, or was already
 *         review    the person must see this and agree first
 *         later     a check could not be made just now
 *         refused   it can't be made safe to store
 */
router.post('/api/assist-offline/additions', fromMac, safe(async (req, res) => {
  const b = req.body || {};
  const at = new Date(b.at);
  if (!isUuid(b.id) || !isUuid(b.chatId) || Number.isNaN(at.getTime())
      || typeof b.text !== 'string' || !b.text.trim() || b.text.length > LIMIT.user
      || typeof b.answer !== 'string' || !b.answer.trim() || b.answer.length > LIMIT.answer
      || (b.clientRef && !CLIENT.test(b.clientRef))) return res.status(400).json({ error: 'Invalid addition' });
  const answer = (result, extra) => res.json(reply('active', { result, ...extra }));
  const me = req.user.id;

  const find = (runner, lock = '') => runner.query(
    `SELECT * FROM assist_conversations WHERE user_id = $1 AND (id = $2 OR offline_id = $2) ORDER BY (id = $2) DESC LIMIT 1${lock}`, [me, b.chatId]);

  // Already stored, but the Mac never heard. It keeps its own words, as the names are not known here.
  const again = async (runner) => { const c = (await find(runner)).rows[0]; return answer('saved', { repeat: true, chatId: c && c.id }); };
  if ((await pool.query('SELECT 1 FROM assist_offline_turns WHERE user_id = $1 AND id = $2', [me, b.id])).rowCount) return again(pool);

  // These may ask Splose, so before the transaction and not during it.
  const people = await directory.load();
  let mine = false;
  if (b.clientRef && !(await find(pool)).rowCount) {
    try { mine = await caseload.loadOwnClient(req, CLIENT.exec(b.clientRef)[1]); } catch (err) { return answer(err instanceof caseload.CaseloadError ? 'refused' : 'later'); }
    if (!mine) return answer('refused');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One at a time per person: two tokens or two new chats must not be handed out twice.
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('assist-offline:' || $1::text, 0))`, [me]);
    const chat = (await find(client, ' FOR UPDATE')).rows[0] || null;
    const clientRef = chat ? chat.client_ref : (b.clientRef || null);
    if (clientRef) {
      // Without the client's name it can't be hidden, so nothing is stored.
      let name = null;
      try { name = await directory.byRef(clientRef); } catch (_) { /* later */ }
      if (!name) {
        await client.query('ROLLBACK');
        // Waiting only helps if the list was incomplete.
        return answer(people.partial || (people.stale || []).length || (people.notConnected || []).length ? 'later' : 'refused');
      }
      if (!chat && !mine) { await client.query('ROLLBACK'); return answer('later'); } // deleted this moment
    }
    const known = [...(clientRef ? [{ token: 'CLIENT_1', ref: clientRef, role: 'client' }] : []), ...((chat && chat.offline_tokens) || [])];
    const taken = new Set();
    if (chat) {
      const { rows } = await client.query('SELECT content FROM assist_messages WHERE conversation_id = $1', [chat.id]);
      rows.forEach((r) => tokensIn(r.content).forEach((t) => taken.add(t)));
    }
    const r = await hideNames({
      texts: [b.text, b.answer].map((s) => s.replace(/\0/g, '').trim()), known, taken, // Postgres refuses NUL
      confirmedNames: words(b.confirmedNames), ignoredWords: words(b.ignoredWords), reviewed: b.reviewed === true,
    });
    if (r.status !== 'clean') {
      await client.query('ROLLBACK');
      return answer(r.status, r.status === 'review' ? { words: r.words, preview: r.preview, listMissing: r.listMissing, notFound: r.notFound } : {});
    }

    const receipt = await client.query('INSERT INTO assist_offline_turns (user_id, id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [me, b.id]);
    if (!receipt.rowCount) { await client.query('ROLLBACK'); return again(client); }
    // The Mac's clock may be wrong. Never later than now, or it would sort after everything to come.
    const now = Date.now();
    const written = new Date(Math.min(now, Math.max(at.getTime(), now - RETENTION_DAYS * 86400000)));
    // Only references other than the client's own, which client_ref already holds.
    const tokens = JSON.stringify(storable(r.known).filter((k) => k.ref !== clientRef));
    let chatId = chat && chat.id;
    if (chat) {
      await client.query(`UPDATE assist_conversations SET updated_at = NOW(), expires_at = NOW() + ($2 || ' days')::interval, offline_tokens = $3 WHERE id = $1`, [chat.id, String(RETENTION_DAYS), tokens]);
    } else {
      chatId = (await client.query(
        `INSERT INTO assist_conversations (user_id, organisation_id, title, surface, client_ref, expires_at, offline_id, offline_tokens)
         VALUES ($1, $2, $3, 'web', $4, NOW() + ($5 || ' days')::interval, $6, $7) RETURNING id`,
        [me, req.user.organisation_id || null, r.texts[0].slice(0, 60), clientRef, String(RETENTION_DAYS), b.chatId, tokens])).rows[0].id;
    }
    await client.query(
      `INSERT INTO assist_messages (conversation_id, role, content, hidden_count, written_offline_at) VALUES ($1, 'user', $2, $3, $4)`, [chatId, r.texts[0], r.hiddenCount, written]);
    await client.query(
      `INSERT INTO assist_messages (conversation_id, role, content, written_offline_at) VALUES ($1, 'assistant', $2, $3)`, [chatId, r.texts[1], written]);
    await client.query('COMMIT');
    await audit(req, 'assist.offline_added', 'assist_conversation', chatId, { hiddenCount: r.hiddenCount, clientChat: !!clientRef, newChat: !chat });
    return answer('saved', { chatId, names: r.names });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); }
}));

module.exports = router;

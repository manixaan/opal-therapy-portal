'use strict';

/**
 * OUTLOOK PUSH SWEEP — portal → Outlook, reliably (migration 100, 1 Dec 2026).
 *
 * The portal holds the master copy. A portal-made event (source 'app') whose
 * Outlook create or update failed, or was held, waits here until it lands:
 *
 *   create  live, unlinked (outlook_id NULL), sync_status 'pending'/'error'
 *   update  linked, sync_status 'pending', last_modified_by 'app'
 *
 * Never: Splose-origin rows (owner decision — Splose events stay out of
 * Outlook), travel (travel-outlook-sync.js owns those), cancelled or deleted
 * rows, events before the person's sync-from date, people whose
 * portal_to_outlook is Off or "Sync manually" (unless that person pressed
 * Retry now), or anything while ENABLE_OUTLOOK_WRITE is off.
 *
 * Copies owed (23 Dec 2026): Smart Booking answers before Outlook does, so it
 * first writes an open sync_log row (action 'copy_owed', status 'pending').
 * It is closed only when Outlook matches the portal, and until then the sweep
 * settles that event whatever its type or date — a travel block, or one far
 * ahead or in the past, lost to a restart is still copied, and the Outlook
 * copy of a booking undone mid-write is still removed.
 *
 * No duplicates:
 *   - one sweep at a time: an in-process flag AND a Postgres advisory lock,
 *     so several app instances never push the same row together;
 *   - a fresh booking gets a grace period (its own request is still writing);
 *   - before a create, Outlook is read around the event: an event with the
 *     same start, end and title is LINKED, not copied — this is the recovery
 *     for "Graph created it, saving outlook_id failed" (a twin the delta sync
 *     imported meanwhile is released by updateEventOutlookId);
 *   - every create carries transactionId opal-<eventId>, which Graph uses to
 *     de-duplicate a retried POST.
 *
 * Failures back off per event (2 min doubling, capped at 6 h); a 429 or a
 * token failure stops that person's run and backs the person off. Each
 * outcome writes sync_log; after NOTIFY_AFTER failures the owner gets one
 * notification per event (storeNotification also dedupes per day).
 */

const DAY_MS = 86400000;
const SWEEP_INTERVAL_MS = 3 * 60 * 1000;
const CREATE_GRACE_MIN = 2;
const BACK_DAYS = 14;               // never reach further back than this
const BATCH = 25;                   // rows per person per run
const NOTIFY_AFTER = 5;
const BASE_BACKOFF_MS = 2 * 60 * 1000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
const USER_BACKOFF_MS = 15 * 60 * 1000;
const LOCK_KEY = 810100;            // pg advisory lock id for this sweep
const TOLERANCE_MIN = 1;

function defaultDeps() {
  /* eslint-disable global-require */
  return {
    db: require('./database'),
    outlookApi: require('./outlook-oauth'),
    flags: require('./feature-flags'),
    syncPrefs: require('./sync-preferences'),
    planWindow: require('./sync-backfill').planWindow,
    getValidAccessToken: (user) => require('./routes').getValidAccessToken(user),
    storeNotification: (userId, payload) => {
      try {
        const { storeNotification } = require('./app-routes');
        if (typeof storeNotification === 'function') return storeNotification(userId, payload);
      } catch (e) { /* not loaded */ }
      return Promise.resolve();
    },
  };
  /* eslint-enable global-require */
}

function backoffMs(attempts) {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

function perthIso(v) {
  const d = v instanceof Date ? v : new Date(v);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+08:00`;
}
function minutesApart(a, b) {
  const x = new Date(a).getTime(), y = new Date(b).getTime();
  return (isNaN(x) || isNaN(y)) ? Infinity : Math.abs(x - y) / 60000;
}
function isThrottle(err) { return !!err && Number(err.status) === 429; }
function isAuth(err) { return !!err && (Number(err.status) === 401 || Number(err.status) === 403); }

// Shared WHERE for "this portal event still needs to reach Outlook".
const OWED_SQL = `EXISTS (SELECT 1 FROM sync_log o WHERE o.event_id = e.id AND o.action = 'copy_owed' AND o.status = 'pending')`;
const OWED_DUE_SQL = `EXISTS (SELECT 1 FROM sync_log o WHERE o.event_id = e.id AND o.action = 'copy_owed' AND o.status = 'pending'
  AND o.created_at < NOW() - INTERVAL '${CREATE_GRACE_MIN} minutes')`;
const ELIGIBLE_SQL = `
  e.source = 'app'
  AND (COALESCE(e.event_type, '') <> 'travel' OR ${OWED_SQL})
  AND COALESCE(e.is_deleted, FALSE) = FALSE
  AND LOWER(COALESCE(e.status, '')) <> 'cancelled'
  AND (
    ${OWED_SQL} OR
    (e.outlook_id IS NULL AND e.sync_status IN ('pending', 'error'))
    OR (e.outlook_id IS NOT NULL AND e.sync_status = 'pending' AND e.last_modified_by = 'app')
  )`;

/** Rows due for a push for one person (a pure read). */
async function dueRows(db, userId, win, { ignoreBackoff = false } = {}) {
  const r = await db.pool.query(
    `SELECT e.id, e.title, e.start_time, e.end_time, e.location, e.outlook_id, e.sync_status,
            e.outlook_push_attempts, e.outlook_push_notified
       FROM events e
      WHERE e.user_id = $1 AND ${ELIGIBLE_SQL}
        AND ((e.start_time >= $2 AND e.start_time <= $3) OR ${OWED_SQL})
        AND (e.outlook_id IS NOT NULL OR e.created_at < NOW() - ($4 || ' minutes')::interval)
        AND (NOT ${OWED_SQL} OR ${OWED_DUE_SQL})
        AND ($5::boolean OR e.outlook_push_next_at IS NULL OR e.outlook_push_next_at <= NOW())
      ORDER BY e.start_time
      LIMIT ${BATCH}`,
    [userId, win.from, win.to, String(CREATE_GRACE_MIN), !!ignoreBackoff]);
  return r.rows;
}

/** Deleted or cancelled bookings whose Outlook copy still has to go (undone mid-write). */
async function dueRemovals(db, userId, { ignoreBackoff = false } = {}) {
  const r = await db.pool.query(
    `SELECT e.id, e.title, e.outlook_id, e.outlook_push_attempts, e.outlook_push_notified
       FROM events e
      WHERE e.user_id = $1 AND e.source = 'app' AND e.outlook_id IS NOT NULL
        AND (COALESCE(e.is_deleted, FALSE) OR LOWER(COALESCE(e.status, '')) = 'cancelled')
        AND ${OWED_DUE_SQL}
        AND ($2::boolean OR e.outlook_push_next_at IS NULL OR e.outlook_push_next_at <= NOW())
      ORDER BY e.start_time
      LIMIT ${BATCH}`, [userId, !!ignoreBackoff]);
  return r.rows;
}

/** Open the durable "Outlook copy owed" record (once per event). Throws if it cannot be written. */
async function openOwed(db, eventId) {
  await db.pool.query(
    `INSERT INTO sync_log (event_id, action, source, target, status)
     SELECT $1::uuid, 'copy_owed', 'app', 'outlook', 'pending'
      WHERE NOT EXISTS (SELECT 1 FROM sync_log WHERE event_id = $1::uuid AND action = 'copy_owed' AND status = 'pending')`, [eventId]);
}
/** Outlook matches the portal: nothing is owed any more. */
async function closeOwed(db, eventId) {
  await db.pool.query(
    `UPDATE sync_log SET status = 'success' WHERE event_id = $1 AND action = 'copy_owed' AND status = 'pending'`, [eventId]);
}

/**
 * Take an undone booking's copy out of Outlook. Already gone (404/410) counts
 * as done. The owed record stays open: harmless while the row is deleted, and
 * a restored booking is then copied again.
 */
async function removeCopy(deps, token, row) {
  try { await deps.outlookApi.deleteOutlookEvent(token, row.outlook_id); } catch (err) {
    if (![404, 410].includes(Number(err && err.status))) throw err;
  }
  await deps.db.pool.query(`UPDATE events SET outlook_id = NULL, outlook_push_attempts = 0, outlook_push_next_at = NULL WHERE id = $1 AND outlook_id = $2`,
    [row.id, row.outlook_id]);
}

/** The window one person's sweep reads: their sync window, at most BACK_DAYS back. */
function sweepWindow(deps, prefs, now) {
  const w = deps.planWindow(prefs.portal_to_outlook.syncFrom || null, now);
  const floor = now.getTime() - BACK_DAYS * DAY_MS;
  const from = Math.max(new Date(w.from).getTime(), floor);
  return { from: new Date(from).toISOString(), to: w.to };
}

async function logOutcome(db, eventId, action, status, message) {
  await db.pool.query(
    `INSERT INTO sync_log (event_id, action, source, target, status, error_message) VALUES ($1, $2, 'app', 'outlook', $3, $4)`,
    [eventId, action, status, message || null]).catch(() => {});
}

async function markFailed(deps, userId, row, err, now, action) {
  const attempts = (Number(row.outlook_push_attempts) || 0) + 1;
  const wait = isThrottle(err) && err.retryAfterSec ? Math.max(err.retryAfterSec * 1000, backoffMs(attempts)) : backoffMs(attempts);
  const notify = attempts >= NOTIFY_AFTER && !row.outlook_push_notified;
  await deps.db.pool.query(
    `UPDATE events SET outlook_push_attempts = $2, outlook_push_next_at = $3,
            outlook_push_notified = outlook_push_notified OR $4,
            write_error = $5, last_write_attempt_at = CURRENT_TIMESTAMP
      WHERE id = $1`,
    [row.id, attempts, new Date(now.getTime() + wait).toISOString(), notify, String(err && err.message || err).slice(0, 500)]).catch(() => {});
  await logOutcome(deps.db, row.id, action || (row.outlook_id ? 'updated' : 'created'), 'failed', err && err.message);
  if (notify) {
    await deps.storeNotification(userId, {
      type: 'outlook_writeback_failed',
      title: action === 'deleted' ? 'Removed booking still in Outlook' : 'Appointment not in Outlook yet',
      message: action === 'deleted' ? `"${row.title || 'A booking'}" was removed from the portal but is still in Outlook after ${attempts} tries. It will keep retrying; you can also delete it in Outlook.` : `"${row.title || 'An appointment'}" is saved in the portal but has not reached Outlook after ${attempts} tries. It will keep retrying; check your Outlook connection or use Retry now in Calendar Sync.`,
      severity: 'error',
      relatedEntity: 'integration',
      actionPayload: { action: 'reconnect_outlook' },
    }).catch(() => {});
  }
}

async function markDone(db, row) {
  await db.pool.query(
    `UPDATE events SET outlook_push_attempts = 0, outlook_push_next_at = NULL, outlook_push_notified = FALSE WHERE id = $1`,
    [row.id]).catch(() => {});
  await closeOwed(db, row.id).catch(() => {});
}

/**
 * Find an Outlook event that already IS this row (same start, end, title)
 * and is not held by another portal-made row. Returns its id or null.
 */
async function findExisting(deps, token, userId, row) {
  const from = new Date(new Date(row.start_time).getTime() - 60000).toISOString();
  const to = new Date(new Date(row.end_time).getTime() + 60000).toISOString();
  const list = await deps.outlookApi.getOutlookCalendarEvents(token, from, to);
  const title = String(row.title || '').trim();
  const cands = (list || []).filter(o => o && !o.isCancelled && o.type !== 'seriesMaster'
    && minutesApart(o.startTime, row.start_time) < TOLERANCE_MIN
    && minutesApart(o.endTime, row.end_time) < TOLERANCE_MIN
    && String(o.title || '').trim() === title);
  if (!cands.length) return null;
  const ids = cands.map(o => String(o.outlookId || o.id));
  // Held by a portal-made row (not a delta-imported twin) = someone else's copy.
  const held = await deps.db.pool.query(
    `SELECT outlook_id FROM events WHERE user_id = $1 AND outlook_id = ANY($2::text[])
        AND COALESCE(created_by_source, '') <> 'outlook'`, [userId, ids]);
  const heldSet = new Set(held.rows.map(x => String(x.outlook_id)));
  const free = ids.filter(id => !heldSet.has(id));
  return free.length === 1 ? free[0] : null;
}

async function pushRow(deps, token, userId, row) {
  const fields = {
    title: row.title, startTime: perthIso(row.start_time), endTime: perthIso(row.end_time), location: row.location || '',
  };
  if (row.outlook_id) {
    await deps.outlookApi.updateOutlookEvent(token, row.outlook_id, fields);
    // Only settle it if no newer portal edit arrived meanwhile.
    await deps.db.pool.query(
      `UPDATE events SET sync_status = 'synced', write_error = NULL, last_synced_to_outlook = CURRENT_TIMESTAMP
        WHERE id = $1 AND sync_status = 'pending'`, [row.id]);
    await logOutcome(deps.db, row.id, 'updated', 'success');
    return 'updated';
  }
  const existing = await findExisting(deps, token, userId, row);
  if (existing) {
    await deps.db.updateEventOutlookId(row.id, existing);
    await logOutcome(deps.db, row.id, 'created', 'success', 'linked to existing Outlook event');
    return 'linked';
  }
  const created = await deps.outlookApi.createOutlookEvent(token, {
    ...fields, categories: [], appEventId: row.id, transactionId: `opal-${row.id}`,
  });
  try {
    await deps.db.updateEventOutlookId(row.id, created.outlookId);
  } catch (saveErr) {
    // Outlook has it; the next sweep finds it by findExisting and links it.
    saveErr.message = `Created in Outlook but not linked: ${saveErr.message}`;
    throw saveErr;
  }
  await logOutcome(deps.db, row.id, 'created', 'success');
  return 'created';
}

const userBackoff = new Map();   // userId -> epoch ms; per instance
let running = false;

/** One person's sweep. Returns counts. */
async function sweepUser(deps, user, { now = new Date(), manual = false } = {}) {
  const stats = { userId: user.id, created: 0, linked: 0, updated: 0, removed: 0, failed: 0, skipped: null };
  const prefs = await deps.syncPrefs.effectiveOrNull(deps.db, user.id);
  if (!deps.syncPrefs.allows(prefs, 'portal_to_outlook', { manual })) { stats.skipped = 'held'; return stats; }
  if (!manual && (userBackoff.get(user.id) || 0) > now.getTime()) { stats.skipped = 'backoff'; return stats; }
  const rows = (await dueRows(deps.db, user.id, sweepWindow(deps, prefs, now), { ignoreBackoff: manual }))
    .filter(r => r.outlook_id || deps.syncPrefs.allows(prefs, 'portal_to_outlook', { manual, start: r.start_time }));
  const removals = await dueRemovals(deps.db, user.id, { ignoreBackoff: manual });
  if (!rows.length && !removals.length) return stats;

  let token;
  try {
    token = await deps.getValidAccessToken(user);
    if (!token) throw new Error('No Outlook access token');
  } catch (err) {
    userBackoff.set(user.id, now.getTime() + USER_BACKOFF_MS);
    stats.skipped = 'token';
    return stats;
  }

  for (const row of [...removals.map(r => ({ ...r, remove: true })), ...rows]) {
    try {
      if (row.remove) {
        await removeCopy(deps, token, row);
        stats.removed++;
        await logOutcome(deps.db, row.id, 'deleted', 'success');
        continue;
      }
      const outcome = await pushRow(deps, token, user.id, row);
      stats[outcome]++;
      await markDone(deps.db, row);
    } catch (err) {
      if (err && err.code === 'FEATURE_DISABLED') { stats.skipped = 'disabled'; break; }
      stats.failed++;
      await markFailed(deps, user.id, row, err, now, row.remove ? 'deleted' : undefined);
      if (isThrottle(err) || isAuth(err)) {
        const wait = isThrottle(err) && err.retryAfterSec ? err.retryAfterSec * 1000 : USER_BACKOFF_MS;
        userBackoff.set(user.id, now.getTime() + wait);
        stats.skipped = isThrottle(err) ? 'throttled' : 'auth';
        break;
      }
    }
  }
  return stats;
}

/**
 * Run the sweep. opts.userId limits it to one person (Retry now, which also
 * passes manual: true so backoff and "Sync manually" do not hold it).
 */
async function runSweep(opts = {}, deps = defaultDeps()) {
  const now = opts.now || new Date();
  if (!deps.flags.isOutlookWriteEnabled()) return { skipped: 'write_disabled', users: [] };
  if (running) return { skipped: 'running', users: [] };
  running = true;
  let client = null;
  try {
    client = await deps.db.pool.connect();
    const lock = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_KEY]);
    if (!lock.rows[0] || !lock.rows[0].ok) return { skipped: 'locked', users: [] };
    try {
      const users = await deps.db.pool.query(
        `SELECT * FROM users WHERE access_token IS NOT NULL AND COALESCE(is_active, TRUE) = TRUE
           AND ($1::uuid IS NULL OR id = $1::uuid)`, [opts.userId || null]);
      const out = [];
      for (const u of users.rows) {
        try { out.push(await sweepUser(deps, u, { now, manual: !!opts.manual })); } catch (err) {
          console.warn(`⚠️  Outlook push sweep failed for ${u.id}: ${err.message}`);
          out.push({ userId: u.id, error: true });
        }
      }
      return { skipped: null, users: out };
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    }
  } finally {
    if (client) client.release();
    running = false;
  }
}

/** Portal events of one person not (yet) in Outlook — for the "To check" list and tile marker. */
async function pendingFor(db, userId) {
  const r = await db.pool.query(
    `SELECT e.id, e.title, e.start_time, e.end_time, e.outlook_id, e.sync_status, e.write_error,
            e.outlook_push_attempts, e.outlook_push_next_at
       FROM events e
      WHERE e.user_id = $1 AND ${ELIGIBLE_SQL}
        AND e.start_time >= NOW() - INTERVAL '${BACK_DAYS} days'
      ORDER BY e.start_time
      LIMIT 200`, [userId]);
  return r.rows.map(x => ({
    id: x.id, title: x.title, start: x.start_time, end: x.end_time,
    kind: x.outlook_id ? 'update' : 'create',
    attempts: Number(x.outlook_push_attempts) || 0,
    nextAttemptAt: x.outlook_push_next_at, error: x.write_error || null,
  }));
}

function startTimer(deps) {
  const t = setInterval(() => { runSweep({}, deps).catch(err => console.warn('⚠️  Outlook push sweep:', err.message)); }, SWEEP_INTERVAL_MS);
  if (t.unref) t.unref();
  return t;
}

function _resetForTests() { userBackoff.clear(); running = false; }

module.exports = {
  openOwed, closeOwed, removeCopy, perthIso,
  runSweep, sweepUser, pendingFor, startTimer, backoffMs, dueRows,
  SWEEP_INTERVAL_MS, NOTIFY_AFTER, LOCK_KEY, _resetForTests, defaultDeps,
};

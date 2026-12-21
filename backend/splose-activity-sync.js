'use strict';

/**
 * REPORTS AND NON-FACE-TO-FACE WORK → SPLOSE SUPPORT ACTIVITIES — RECORDS ONLY
 * (first built 26 Nov 2026 on branch splose-billable-activities; revived 7 Dec
 * 2026 as records only, behind ENABLE_SPLOSE_SUPPORT_ACTIVITIES, off by default)
 *
 *   requested reports        → support activities, queued when booked, for the block's length
 *     (FCA, AT, progress report, support letter)
 *   non-face-to-face (case   → support activities, queued when the timer stops or the time is
 *     management, resource     entered, one per client, for that client's TIMED minutes
 *     prep, emails, calls)
 *   travel, case noting,     → never
 *   PD / supervision / lunch / custom, a non-face-to-face block with no client
 *
 * THE PORTAL IS THE SOLE INVOICER (owner, 30 Nov 2026). These copies exist so
 * Splose's record of the client's work is complete; nothing is billed from
 * them (billing/invoice-generation.js SPLOSE_ACTIVITIES_BILLED stays false, and
 * even if it were switched on, Opal's own copies are skipped by id).
 *
 * Gates, all fail closed: ENABLE_SPLOSE_SUPPORT_ACTIVITIES (exact 'true') and
 * ENABLE_SPLOSE_DRAFT_SYNC to queue anything; ENABLE_SPLOSE_WRITE to send
 * (splose-api.js createSupportActivity refuses without both write flags).
 *
 * Activities ride the same draft queue as appointments (payload.target =
 * 'activity'), so the Sync review, sync settings and auto-sync all apply.
 * A published activity's Splose id is kept on the event
 * (custom_metadata.sploseActivities: { <patientId>: { id, start, end } }),
 * never in events.splose_id — that column means "a Splose appointment", and
 * the watcher would read an activity id there as a deleted appointment.
 *
 * Splose's API can create a support activity but has no way to move or remove
 * one. A move, a re-timed block or a delete of a PUBLISHED activity is queued
 * straight away as a "change it in Splose by hand" item (status failed, the
 * instruction as its error) so it shows in the Sync review at once, with
 * Splose writes on or off; "Done in Splose" (POST /api/splose-sync/pending/:id/
 * done-by-hand) records the hand fix. Nothing is ever sent for such a row.
 */

const REPORT_KINDS = ['fca', 'at-report', 'progress-report', 'support-letter'];
const NF2F_ACTIVITY_KINDS = ['case-management', 'resource-prep', 'emails', 'phone-calls'];

/** Which Splose support-activity service a booking kind is, by name. Unique matches only. */
const SERVICE_HINT = {
  'fca':             /\bfca\b|functional capacity/i,
  'at-report':       /assistive tech|\bat\b/i,
  'progress-report': /progress report/i,
  'support-letter':  /support letter/i,
  'case-management': /case management/i,
  'resource-prep':   /resource/i,
  'emails':          /non[- ]?face|\bnf2f\b/i,
  'phone-calls':     /non[- ]?face|\bnf2f\b/i,
};

function bookingOf(ev) {
  return (ev && ev.custom_metadata && ev.custom_metadata.booking) || null;
}

/** PURE — 'report' | 'nf2f' | null: does this event go to Splose as a support activity? */
function activityGroup(ev) {
  const b = bookingOf(ev);
  if (!b) return null;
  if (REPORT_KINDS.includes(b.kind) && b.clientId) return 'report';
  if (NF2F_ACTIVITY_KINDS.includes(b.kind)) return 'nf2f';
  return null;
}

/** PURE — the Splose support-activity service for a kind, or null when none or several match. */
function serviceForKind(kind, services) {
  const hint = SERVICE_HINT[kind];
  if (!hint) return null;
  const live = (services || []).filter(s => s && !s.archived && /support\s*activit/i.test(String(s.for || '')));
  const hits = live.filter(s => hint.test(String(s.title || s.name || '')));
  return hits.length === 1 ? hits[0].id : null;
}

/**
 * PURE — the activities a non-face-to-face block should hold in Splose, per
 * client: [{ patientId, minutes }] (minutes 0 = should not exist). Uses the
 * billing timer's own split, so Splose shows exactly what Opal bills.
 */
function nf2fParts(ev, timerRow, T) {
  const clients = T.blockClients(ev);
  if (!clients.length) return [];
  const blockSecs = T.blockSeconds(ev);
  const zero = () => clients.map(c => ({ patientId: String(c.clientId), minutes: 0 }));
  if (!timerRow || timerRow.status === 'RUNNING') return null;   // not finished yet: nothing to say
  if (timerRow.resolution === 'DID_NOT_HAPPEN') return zero();
  const timed = T.elapsedSeconds(timerRow);
  if (!timerRow.resolution && timed < T.MIN_TIMED_SECONDS) return zero();
  const parts = T.clientParts(timerRow, clients, timed, blockSecs);
  const byId = new Map(parts.map(p => [String(p.clientId), Math.round((Number(p.seconds) || 0) / 60)]));
  return clients.map(c => ({ patientId: String(c.clientId), minutes: byId.get(String(c.clientId)) || 0 }));
}

function iso(d) { return new Date(d).toISOString(); }

function defaultDeps() {
  return {
    flags: require('./feature-flags'),
    syncPrefs: require('./sync-preferences'),
    draftSync: require('./splose-draft-sync'),
    T: require('./billing/nf2f-timer'),
    notifyQueued: (uid) => { try { require('./splose-sync-routes').notifyQueued(uid); } catch (_) { /* optional */ } },
  };
}

async function allowed(db, deps, userId, start) {
  if (!deps.flags.isSploseActivitiesEnabled()) return false;
  const prefs = await deps.syncPrefs.effectiveOrNull(db, userId);
  return deps.syncPrefs.allows(prefs, 'portal_to_splose', { manual: true, start });
}

async function loadEvent(db, eventId) {
  const { rows: [ev] } = await db.pool.query(
    `SELECT id, user_id, title, start_time, end_time, custom_metadata, is_deleted, splose_sync_ignored_at
       FROM events WHERE id = $1`, [eventId]);
  return ev || null;
}

/** { <patientId>: { id, start, end } } — what this event already holds in Splose. */
function published(ev) {
  const m = ev && ev.custom_metadata && ev.custom_metadata.sploseActivities;
  return m && typeof m === 'object' ? m : {};
}

function sameTimes(p, start, end) {
  return !!(p && p.start && p.end && Math.abs(new Date(p.start) - new Date(start)) < 60000
    && Math.abs(new Date(p.end) - new Date(end)) < 60000);
}

async function liveActivityRow(db, eventId, patientId) {
  const { rows } = await db.pool.query(
    `SELECT id, action FROM splose_sync_queue
      WHERE event_id = $1 AND status IN ('pending', 'failed')
        AND payload->>'target' = 'activity' AND payload->>'patientId' = $2 LIMIT 1`,
    [eventId, String(patientId)]);
  return rows[0] || null;
}

/** What the Sync review says for a published activity that changed. */
function byHandMessage(action) {
  return action === 'cancel'
    ? 'Splose cannot remove a support activity through its API — delete it in Splose by hand, then press Done in Splose'
    : 'Splose cannot change a support activity through its API — change its time in Splose by hand, then press Done in Splose';
}

/** PURE — is this queue row a "change it in Splose by hand" item? */
function isByHand(row) {
  const p = (row && row.payload) || {};
  return p.target === 'activity' && !!p.sploseActivityId && (row.action === 'update' || row.action === 'cancel');
}

/**
 * Bring the queue in line with what Splose should hold for one event.
 * `want` = [{ patientId, start, end }] (end null/equal start = should not exist).
 * Returns the number of queue rows written.
 */
async function reconcile(db, deps, ev, want, actorId) {
  const group = activityGroup(ev);
  const kind = (bookingOf(ev) || {}).kind;
  const pub = published(ev);
  let n = 0;
  for (const w of want) {
    const p = pub[w.patientId] || null;
    const live = await liveActivityRow(db, ev.id, w.patientId);
    const keep = !!w.end && new Date(w.end) > new Date(w.start);
    let action = null;
    if (keep) action = p ? 'update' : 'create';
    else if (p || live) action = 'cancel';
    // Already in Splose exactly like this: nothing to do — and a by-hand item
    // raised for a change that has since been undone is no longer needed.
    if (action === 'update' && sameTimes(p, w.start, w.end)) {
      if (live) {
        await db.pool.query(
          `UPDATE splose_sync_queue SET status = 'discarded', error = NULL, updated_at = NOW() WHERE id = $1`, [live.id]);
        n++;
      }
      continue;
    }
    if (!action) continue;
    const q = await deps.draftSync.enqueueChange(db, {
      userId: ev.user_id, createdBy: actorId || ev.user_id, eventId: ev.id, action,
      payload: { target: 'activity', group, bookingKind: kind, patientId: Number(w.patientId) || w.patientId,
        start: iso(w.start), end: keep ? iso(w.end) : iso(w.start), summary: ev.title,
        ...(p && p.id ? { sploseActivityId: String(p.id) } : {}) },
    });
    // Published already: Splose cannot be told. Raise the by-hand item now,
    // not on a publish that may never run (writes off) — it is never sent.
    if (q && isByHand(q)) {
      await db.pool.query(
        `UPDATE splose_sync_queue SET status = 'failed', error = $2, updated_at = NOW() WHERE id = $1`,
        [q.id, byHandMessage(q.action)]);
    }
    if (q) n++;
  }
  if (n) deps.notifyQueued(ev.user_id);
  return n;
}

/**
 * The user fixed a by-hand item in Splose: the event's record of what Splose
 * holds now matches what was asked (moved times, or no activity at all), and
 * the row leaves the queue as resolved by hand. Returns the row, or null.
 */
async function markDoneByHand(db, queueId, userId) {
  const { rows: [row] } = await db.pool.query(
    `SELECT * FROM splose_sync_queue WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'failed')`,
    [queueId, String(userId)]);
  if (!row || !isByHand(row)) return null;
  const pid = String(row.payload.patientId);
  if (row.action === 'cancel') {
    await db.pool.query(
      `UPDATE events SET custom_metadata = jsonb_set(COALESCE(custom_metadata, '{}'::jsonb), '{sploseActivities}',
              COALESCE(custom_metadata->'sploseActivities', '{}'::jsonb) - $2::text, true), updated_at = NOW()
        WHERE id = $1`, [row.event_id, pid]);
  } else {
    await db.pool.query(
      `UPDATE events SET custom_metadata = jsonb_set(COALESCE(custom_metadata, '{}'::jsonb), '{sploseActivities}',
              COALESCE(custom_metadata->'sploseActivities', '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb), true),
              updated_at = NOW()
        WHERE id = $1`,
      [row.event_id, pid, JSON.stringify({ id: String(row.payload.sploseActivityId), start: row.payload.start, end: row.payload.end })]);
  }
  const { rows: [done] } = await db.pool.query(
    `UPDATE splose_sync_queue SET status = 'done', resolution = 'by_hand', error = NULL, published_at = NOW(), updated_at = NOW()
      WHERE id = $1 RETURNING *`, [row.id]);
  await db.pool.query(
    `INSERT INTO sync_log (event_id, action, source, target, status, error_message)
     VALUES ($1, $2, 'app', 'splose', 'success', 'support activity changed in Splose by hand')`,
    [row.event_id, row.action === 'cancel' ? 'deleted' : 'updated']).catch(() => {});
  return done;
}

/** A requested report was booked (or moved): its activity covers the block. */
async function queueReport(db, eventId, actorId, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  if (!ev || ev.is_deleted || ev.splose_sync_ignored_at || activityGroup(ev) !== 'report') return 0;
  if (!(await allowed(db, deps, ev.user_id, ev.start_time))) return 0;
  const b = bookingOf(ev);
  return reconcile(db, deps, ev, [{ patientId: String(b.clientId), start: ev.start_time, end: ev.end_time }], actorId);
}

/** A non-face-to-face block's time changed (stop, allocation, resolve, move). */
async function queueNf2f(db, eventId, actorId, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  if (!ev || ev.is_deleted || ev.splose_sync_ignored_at || activityGroup(ev) !== 'nf2f') return 0;
  if (!(await allowed(db, deps, ev.user_id, ev.start_time))) return 0;
  const { rows: [row] } = await db.pool.query(`SELECT * FROM event_billing_timers WHERE event_id = $1`, [ev.id]);
  const parts = nf2fParts(ev, row || null, deps.T);
  if (!parts) return 0;
  const start = new Date(ev.start_time).getTime();
  return reconcile(db, deps, ev, parts.map(p => ({
    patientId: p.patientId, start: ev.start_time,
    end: p.minutes > 0 ? new Date(start + p.minutes * 60000) : null,
  })), actorId);
}

/** Patient ids this event holds in Splose (published) or has queued as an activity. */
async function heldPatients(db, ev) {
  const { rows } = await db.pool.query(
    `SELECT DISTINCT payload->>'patientId' AS pid FROM splose_sync_queue
      WHERE event_id = $1 AND status IN ('pending', 'failed') AND payload->>'target' = 'activity'`, [ev.id]);
  return [...new Set([...Object.keys(published(ev)), ...rows.map(r => r.pid).filter(Boolean)])];
}

/**
 * The event is no longer the kind of work its Splose activities record (Swap
 * type in place — G4-3): every activity it holds or has queued is cancelled —
 * a published one becomes a "change it in Splose by hand" item, a queued one
 * is dropped. Nothing new is created from a swap (it is a local edit).
 * `prevKind` is the booking kind before the swap.
 */
async function queueEventRetyped(db, eventId, actorId, prevKind, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  if (!ev || ev.is_deleted) return 0;
  const kind = (bookingOf(ev) || {}).kind || null;
  if (kind === prevKind) return 0;
  if (!deps.flags.isSploseActivitiesEnabled()) return 0;
  const pids = await heldPatients(db, ev);
  if (!pids.length) return 0;
  return reconcile(db, deps, ev, pids.map(pid => ({ patientId: pid, start: ev.start_time, end: null })), actorId);
}

/** The event moved or changed: re-derive what Splose should hold. */
async function queueEventChanged(db, eventId, actorId, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  const g = activityGroup(ev);
  if (g === 'report') return queueReport(db, eventId, actorId, deps);
  if (g === 'nf2f') return queueNf2f(db, eventId, actorId, deps);
  // No longer a support activity (swapped to another type) but Splose still
  // holds one for it: Splose has to be told by hand (G4-3), never silence.
  if (!ev || ev.is_deleted || !deps.flags.isSploseActivitiesEnabled()) return 0;
  const pids = await heldPatients(db, ev);
  if (!pids.length) return 0;
  return reconcile(db, deps, ev, pids.map(pid => ({ patientId: pid, start: ev.start_time, end: null })), actorId);
}

/** The event was deleted: every activity it holds or has queued is cancelled. */
async function queueEventDeleted(db, eventId, actorId, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  // Its current type may no longer be one (swapped since it was published, G4-3):
  // what it holds in Splose decides.
  if (!ev || (!activityGroup(ev) && !Object.keys(published(ev)).length)) return 0;
  if (!deps.flags.isSploseActivitiesEnabled()) return 0;
  const prefs = await deps.syncPrefs.effectiveOrNull(db, ev.user_id);
  if (!deps.syncPrefs.allowsLinked(prefs, 'portal_to_splose', { manual: true })) return 0;
  const { rows } = await db.pool.query(
    `SELECT DISTINCT payload->>'patientId' AS pid FROM splose_sync_queue
      WHERE event_id = $1 AND status IN ('pending', 'failed') AND payload->>'target' = 'activity'`, [ev.id]);
  const ids = new Set([...Object.keys(published(ev)), ...rows.map(r => r.pid).filter(Boolean)]);
  return reconcile(db, deps, ev, [...ids].map(pid => ({ patientId: pid, start: ev.start_time, end: null })), actorId);
}

module.exports = {
  REPORT_KINDS, NF2F_ACTIVITY_KINDS, SERVICE_HINT,
  activityGroup, serviceForKind, nf2fParts, isByHand, byHandMessage, markDoneByHand,
  queueReport, queueNf2f, queueEventChanged, queueEventDeleted, queueEventRetyped,
};

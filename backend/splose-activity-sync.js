'use strict';

/**
 * REPORTS AND NON-FACE-TO-FACE WORK → SPLOSE APPOINTMENTS — RECORDS ONLY
 * (support activities until 23 Dec 2026, when the practice made every Splose
 * service an appointment service: Splose's API can create, move and cancel an
 * appointment, but only read a support activity)
 *
 *   requested reports        → an appointment, queued when booked, for the block's length
 *     (FCA, AT, progress report, support letter)
 *   non-face-to-face (case   → appointments, queued when the timer stops or the time is
 *     management, resource     entered, one per client, for that client's TIMED minutes
 *     prep, emails, calls)
 *   travel, case noting,     → never
 *   PD / supervision / lunch / custom, a non-face-to-face block with no client
 *
 * THE PORTAL IS THE SOLE INVOICER (owner, 30 Nov 2026). These copies exist so
 * Splose's record of the client's work is complete; nothing is billed from them.
 *
 * Gates, all fail closed: ENABLE_SPLOSE_SUPPORT_ACTIVITIES (exact 'true'; the
 * name is historical — it switches these copies on) and ENABLE_SPLOSE_DRAFT_SYNC
 * to queue anything; ENABLE_SPLOSE_APPOINTMENT_COPIES and ENABLE_SPLOSE_WRITE to
 * send. Until the former is 'true' the queued copies are HELD (isHeld): they
 * stay in the review, untouched, and neither auto-sync nor a person can send one.
 *
 * Copies ride the session queue as their own rows (payload.target = 'activity',
 * one live row per client — index 120), so the Sync review, sync settings and
 * auto-sync all apply. A published copy is kept on the event as
 *   custom_metadata.sploseActivities: { <patientId>: { id, start, end, as: 'appointment' } }
 * never in events.splose_id: that column is ONE appointment that IS the event
 * (a block can have several clients, and a copy cancelled in Splose must not
 * delete the portal's block). So everything that asks "does the portal know
 * this Splose appointment?" must also ask copyAppointmentIds(), or a copy
 * comes back as a new booking.
 *
 * A record WITHOUT `as` is a real support activity made before 23 Dec 2026.
 * Splose still cannot move or remove those: a change to one is queued as a
 * "change it in Splose by hand" item (status failed) and never sent.
 */

const REPORT_KINDS = ['fca', 'at-report', 'progress-report', 'support-letter'];
const NF2F_ACTIVITY_KINDS = ['case-management', 'resource-prep', 'emails', 'phone-calls'];

const COPY_AS = 'appointment';

/** Which Splose service a booking kind is, by name: the first pattern that matches any service. */
const CASE_MANAGEMENT = /case management/i;
const NON_FACE = /non[- ]?face|\bnf2f\b/i;
const SERVICE_HINT = {
  'fca':             [/\bfca\b|functional capacity/i],
  'at-report':       [/assistive tech|\bat\b/i],
  'progress-report': [/progress report/i],
  'support-letter':  [/support letter/i],
  'case-management': [CASE_MANAGEMENT],
  'resource-prep':   [/resource/i],
  // Splose has no service of their own for these: they are case management.
  'emails':          [NON_FACE, CASE_MANAGEMENT],
  'phone-calls':     [NON_FACE, CASE_MANAGEMENT],
};

function bookingOf(ev) {
  return (ev && ev.custom_metadata && ev.custom_metadata.booking) || null;
}

/** PURE — 'report' | 'nf2f' | null: is this event copied to Splose as a record? */
function activityGroup(ev) {
  const b = bookingOf(ev);
  if (!b) return null;
  if (REPORT_KINDS.includes(b.kind) && b.clientId) return 'report';
  if (NF2F_ACTIVITY_KINDS.includes(b.kind)) return 'nf2f';
  return null;
}

/** PURE — an Early Intervention service, by name or by its Early Childhood item code (0118). */
function isEarlyInterventionService(s) {
  return /early\s*intervention|under\s*9/i.test(String(s.title || s.name || '')) || /_0118_/.test(String(s.code || ''));
}

/** PURE — a live service that can be booked as an appointment. */
function isAppointmentService(s) {
  return !!s && !s.archived && !/support\s*activit/i.test(String(s.for || ''));
}

/**
 * PURE — the Splose appointment service for a kind, or null when none or
 * several match. `ei` (true / false / null = age unknown) picks between the
 * standard and the Early Intervention service when Splose has both.
 */
function serviceForKind(kind, services, ei = null) {
  const live = (services || []).filter(isAppointmentService);
  for (const hint of SERVICE_HINT[kind] || []) {
    const hits = live.filter(s => hint.test(String(s.title || s.name || '')));
    if (!hits.length) continue;
    const own = ei === null ? hits : hits.filter(s => isEarlyInterventionService(s) === ei);
    const pick = own.length ? own : hits;
    return pick.length === 1 ? pick[0].id : null;
  }
  return null;
}

/**
 * Early intervention for one client on this work's day, decided as invoicing
 * decides it (billing/early-intervention.js): true / false, or null when the
 * date of birth is not known.
 */
async function earlyInterventionFor(db, { userId, patientId, start, meta }) {
  const EI = require('./billing/early-intervention');
  const { rows } = await db.pool.query(
    `SELECT to_char(bp.date_of_birth, 'YYYY-MM-DD') AS dob
       FROM billing_profiles bp JOIN users u ON u.organisation_id = bp.organisation_id
      WHERE u.id = $1 AND bp.client_id = $2`, [userId, String(patientId)]);
  const serviceDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth' }).format(new Date(start));
  return EI.decide({ dob: rows[0] ? rows[0].dob : null, serviceDate,
    override: EI.overrideFor({ custom_metadata: meta }, patientId) }).ei;
}

/** PURE — is this stored record an appointment copy (not an old support activity)? */
function isAppointmentCopy(rec) { return !!(rec && rec.id && rec.as === COPY_AS); }

/**
 * Which of these Splose appointment ids are the portal's own copies, or the
 * extra one of a booking sent twice: neither is ever a new booking here. Old
 * support-activity ids never count: they are a different number series.
 */
async function copyAppointmentIds(q, ids) {
  if (!ids || !ids.length) return new Set();
  const r = await q.query(
    `/* splose-appointment-copies */
     SELECT DISTINCT a.value->>'id' AS copy_id
       FROM events e
       CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(e.custom_metadata->'sploseActivities') = 'object'
                                          THEN e.custom_metadata->'sploseActivities' ELSE '{}'::jsonb END) a
      WHERE e.custom_metadata ? 'sploseActivities'
        AND a.value->>'as' = 'appointment' AND a.value->>'id' = ANY($1::text[])
     UNION SELECT splose_appointment_id FROM splose_change_alerts
      WHERE kind = 'created' AND fingerprint = 'duplicate' AND splose_appointment_id = ANY($1::text[])
        -- not once a session has taken it as its own appointment
        AND NOT EXISTS (SELECT 1 FROM events h WHERE h.splose_id = splose_change_alerts.splose_appointment_id AND h.is_deleted IS NOT TRUE)`, [ids.map(String)]);
  return new Set(((r && r.rows) || []).map(x => x.copy_id).filter(Boolean).map(String));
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
    `SELECT id, user_id, title, start_time, end_time, custom_metadata, is_deleted, splose_id, splose_sync_ignored_at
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

/** What the Sync review says for an old support activity that changed. */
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

/** PURE — is this queue row a copy that must wait (sending copies is switched off)? */
function isHeld(row, sendEnabled) {
  return !sendEnabled && !!row && !!row.payload && row.payload.target === 'activity' && !isByHand(row);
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
    // Wanted again before its cancellation was sent: a pending cancel would
    // otherwise win over this change and Splose would lose the work.
    if (action === 'update' && isAppointmentCopy(p) && live && live.action === 'cancel') {
      await db.pool.query(
        `UPDATE splose_sync_queue SET status = 'discarded', error = NULL, updated_at = NOW() WHERE id = $1`, [live.id]);
    }
    const q = await deps.draftSync.enqueueChange(db, {
      userId: ev.user_id, createdBy: actorId || ev.user_id, eventId: ev.id, action,
      payload: { target: 'activity', group, bookingKind: kind, patientId: Number(w.patientId) || w.patientId,
        start: iso(w.start), end: keep ? iso(w.end) : iso(w.start), summary: ev.title,
        ...(p && p.id ? (isAppointmentCopy(p) ? { sploseAppointmentId: String(p.id) } : { sploseActivityId: String(p.id) }) : {}) },
    });
    // An old support activity: Splose cannot be told. Raise the by-hand item now,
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

/** A requested report was booked (or moved): its copy covers the block. */
async function queueReport(db, eventId, actorId, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  if (!ev || ev.is_deleted || ev.splose_sync_ignored_at || activityGroup(ev) !== 'report') return 0;
  if (ev.splose_id) return 0;   // the event is itself a Splose appointment: a copy would be a second one
  if (!(await allowed(db, deps, ev.user_id, ev.start_time))) return 0;
  const b = bookingOf(ev);
  return reconcile(db, deps, ev, [{ patientId: String(b.clientId), start: ev.start_time, end: ev.end_time }], actorId);
}

/** A non-face-to-face block's time changed (stop, allocation, resolve, move). */
async function queueNf2f(db, eventId, actorId, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  if (!ev || ev.is_deleted || ev.splose_sync_ignored_at || activityGroup(ev) !== 'nf2f') return 0;
  if (ev.splose_id) return 0;   // as above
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
 * type in place — G4-3): every copy it holds or has queued is cancelled — an
 * old support activity becomes a "change it in Splose by hand" item, a queued
 * one is dropped. Returns how many need fixing by hand. Nothing new is created from a swap (it is a local edit).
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
  await reconcile(db, deps, ev, pids.map(pid => ({ patientId: pid, start: ev.start_time, end: null })), actorId);
  const pub = published(ev);
  return pids.filter(pid => pub[pid] && !isAppointmentCopy(pub[pid])).length;
}

/** The event moved or changed: re-derive what Splose should hold. */
async function queueEventChanged(db, eventId, actorId, deps = defaultDeps()) {
  const ev = await loadEvent(db, eventId);
  const g = activityGroup(ev);
  if (g === 'report') return queueReport(db, eventId, actorId, deps);
  if (g === 'nf2f') return queueNf2f(db, eventId, actorId, deps);
  // No longer copied work (swapped to another type) but Splose still holds a
  // copy of it: that copy has to go (G4-3), never silence.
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
  COPY_AS, isAppointmentService, isEarlyInterventionService, earlyInterventionFor, isAppointmentCopy, copyAppointmentIds,
  activityGroup, serviceForKind, nf2fParts, isByHand, isHeld, byHandMessage, markDoneByHand,
  queueReport, queueNf2f, queueEventChanged, queueEventDeleted, queueEventRetyped,
};

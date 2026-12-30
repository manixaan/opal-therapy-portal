'use strict';

/**
 * SPLOSE DRAFT-AND-PUBLISH SYNC (migration 058)
 *
 * The portal is the only door for client appointments. Every create, move or
 * cancel made in the calendar is queued here as a pending change; the user
 * reviews the week and presses "Sync Splose", and the publisher walks the
 * queue one call at a time under Splose's 60-calls-a-minute limit.
 *
 * A watcher runs the other way: it reads Splose every couple of minutes and
 * records any appointment that was cancelled, moved, deleted or created
 * inside Splose without coming through the portal, so the user can be told
 * and asked whether the change was valid.
 *
 * Everything that decides something is a pure function at the top of this
 * file (coalesceChange, planPublish, detectExternalChanges,
 * summariseError) and is unit-tested without a database or network. The
 * factories below take their collaborators as arguments.
 */

// ── Pure rules ───────────────────────────────────────────────────────────────

/**
 * Merge a new change into whatever is already pending for the same event.
 *   returns { action, payload }   → write/replace the pending row
 *   returns 'discard'             → nothing to publish any more; drop the row
 */
function coalesceChange(existing, incoming) {
  if (!incoming || !incoming.action) return null;
  const inc = { action: incoming.action, payload: incoming.payload || {} };
  if (!existing) return inc;
  const ex = { action: existing.action, payload: existing.payload || {} };

  if (ex.action === 'create') {
    if (inc.action === 'cancel') {
      // Sent once with no clear answer: Splose may hold it, so it must be looked for and cancelled there.
      if ((ex.payload._sends || []).length) return { action: 'cancel', payload: { ...ex.payload, ...inc.payload } };
      return 'discard';     // never reached Splose
    }
    return { action: 'create', payload: { ...ex.payload, ...inc.payload } };
  }
  if (ex.action === 'update') {
    if (inc.action === 'cancel') return { action: 'cancel', payload: { ...ex.payload, ...inc.payload } };
    return { action: 'update', payload: { ...ex.payload, ...inc.payload } };
  }
  // A pending cancel wins over anything that follows it.
  return { action: 'cancel', payload: { ...ex.payload, ...inc.payload } };
}

/**
 * Bookkeeping kept inside a queue row's payload, never sent to Splose:
 *   _sends  [{ start, end, serviceId, at }] — creates sent whose answer never
 *           came back (crash, timeout, gateway error). Splose may hold them.
 *   _later  { action, payload } — a change made while the row was being sent.
 *   _reinstated  when the session, cancelled here, was brought back: an earlier
 *           send of it that is cancelled in Splose is no reason not to book it again.
 * Callers that copy an old payload, or send overrides, never carry it over.
 */
function withoutBookkeeping(payload) {
  const { _sends, _later, _reinstated, ...rest } = payload || {};
  return rest;
}

/** Was this booking sent with no clear answer, so Splose may hold it (or, on a cancel, still hold it)? */
function maybeInSplose(row) {
  return !!row && (row.action === 'create' || row.action === 'cancel') && !row.splose_id && (((row.payload || {})._sends) || []).length > 0;
}

/** What a row becomes once the change made while it was being sent is folded in. */
function foldLater(row) {
  const { _later, ...payload } = row.payload || {};
  return _later ? coalesceChange({ action: row.action, payload }, _later) : { action: row.action, payload };
}

/** Did Splose clearly refuse this write? Anything else (no answer, 5xx) may have been saved. */
function clearlyRefused(err) {
  if (err && err.code === 'FEATURE_DISABLED') return true;
  const st = err && err.response && err.response.status;
  return st >= 400 && st < 500 && st !== 408;
}

const ACTION_ORDER = { cancel: 0, update: 1, create: 2 };

/**
 * Cancels first (free the slots), then moves, then creates; each by start.
 * Last, a cancel with no Splose number: it only looks for what was left there,
 * and a new booking for the same time takes its own appointment first.
 */
function planPublish(rows) {
  const order = (r) => (r.action === 'cancel' && maybeInSplose(r) ? 8 : ACTION_ORDER[r.action] ?? 9);
  return [...rows].sort((a, b) => {
    const oa = order(a), ob = order(b);
    if (oa !== ob) return oa - ob;
    const sa = (a.payload && a.payload.start) || '', sb = (b.payload && b.payload.start) || '';
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
}

/** Never leak Splose payloads or stack traces into a stored error. */
function summariseError(err) {
  if (!err) return 'Unknown error';
  if (err.code === 'FEATURE_DISABLED') return 'Splose writing is switched off in this environment';
  if (err.code === 'CANCELLATION_REASON_REQUIRED') return 'Choose a cancellation reason';
  if (err.code === 'ACTIVITY_MANUAL') return String(err.message).slice(0, 200);
  if (err.code === 'ACTIVITIES_DISABLED') return String(err.message).slice(0, 200);
  if (err.code === 'CLAIM_LOST') return 'Sending was interrupted, so this was not sent. Send it again';
  const status = err.response && err.response.status;
  if (status === 429) return 'Splose asked us to slow down (rate limit)';
  if (status === 401 || status === 403) return 'Splose rejected the practice API key';
  if (status === 404) return 'Splose no longer has this appointment';
  if (status === 409) return 'Splose already has this appointment in that state';
  if (status === 400 || status === 422) {
    const d = err.response.data;
    const msg = d && (d.message || d.error || (Array.isArray(d.errors) && d.errors.map(e => e.message || e).join('; ')));
    return 'Splose rejected the appointment' + (msg ? ': ' + String(msg).slice(0, 160) : '');
  }
  if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') return 'Splose did not answer in time';
  return String(err.message || 'Failed').slice(0, 200);
}

function isCancelledAppointment(appt) {
  const ps = appt.patients || appt.appointmentPatients || [];
  if (!ps.length) return false;
  return ps.every(p => /cancel/i.test(String(p.status || '')));
}

function minutesApart(aIso, bIso) {
  const a = new Date(aIso).getTime(), b = new Date(bIso).getTime();
  if (isNaN(a) || isNaN(b)) return 0;
  return Math.abs(a - b) / 60000;
}

/**
 * Compare Splose against the portal for one window.
 *
 *   localEvents        rows: { id, user_id, splose_id, start_time, end_time, title }
 *                      (non-deleted events that carry a Splose id)
 *   sploseAppointments normalised appointments in the same window
 *   pendingEventIds    Set of event ids with a live queue row — their local
 *                      times are ahead of Splose on purpose, so no 'moved'
 *   now                Date, injected for tests
 *   recentHours        how young a Splose appointment must be to count as
 *                      'created' in Splose (history is not an alert)
 *
 * Returns [{ kind, sploseAppointmentId, eventId, userId, practitionerId,
 *            fingerprint, details }]
 */
function detectExternalChanges({ localEvents, sploseAppointments, pendingEventIds, now, recentHours = 24, graceMinutes = 3 }) {
  const pending = pendingEventIds || new Set();
  const nowMs = (now || new Date()).getTime();
  const bySplose = new Map();
  for (const a of sploseAppointments || []) bySplose.set(String(a.id), a);
  const known = new Set();
  const alerts = [];

  for (const ev of localEvents || []) {
    if (!ev.splose_id) continue;
    known.add(String(ev.splose_id));
    // A soft-deleted local event is the portal's own cancellation: its Splose
    // appointment is known (so it is never re-imported as "created") and
    // nothing about it is a Splose-side change.
    if (ev.is_deleted) continue;
    // Cancelled in the portal (Cancel, not Delete): the cancel is the portal's own.
    if (String(ev.status || '').toLowerCase() === 'cancelled') continue;
    const appt = bySplose.get(String(ev.splose_id));
    const base = { eventId: ev.id, userId: ev.user_id, sploseAppointmentId: String(ev.splose_id) };
    if (!appt) {
      alerts.push({ ...base, kind: 'deleted', fingerprint: 'deleted',
        details: { title: ev.title, start: ev.start_time, end: ev.end_time } });
      continue;
    }
    if (isCancelledAppointment(appt)) {
      const p = (appt.patients || [])[0] || {};
      alerts.push({ ...base, kind: 'cancelled', practitionerId: appt.practitionerId,
        fingerprint: 'cancelled:' + (p.cancellationReason || ''),
        details: { title: ev.title, start: ev.start_time, end: ev.end_time,
          reason: p.cancellationReason || null, note: p.cancellationNote || null } });
      continue;
    }
    if (pending.has(ev.id)) continue;
    // Just written by the portal: give Splose a moment to reflect it before
    // reading a difference as a Splose-side move.
    if (ev.last_synced_to_splose && nowMs - new Date(ev.last_synced_to_splose).getTime() < graceMinutes * 60000) continue;
    if (minutesApart(ev.start_time, appt.start) >= 1 || minutesApart(ev.end_time, appt.end) >= 1) {
      alerts.push({ ...base, kind: 'moved', practitionerId: appt.practitionerId,
        fingerprint: 'moved:' + appt.start + '/' + appt.end,
        details: { title: ev.title, from: { start: ev.start_time, end: ev.end_time },
          to: { start: appt.start, end: appt.end } } });
    }
  }

  for (const a of sploseAppointments || []) {
    if (known.has(String(a.id))) continue;
    if (pending.has('splose:' + String(a.id))) continue; // the portal is cancelling it right now
    if (isCancelledAppointment(a)) continue;
    const created = a.createdAt ? new Date(a.createdAt).getTime() : NaN;
    if (isNaN(created) || nowMs - created > recentHours * 3600000) continue;
    alerts.push({ kind: 'created', sploseAppointmentId: String(a.id), eventId: null, userId: null,
      practitionerId: a.practitionerId, fingerprint: 'created:' + a.start + '/' + a.end,
      details: { start: a.start, end: a.end, serviceId: a.serviceId, locationId: a.locationId, createdAt: a.createdAt,
        patientId: ((a.patients || [])[0] || {}).patientId || null } });
  }
  return alerts;
}

/**
 * Which events may be offered to Splose (SQL, for alias `a`): booked in the
 * portal, or made in Outlook and then confirmed in Blocks to review as a
 * direct client session (9 Dec 2026). A guessed block is not enough: it is
 * held out of invoicing until someone confirms it, and out of Splose too.
 */
function sploseOfferableSql(a = 'e') {
  return `(${a}.created_by_source = 'app' OR (${a}.created_by_source = 'outlook'
    AND ${a}.custom_metadata->'booking'->>'group' = 'direct'
    AND EXISTS (SELECT 1 FROM event_block_reviews br WHERE br.event_id = ${a}.id AND br.status = 'confirmed')))`;
}

/** PURE — the JS side of sploseOfferableSql for rows that carry `confirmed_outlook_session`. */
function isSploseOfferable(ev) {
  return !!ev && (ev.created_by_source === 'app' || (ev.created_by_source === 'outlook' && ev.confirmed_outlook_session === true));
}

/**
 * Client sessions that never reached Splose and have nothing queued: a client
 * session (client_id set, booked in the portal or a confirmed Outlook block)
 * with no splose_id and no live queue row. Pure; the watcher feeds it rows and
 * live queue event ids.
 */
function detectUnlinked({ localEvents, pendingEventIds }) {
  const pending = pendingEventIds || new Set();
  return (localEvents || [])
    // An event the owner chose to ignore (080) is never offered again.
    .filter(ev => ev && !ev.splose_id && ev.client_id && isSploseOfferable(ev) && !ev.is_deleted && !ev.splose_sync_ignored_at && !pending.has(ev.id))
    .map(ev => ({
      kind: 'unlinked', eventId: ev.id, userId: ev.user_id, practitionerId: null,
      // No Splose id exists yet; the local id keys the alert so it is recorded once.
      sploseAppointmentId: 'local:' + ev.id, fingerprint: 'unlinked',
      details: { title: ev.title, start: ev.start_time, end: ev.end_time, clientId: ev.client_id },
    }));
}

// ── Whose appointment is it? ─────────────────────────────────────────────────

const LANDS_WITHIN_MS = 60 * 60000;   // far longer than any send can take; a later one was booked by somebody

/** Could this send have made that appointment, by when it was made (5 minutes' grace for the two clocks)? null = not known. */
function madeBySend(s, appt) {
  const at = s.at ? new Date(s.at).getTime() : NaN, made = appt.createdAt ? new Date(appt.createdAt).getTime() : NaN;
  if (isNaN(at) || isNaN(made)) return null;
  return made >= at - 5 * 60000 && made <= at + LANDS_WITHIN_MS;
}
const sameTimes = (s, appt) => !!(appt.start && appt.end) && minutesApart(s.start, appt.start) < 1 && minutesApart(s.end, appt.end) < 1;

/**
 * An appointment in Splose the portal does not know by number: is it one of ours?
 *   { eventId, link: true }          a booking here sent it and never heard back
 *   { eventId, cancelledHere: true } the same, but the booking has since gone here (a person cancels it in Splose)
 *   { eventId, mine: true }          a report copy, or a booking kept out of Splose
 *   … waiting: true                  and a change still queued here will take it up
 *   { eventId, duplicateOf }         that booking already has another appointment there
 *   null                             somebody made it in Splose
 * Taking one of ours for a new booking would bill the session twice.
 * `appt`: { id, start, end, serviceId?, createdAt?, patients | patientId }.
 */
async function ownAppointment(q, userId, appt, { isLive = () => true } = {}) {
  const patients = (appt.patients ? appt.patients.map(p => p.patientId) : [appt.patientId]).filter(x => x != null).map(String);
  if (!userId || !patients.length || !appt.start || !appt.end) return null;
  const { rows } = await q.query(
    `SELECT q.payload, q.action, q.status, e.id, e.splose_id, e.splose_sync_ignored_at, (e.is_deleted IS TRUE OR LOWER(COALESCE(e.status, '')) = 'cancelled') AS gone
       FROM splose_sync_queue q JOIN events e ON e.id = q.event_id
      WHERE q.user_id = $1 AND q.status <> 'done' AND q.payload->>'patientId' = ANY($2::text[])
        AND jsonb_array_length(COALESCE(q.payload->'_sends', '[]'::jsonb)) > 0
      ORDER BY q.created_at DESC`, [userId, patients]);
  const hits = rows.filter(r => r.payload._sends.some(s => sameTimes(s, appt) && madeBySend(s, appt) !== false
    && (s.serviceId == null || appt.serviceId == null || String(s.serviceId) === String(appt.serviceId))));
  // Two bookings can fit: the one it is already linked to, then one that still wants it, before one cancelled here.
  const hit = hits.find(r => r.splose_id && String(r.splose_id) === String(appt.id))
    || hits.find(r => !r.gone && !(r.payload.target === 'activity' ? r.action === 'cancel' : r.splose_id)) || hits[0];
  if (hit) {
    const live = ['pending', 'publishing', 'failed'].includes(hit.status);
    if (hit.payload.target === 'activity') {
      return hit.action === 'cancel' ? { eventId: hit.id, mine: true, cancelledHere: true } : { eventId: hit.id, mine: true, waiting: live };
    }
    if (hit.splose_id && String(hit.splose_id) === String(appt.id)) return null;
    if (hit.splose_id && !hit.gone) return { eventId: hit.id, duplicateOf: String(hit.splose_id) };
    if (hit.gone) return { eventId: hit.id, cancelledHere: true };
    return hit.splose_sync_ignored_at ? { eventId: hit.id, mine: true } : { eventId: hit.id, link: true };
  }
  // Same therapist, client and start as a session already linked to another appointment that still stands.
  const { rows: twins } = await q.query(
    `SELECT id, splose_id FROM events
      WHERE user_id = $1 AND client_id = ANY($2::text[]) AND splose_id IS NOT NULL AND splose_id <> $4 AND is_deleted IS NOT TRUE
        AND LOWER(COALESCE(status, '')) <> 'cancelled' AND start_time = ($3::timestamptz AT TIME ZONE 'UTC')`,
    [userId, patients, new Date(appt.start).toISOString(), String(appt.id)]);
  const twin = twins.find(t => isLive(String(t.splose_id)));
  return twin ? { eventId: twin.id, duplicateOf: String(twin.splose_id) } : null;
}

/**
 * Does cancelling or deleting this booking leave anything to cancel in Splose?
 * Yes when it is linked, still queued, or its last change was discarded after
 * a send whose answer never came (Splose may hold it).
 */
async function mayNeedCancel(db, eventId, sploseId) {
  if (sploseId) return true;
  const { rows: [last] } = await db.pool.query(
    `SELECT status, payload FROM splose_sync_queue WHERE event_id = $1 AND COALESCE(payload->>'target', '') <> 'activity'
      ORDER BY (status IN ('pending', 'publishing', 'failed')) DESC, created_at DESC, updated_at DESC LIMIT 1`, [eventId]);
  if (!last) return false;
  return ['pending', 'publishing', 'failed'].includes(last.status) || (last.status === 'discarded' && ((last.payload || {})._sends || []).length > 0);
}

// ── Queue ────────────────────────────────────────────────────────────────────

/**
 * Record a draft change for an event, merging into any live pending row.
 * Returns the resulting row, or null when the change cancelled itself out.
 */
async function enqueueChange(db, { userId, createdBy, eventId, action, payload: given, reinstated = false }) {
  const payload = withoutBookkeeping(given);
  // "Ignore permanently" (080): this booking is never written to Splose, so
  // no edit, move or re-queue may put it back in the queue.
  const ign = await db.pool.query(
    `SELECT splose_sync_ignored_at FROM events WHERE id = $1`, [eventId]);
  if (ign && ign.rows && ign.rows[0] && ign.rows[0].splose_sync_ignored_at) return null;
  // A report / non-face-to-face copy (splose-activity-sync.js) is its own row per client;
  // an appointment change never merges into one, nor the other way round.
  const isActivity = !!(payload && payload.target === 'activity');
  const { rows } = isActivity
    ? await db.pool.query(
      `SELECT id, action, payload, status FROM splose_sync_queue
        WHERE event_id = $1 AND status IN ('pending', 'publishing', 'failed')
          AND payload->>'target' = 'activity' AND payload->>'patientId' = $2 LIMIT 1`,
      [eventId, String(payload.patientId)])
    : await db.pool.query(
      `SELECT id, action, payload, status FROM splose_sync_queue
        WHERE event_id = $1 AND status IN ('pending', 'publishing', 'failed')
          AND COALESCE(payload->>'target', '') <> 'activity' LIMIT 1`,
      [eventId]);
  const existing = rows[0] || null;
  if (existing && existing.status === 'publishing') {
    // Being sent right now: keep this change beside it; it follows once the
    // answer is in. If the send ended (or another edit landed) meanwhile, look again.
    const was = (existing.payload && existing.payload._later) || null;
    const later = coalesceChange(was, { action: action === 'create' ? 'update' : action, payload });
    const r = await db.pool.query(
      `UPDATE splose_sync_queue SET payload = jsonb_set(payload, '{_later}', $2::jsonb)
        WHERE id = $1 AND status = 'publishing' AND COALESCE(payload->'_later', 'null'::jsonb) = $3::jsonb RETURNING *`,
      [existing.id, JSON.stringify(later), JSON.stringify(was)]);
    return r.rows[0] || enqueueChange(db, { userId, createdBy, eventId, action, payload, reinstated });
  }
  if (!existing && (action === 'create' || action === 'cancel')) {
    // The last one for this booking was dropped by a person after an unclear
    // answer: Splose may still hold it, so this one looks there before sending.
    const { rows: [last] } = await db.pool.query(
      `SELECT action, status, payload FROM splose_sync_queue
        WHERE event_id = $1 AND COALESCE(payload->>'target', '') = $2 AND ($2 <> 'activity' OR payload->>'patientId' = $3)
        ORDER BY created_at DESC, updated_at DESC LIMIT 1`, [eventId, isActivity ? 'activity' : '', String(payload.patientId)]);
    if (reinstated) payload._reinstated = new Date().toISOString();
    // The same for a cancellation that finished because nothing of it was left: somebody may have booked it by hand since.
    if (last && (last.status === 'discarded' || (reinstated && last.status === 'done' && last.action === 'cancel')) && ((last.payload || {})._sends || []).length) {
      if (action === 'create') payload._sends = last.payload._sends;
      else return insertRow({ action, payload: { ...last.payload, ...payload, _sends: last.payload._sends } });
    }
  }
  const merged = coalesceChange(existing, { action, payload });
  if (merged === 'discard') {
    if (existing) {
      const gone = await db.pool.query(
        `UPDATE splose_sync_queue SET status = 'discarded', updated_at = NOW() WHERE id = $1 AND status IN ('pending', 'failed') RETURNING id`,
        [existing.id]
      );
      if (gone && gone.rows && !gone.rows.length) return enqueueChange(db, { userId, createdBy, eventId, action, payload, reinstated });
    }
    return null;
  }
  if (!merged) return null;
  if (existing) {
    // Only while it is still waiting: a send that has just claimed it keeps its row, and this change goes beside it.
    const r = await db.pool.query(
      `UPDATE splose_sync_queue
          SET action = $2, payload = $3::jsonb, status = 'pending', error = NULL, updated_at = NOW()
        WHERE id = $1 AND status IN ('pending', 'failed') RETURNING *`,
      [existing.id, merged.action, JSON.stringify(merged.payload)]
    );
    return r.rows[0] || enqueueChange(db, { userId, createdBy, eventId, action, payload, reinstated });
  }
  return insertRow(merged);

  async function insertRow(change) {
    const r = await db.pool.query(
      `INSERT INTO splose_sync_queue (user_id, created_by, event_id, action, payload)
       VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
      [userId, createdBy || userId, eventId, change.action, JSON.stringify(change.payload)]
    );
    return r.rows[0];
  }
}

// A send holds its row for one booking's few calls (15 s each at most); far longer means its process is gone.
const INTERRUPTED_AFTER_MINUTES = 10;

/**
 * Splose cannot refuse a second or an outdated write, so the portal must never
 * have two of them under way for one change. Whoever is about to write holds
 * this lock on the change until Splose has answered (createPublisher `write`).
 * The database lets go of it when that process dies, not when it is only slow.
 * Not a row lock: the calendar may still be edited while a send is under way.
 */
const SEND_LOCK_SQL = `pg_try_advisory_xact_lock(hashtextextended('splose-send:' || $1::text, 0))`;

/**
 * Rows left 'publishing' by a restart or a crash go back to the review list as
 * failed, with any change made meanwhile folded in. Database only: nothing is
 * sent to Splose here. Sending one again checks Splose first (findSent).
 * One whose sender is frozen but alive is left alone (`waiting`): it may yet send.
 */
async function recoverInterrupted(db, { olderThanMinutes = INTERRUPTED_AFTER_MINUTES } = {}) {
  let recovered = 0, waiting = 0;
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const { rows } = await c.query(
      `SELECT id, action, payload, updated_at FROM splose_sync_queue
        WHERE status = 'publishing' AND updated_at < NOW() - make_interval(mins => $1)
        ORDER BY updated_at LIMIT 200 FOR UPDATE SKIP LOCKED`, [olderThanMinutes]);
    for (const row of rows) {
      const { rows: [lock] } = await c.query(`SELECT ${SEND_LOCK_SQL} AS free`, [row.id]);
      if (!lock.free) { waiting++; continue; }
      const p = row.payload || {};
      // Claimed by a version that kept no record of what it sent: it may have been.
      if (row.action === 'create' && !p._sends && p.target !== 'activity') {
        p._sends = [{ start: p.start, end: p.end, serviceId: p.serviceId, at: row.updated_at }];
      }
      const next = foldLater({ action: row.action, payload: p });
      await c.query(
        `UPDATE splose_sync_queue SET status = $2, action = $3, payload = $4::jsonb, error = $5, updated_at = NOW() WHERE id = $1`,
        next === 'discard' ? [row.id, 'discarded', row.action, JSON.stringify(withoutBookkeeping(p)), null]
          : [row.id, 'failed', next.action, JSON.stringify(next.payload),
            'Sending was interrupted. Send it again: Opal checks Splose first, so it is not booked twice.']);
      recovered++;
    }
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { c.release(); }
  return { recovered, waiting };
}

/** Live queue rows for a user (pending, publishing, failed), oldest first. */
async function listPending(db, userId) {
  const { rows } = await db.pool.query(
    `SELECT q.*, e.title AS event_title, e.start_time, e.end_time, e.splose_id, e.client_name, e.client_id,
            e.custom_metadata AS event_meta
       FROM splose_sync_queue q
       JOIN events e ON e.id = q.event_id
      WHERE q.user_id = $1 AND q.status IN ('pending', 'publishing', 'failed')
        AND e.splose_sync_ignored_at IS NULL
      ORDER BY q.created_at`,
    [userId]
  );
  return rows;
}

// ── Publisher ────────────────────────────────────────────────────────────────

const DEFAULT_GAP_MS = 1500;   // ~40 calls/min, leaving headroom for the pollers
const RETRY_429_MS   = 5000;
const MAX_ATTEMPTS   = 3;
// After an unanswered send, how long "Splose does not have it" is not yet believed.
const SETTLE_MS      = 3 * 60000;
// A check of the lock is good for this long; a process that stood still for longer looks again.
const LOCK_CHECK_GOOD_MS = 2000;

function createPublisher(deps) {
  const {
    db, sploseApi, io = null,
    gapMs = DEFAULT_GAP_MS,
    sleep = (ms) => new Promise(r => setTimeout(r, ms)),
    log = () => {},
    onRequeued = null,   // (userId): a change made during a send is now waiting
    settleMs = SETTLE_MS,
  } = deps;

  const running = new Map();   // userId → { batchId, total, done, startedAt }

  function status(userId) {
    return running.get(String(userId)) || null;
  }

  function emit(userId, payload) {
    try { if (io) io.to(`user:${userId}`).emit('sploseSyncProgress', payload); } catch (_) { /* best effort */ }
  }

  async function practitionerFor(userId) {
    const { rows } = await db.pool.query(
      'SELECT splose_practitioner_id FROM therapist_profiles WHERE user_id = $1 LIMIT 1', [userId]
    );
    return rows[0] && rows[0].splose_practitioner_id ? rows[0].splose_practitioner_id : null;
  }

  let _reasonCache = null;
  async function defaultReasonId() {
    if (_reasonCache === null) _reasonCache = await sploseApi.getCancellationReasons();
    const other = _reasonCache.find(r => /^other$/i.test(r.reason || '')) || _reasonCache[0];
    return other ? other.id : null;
  }

  let _locationCache = null;
  async function defaultLocationId() {
    if (_locationCache === null) _locationCache = await sploseApi.getLocations();
    const live = _locationCache.filter(l => !l.archived);
    return live.length === 1 ? live[0].id : null;
  }

  let _services = null;
  async function liveServices() {
    if (_services === null) _services = await sploseApi.getServices();
    return _services || [];
  }

  /** What Splose holds for one appointment now: { live } or { gone: true } (deleted or cancelled). */
  async function readLive(sploseId) {
    if (typeof sploseApi.getAppointment !== 'function') return { live: null };
    try {
      const live = await sploseApi.getAppointment(sploseId);
      return live && isCancelledAppointment(live) ? { live, gone: true } : { live };
    } catch (err) {
      if (err.response && err.response.status === 404) return { live: null, gone: true };
      throw err;
    }
  }

  function unsure(msg) { const e = new Error(msg); e.code = 'SPLOSE_UNSURE'; throw e; }

  /** Nothing found for these sends: believe it only once a slow one would have landed. */
  function settled(sends) {
    if (sends.some(x => x.at && Date.now() - new Date(x.at).getTime() < settleMs)) {
      unsure('Splose did not answer the last send and may still be saving it, so nothing more was sent. Try again in a few minutes');
    }
    return null;
  }

  function claimLost() { const e = new Error('Another run took over this change'); e.code = 'CLAIM_LOST'; return e; }

  /**
   * Every write to Splose goes through here, one at a time per change. The lock
   * is held on its own connection until the answer is in, and the claim is read
   * again under it. `call` gets a check that splose-api.js runs immediately
   * before the request leaves: a process that was frozen, or cut off from the
   * database (so somebody else may have taken over), stops there. `note` (a
   * create's) writes down the time before every look, so "sent at" is never
   * older than the request, however long the process stood still first.
   */
  async function write(row, call, note = null) {
    let c;
    try { c = await db.pool.connect(); } catch (_) { throw claimLost(); }   // nothing has gone
    let lost = false;
    const onError = () => { lost = true; };
    if (c.on) { c.on('error', onError); c.on('end', onError); }
    // Read on the lock's own connection, so an answer means the lock is still held. Undone at
    // once, so a frozen send holds up nothing but its own change (no table lock for a migration to wait on).
    const stillMine = async () => {
      let r;
      try {
        await c.query('SAVEPOINT look');
        r = await c.query(`SELECT 1 FROM splose_sync_queue WHERE id = $1 AND status = 'publishing' AND attempts = $2`, [row.id, row.attempts]);
        await c.query('ROLLBACK TO SAVEPOINT look');
      } catch (_) { throw claimLost(); }
      if (r.rowCount === 0) throw claimLost();
      return performance.now();
    };
    try {
      let lock;
      try {
        await c.query('BEGIN');
        ({ rows: [lock] } = await c.query(`SELECT ${SEND_LOCK_SQL} AS free`, [row.id]));
      } catch (_) { throw claimLost(); }
      if (lock && lock.free === false) throw claimLost();
      for (let look = 1; ; look++) {
        if (note) await note();
        const at = await stillMine();
        const beforeSend = () => {
          if (lost) throw claimLost();
          if (performance.now() - at > LOCK_CHECK_GOOD_MS) { const e = claimLost(); e.stoodStill = true; throw e; }
        };
        try { return await call({ beforeSend }); }
        catch (err) { if (!err.stoodStill || look >= 3) throw err; }   // only slow: look again, then send
      }
    } finally {
      await c.query('ROLLBACK').catch(() => { lost = true; });
      if (c.off) { c.off('error', onError); c.off('end', onError); }
      c.release(lost);
    }
  }

  /** The copy an earlier, unanswered send left in Splose, or null. Two alike, or a partial read → a person decides. */
  async function findCopy(row, practitionerId, sends) {
    if (typeof sploseApi.getAppointments !== 'function') return null;
    const ms = sends.map(x => new Date(x.start).getTime());
    const day = (t) => new Date(t).toISOString().slice(0, 10);
    const all = await sploseApi.getAppointments(day(Math.min(...ms) - 86400000), day(Math.max(...ms) + 86400000), null, { fresh: true });
    if (!all || all._fetchComplete === false) unsure('Splose could not be read in full, so nothing was sent. Try again');
    const like = all.filter(a => a && !isCancelledAppointment(a) && String(a.practitionerId) === String(practitionerId)
      && (a.patients || []).some(x => String(x.patientId) === String(row.payload.patientId))
      && sends.some(x => String(x.serviceId) === String(a.serviceId) && a.start && a.end && minutesApart(a.start, x.start) < 1 && minutesApart(a.end, x.end) < 1));
    if (!like.length) return settled(sends);
    const ids = like.map(a => String(a.id));
    const { rows } = await db.pool.query(`SELECT splose_id FROM events WHERE splose_id = ANY($1::text[])`, [ids]);
    const known = new Set([...rows.map(r => String(r.splose_id)), ...await require('./splose-activity-sync').copyAppointmentIds(db.pool, ids)]);
    const free = like.filter(a => !known.has(String(a.id)));
    if (free.length > 1 || (free[0] && !sends.some(x => madeBySend(x, free[0]) !== false))) unsure('Splose may already have this work, so nothing was sent. Check Splose, then discard this change');
    return free[0] || settled(sends);
  }

  /**
   * A cancel for a booking whose number the portal never learned: is anything of
   * it left in Splose? Returns when there is not. When there may be, a person
   * decides — it is never cancelled from here, because all there is to go by is
   * the client and time, and a booking made since can have the same.
   */
  async function nothingLeftOf(row, practitionerId, sends) {
    if (typeof sploseApi.getAppointments !== 'function') unsure('Splose could not be read, so this could not be checked. Try again');
    const ms = sends.map(x => new Date(x.start).getTime());
    const day = (t) => new Date(t).toISOString().slice(0, 10);
    const all = await sploseApi.getAppointments(day(Math.min(...ms) - 86400000), day(Math.max(...ms) + 86400000), null, { fresh: true });
    if (!all || all._fetchComplete === false) unsure('Splose could not be read in full, so this could not be checked. Try again');
    // Made in the hour after one of the sends (it may have been moved there since); by its time only when it is not known when it was made.
    const maybe = all.filter(a => a && !isCancelledAppointment(a) && (a.patients || []).some(x => String(x.patientId) === String(row.payload.patientId))
      && (!practitionerId || !a.practitionerId || String(a.practitionerId) === String(practitionerId))
      && sends.some(x => madeBySend(x, a) ?? sameTimes(x, a)));
    const ids = maybe.map(a => String(a.id));
    const { rows } = ids.length ? await db.pool.query(`SELECT splose_id FROM events WHERE splose_id = ANY($1::text[])`, [ids]) : { rows: [] };
    const known = new Set([...rows.map(r => String(r.splose_id)), ...await require('./splose-activity-sync').copyAppointmentIds(db.pool, ids)]);
    const left = maybe.filter(a => !known.has(String(a.id)));
    if (!left.length) { settled(sends); return; }
    for (const a of left) {
      const own = await ownAppointment(db.pool, row.user_id, a);
      if (own && (own.link || own.mine) && !own.cancelledHere && String(own.eventId) !== String(row.event_id)) {
        unsure('What Splose has for this client looks like another booking here, so leave it there. Link or sync that booking first, then sync this again. If that is not possible, discard this change');
      }
    }
    unsure(`Splose has appointment ${left.slice(0, 3).map(a => a.id).join(' and ')} for this client, which may be this booking. Check: if it is, cancel it in Splose and sync again; if not, discard this change`);
  }

  /**
   * A report's or non-face-to-face block's copy in Splose — an appointment, a
   * RECORD, never billed from there (splose-activity-sync.js). Idempotent: a
   * copy the event already holds for this client is adopted, and a retry first
   * looks in Splose for the one an earlier, unanswered attempt may have made.
   * Returns { sploseId, activity: true, as?, removed? } for the event's record.
   */
  async function publishActivity(row) {
    const A = require('./splose-activity-sync');
    const p = row.payload || {};
    const F = require('./feature-flags');
    // Checked here as well as in splose-api.js, so no path (manual, auto-sync)
    // and no client stand-in can send one with Splose writes off.
    if (!F.isSploseWriteEnabled()) throw F.featureDisabledError('ENABLE_SPLOSE_WRITE', 'Splose write-back');
    if (!F.isSploseActivitiesEnabled()) {
      const e = new Error('Copying reports and non-face-to-face work to Splose is switched off in this environment — discard this change');
      e.code = 'ACTIVITIES_DISABLED'; throw e;
    }
    if (A.isHeld(row, F.isSploseCopySendEnabled())) throw F.featureDisabledError('ENABLE_SPLOSE_APPOINTMENT_COPIES', 'Sending report and non-face-to-face copies to Splose');
    if (A.isByHand(row)) { const e = new Error(A.byHandMessage(row.action)); e.code = 'ACTIVITY_MANUAL'; throw e; }
    if (!p.patientId) { const e = new Error('No Splose client on this work'); e.code = 'PATIENT_MISSING'; throw e; }
    const { rows: [ev] } = await db.pool.query(`SELECT custom_metadata FROM events WHERE id = $1`, [row.event_id]);
    const meta = (ev && ev.custom_metadata) || {};
    const held = (meta.sploseActivities || {})[String(p.patientId)] || null;
    let copyId = p.sploseAppointmentId || (A.isAppointmentCopy(held) ? String(held.id) : null);

    const practitionerId = p.practitionerId || await practitionerFor(row.user_id);
    if (row.action === 'cancel') {
      if (!copyId && (p._sends || []).length) await nothingLeftOf(row, practitionerId, p._sends);   // sent once, never confirmed
      if (!copyId || (await readLive(copyId)).gone) return { sploseId: copyId, activity: true, removed: true, alreadyGone: true };
      try {
        const reasonId = p.reasonId || await defaultReasonId();
        await write(row, (o) => sploseApi.cancelAppointment(copyId, reasonId, p.cancelNote || 'Cancelled from the Opal portal', o));
      } catch (err) {
        const st = err.response && err.response.status;
        if (st !== 409 && st !== 404) throw err;   // already cancelled, or no longer there: done
      }
      return { sploseId: copyId, activity: true, removed: true };
    }
    if (row.action === 'update' && copyId) {
      const { live, gone } = await readLive(copyId);
      if (!gone) {
        const same = live && live.start && live.end && minutesApart(live.start, p.start) < 1 && minutesApart(live.end, p.end) < 1;
        if (!same) await write(row, (o) => sploseApi.updateAppointment(copyId, { start: p.start, end: p.end }, o));
        return { sploseId: copyId, activity: true, as: A.COPY_AS };
      }
      // Removed in Splose, but the portal's work stands: book it there again.
    } else if (held && held.id) {
      return { sploseId: String(held.id), activity: true, adopted: true, as: held.as };
    }

    const services = await liveServices();
    // A service chosen before the practice retired it is not sent: look again.
    const chosen = p.serviceId && services.some(s => String(s.id) === String(p.serviceId) && A.isAppointmentService(s)) ? p.serviceId : null;
    const ei = chosen ? null : await A.earlyInterventionFor(db, { userId: row.user_id, patientId: p.patientId, start: p.start, meta });
    const serviceId = chosen || A.serviceForKind(p.bookingKind, services, ei);
    if (!serviceId) {
      const e = new Error('Choose a Splose service for this work' + (ei === null ? ' (no date of birth on file to tell standard from early intervention)' : ''));
      e.code = 'SERVICE_MISSING'; throw e;
    }
    if (!practitionerId) { const e = new Error('This therapist is not linked to a Splose practitioner'); e.code = 'PRACTITIONER_MISSING'; throw e; }
    const sends = (p._sends || []).length ? p._sends : row._triedBefore ? [{ start: p.start, end: p.end, serviceId }] : [];
    const sent = sends.length ? await findCopy(row, practitionerId, sends) : null;
    if (sent) {
      if (minutesApart(sent.start, p.start) >= 1 || minutesApart(sent.end, p.end) >= 1) await write(row, (o) => sploseApi.updateAppointment(String(sent.id), { start: p.start, end: p.end }, o));
      return { sploseId: String(sent.id), activity: true, adopted: true, as: A.COPY_AS };
    }
    const locationId = p.locationId || await defaultLocationId();
    if (!locationId) { const e = new Error('Choose a Splose location for this work'); e.code = 'LOCATION_MISSING'; throw e; }
    const caseId = p.caseId || await activeCaseFor(p.patientId);
    const a = await sendCreate(row, {
      start: p.start, end: p.end, serviceId, locationId, practitionerId, patientId: p.patientId, caseId,
      note: p.note || 'Record only — invoiced from the Opal portal',
    });
    return { sploseId: String(a.id), activity: true, as: A.COPY_AS };
  }

  async function activeCaseFor(patientId) {
    const all = await sploseApi.fetchAllCases();
    const mine = all.filter(c => String(c.patientId) === String(patientId) && !c.archived && !c.deletedAt);
    const active = mine.filter(c => c.status === 'Active' || c.isActive);
    const pick = active.length ? active : mine;
    if (pick.length === 1) return pick[0].id;
    if (pick.length > 1) { const e = new Error('This client has more than one case — choose one in the review list'); e.code = 'CASE_AMBIGUOUS'; throw e; }
    const e = new Error('This client has no active case in Splose'); e.code = 'CASE_MISSING'; throw e;
  }

  /**
   * The appointment an earlier, unanswered create of this row left in Splose:
   * { id, appt }, or null when Splose has none. Anything short of one certain
   * match throws, so nothing is sent and a person decides.
   */
  async function findSent(row, practitionerId) {
    const p = row.payload;
    const sends = (p._sends || []).length ? p._sends
      : row._triedBefore && row.action === 'create' ? [{ start: p.start, end: p.end, serviceId: p.serviceId, at: null }] : [];
    if (!sends.length || typeof sploseApi.getAppointments !== 'function') return null;
    const ms = sends.map(x => new Date(x.start).getTime());
    const day = (t) => new Date(t).toISOString().slice(0, 10);
    const all = await sploseApi.getAppointments(day(Math.min(...ms) - 86400000), day(Math.max(...ms) + 86400000), null, { fresh: true });
    if (!all || all._fetchComplete === false) unsure('Splose could not be read in full, so nothing was sent. Try again');

    const maybe = all.filter(a => (a.patients || []).some(x => String(x.patientId) === String(p.patientId))
      && (!practitionerId || !a.practitionerId || String(a.practitionerId) === String(practitionerId)));
    if (!maybe.length) return settled(sends);
    const ids = maybe.map(a => String(a.id));
    const { rows: held } = await db.pool.query(`SELECT splose_id FROM events WHERE splose_id = ANY($1::text[]) AND id <> $2`, [ids, row.event_id]);
    const owned = new Set([...held.map(h => String(h.splose_id)), ...await require('./splose-activity-sync').copyAppointmentIds(db.pool, ids)]);

    // Cancelled there before the session was brought back: that is what bringing it back undoes.
    const undone = (a) => !!p._reinstated && (a.createdAt ? new Date(a.createdAt) < new Date(p._reinstated)
      : !sends.some(x => x.at && new Date(x.at) >= new Date(p._reinstated)));
    const found = maybe.map(a => {
      const sent = sends.find(x => minutesApart(x.start, a.start) < 1 && minutesApart(x.end, a.end) < 1);
      // Made after one of our sends (5 minutes' grace for the two clocks).
      const since = sends.some(x => x.at && a.createdAt && new Date(a.createdAt).getTime() >= new Date(x.at).getTime() - 5 * 60000);
      return { a, sent, since, owned: owned.has(String(a.id)), cancelled: isCancelledAppointment(a),
        certain: !!sent && sends.some(x => sameTimes(x, a) && madeBySend(x, a) !== false) && String(sent.serviceId) === String(a.serviceId) };
    }).filter(f => (f.owned ? f.sent && f.since : f.cancelled ? f.sent && f.since && !undone(f.a) : f.sent || f.since));
    if (!found.length) return settled(sends);
    const [f] = found;
    if (found.length > 1 || !f.certain || f.owned || f.cancelled) {
      unsure('Splose may already have this appointment, so nothing was sent. Check Splose, then link it or discard this change');
    }
    return { id: String(f.a.id), appt: f.a };
  }

  /** Record what is about to be sent. No longer this run's row → nothing may be sent. */
  async function saveSends(row, sends) {
    const r = await db.pool.query(
      `UPDATE splose_sync_queue SET payload = jsonb_set(payload, '{_sends}', $2::jsonb), updated_at = NOW()
        WHERE id = $1 AND status = 'publishing' AND attempts = $3`, [row.id, JSON.stringify(sends), row.attempts]);
    if (r && r.rowCount === 0) throw claimLost();
    row.payload._sends = sends;
  }

  /** createAppointment, remembered before it goes and forgotten only if Splose clearly refuses it. */
  async function sendCreate(row, data) {
    const before = row.payload._sends || [];
    const note = () => saveSends(row, [...before, { start: data.start, end: data.end, serviceId: data.serviceId, at: new Date().toISOString() }]);
    try { return await write(row, (o) => sploseApi.createAppointment(data, o), note); }
    catch (err) {
      if (clearlyRefused(err) || err.code === 'CLAIM_LOST') await saveSends(row, before);   // it did not go
      throw err;
    }
  }

  /** One queue row → one Splose call (with 429 retries). Returns { sploseId }. */
  async function publishRow(row, event) {
    const p = row.payload || {};
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        if (p.target === 'activity') return await publishActivity(row);
        if (row.action === 'create' && !event.splose_id) {
          if (!p.patientId)  { const e = new Error('No Splose client on this appointment'); e.code = 'PATIENT_MISSING'; throw e; }
          if (!p.serviceId)  { const e = new Error('Choose a Splose service for this appointment'); e.code = 'SERVICE_MISSING'; throw e; }
          const practitionerId = p.practitionerId || await practitionerFor(row.user_id);
          if (!practitionerId) { const e = new Error('This therapist is not linked to a Splose practitioner'); e.code = 'PRACTITIONER_MISSING'; throw e; }
          const start = p.start || event.start_time, end = p.end || event.end_time;
          const sent = await findSent(row, practitionerId);
          if (sent) {
            // Already there: take it, and bring it to the time it has here now.
            if (minutesApart(sent.appt.start, start) >= 1 || minutesApart(sent.appt.end, end) >= 1) {
              await write(row, (o) => sploseApi.updateAppointment(sent.id, { start, end }, o));
            }
            return { sploseId: sent.id, adopted: true };
          }
          const locationId = p.locationId || await defaultLocationId();
          if (!locationId) { const e = new Error('Choose a Splose location for this appointment'); e.code = 'LOCATION_MISSING'; throw e; }
          const caseId = p.caseId || await activeCaseFor(p.patientId);
          const appt = await sendCreate(row, {
            start, end,
            serviceId: p.serviceId, locationId, practitionerId, patientId: p.patientId, caseId,
            note: p.note || '',
          });
          return { sploseId: String(appt.id) };
        }
        const sploseId = event.splose_id || row.splose_appointment_id;
        if (!sploseId && row.action === 'cancel' && (p._sends || []).length) {
          await nothingLeftOf(row, p.practitionerId || await practitionerFor(row.user_id), p._sends);
          return { sploseId: null, alreadyGone: true };
        }
        if (!sploseId) { const e = new Error('This appointment has not been created in Splose yet'); e.code = 'NOT_IN_SPLOSE'; throw e; }
        // Check before write: what does Splose hold right now? A cancelled or
        // vanished appointment makes a cancel a no-op and a move impossible.
        let live = null, gone = false;
        if (typeof sploseApi.getAppointment === 'function') {
          try { live = await sploseApi.getAppointment(sploseId); }
          catch (err) { const st = err.response && err.response.status; if (st === 404) gone = true; else throw err; }
          if (live && isCancelledAppointment(live)) gone = true;
        }
        if (gone) {
          if (row.action === 'cancel') return { sploseId: String(sploseId), alreadyGone: true };
          const e = new Error('Splose had already cancelled this appointment, so the move was dropped and the portal copy was cancelled to match');
          e.code = 'SPLOSE_GONE'; e.sploseId = String(sploseId); throw e;
        }
        // A create whose booking was linked to Splose meanwhile is only a time to check.
        if (row.action === 'update' || row.action === 'create') {
          if (live && live.start && live.end && minutesApart(live.start, p.start || event.start_time) < 1 && minutesApart(live.end, p.end || event.end_time) < 1) {
            return { sploseId: String(sploseId), unchanged: true }; // already where we want it
          }
          await write(row, (o) => sploseApi.updateAppointment(sploseId, {
            start: p.start || event.start_time, end: p.end || event.end_time,
            ...(p.note !== undefined ? { note: p.note } : {}),
            ...(p.serviceId ? { serviceId: p.serviceId } : {}),
          }, o));
          return { sploseId: String(sploseId) };
        }
        if (row.action === 'cancel') {
          const reasonId = p.reasonId || await defaultReasonId();
          try {
            await write(row, (o) => sploseApi.cancelAppointment(sploseId, reasonId, p.cancelNote || 'Cancelled from the Opal portal', o));
          } catch (err) {
            const st = err.response && err.response.status;
            // 409: Splose already holds it cancelled. 404: Splose no longer has
            // it at all. Either way the appointment is gone from the diary, which
            // is what this row asked for — record it as done, not as a failure
            // to retry for ever.
            if (st === 409 || st === 404) return { sploseId: String(sploseId), alreadyGone: true };
            throw err;
          }
          return { sploseId: String(sploseId) };
        }
        throw new Error('Unknown action ' + row.action);
      } catch (err) {
        const status = err.response && err.response.status;
        if (status === 429 && attempt < MAX_ATTEMPTS) {
          await sleep(RETRY_429_MS * attempt);
          continue;
        }
        throw err;
      }
    }
    throw new Error('Gave up after retries');
  }

  /**
   * Give the booking its Splose number. If another send got there first the
   * client is in Splose twice (it takes no key that would refuse the second):
   * say so, naming the extra one. It is not cancelled from here — Splose may
   * message the client — and an open alert keeps it from being imported as a
   * second session (copyAppointmentIds).
   */
  async function linkCreated(q, row, sploseId) {
    const r = await q.query(
      `UPDATE events SET splose_id = $2, client_id = COALESCE(client_id, $3), last_synced_to_splose = NOW(), updated_at = NOW()
        WHERE id = $1 AND (splose_id IS NULL OR splose_id = $2)`,
      [row.event_id, sploseId, row.payload.patientId ? String(row.payload.patientId) : null]
    );
    if (!r || r.rowCount !== 0) return;
    await q.query(
      `INSERT INTO splose_change_alerts (user_id, event_id, splose_appointment_id, kind, fingerprint, details)
       SELECT $2, e.id, $3, 'created', 'duplicate', jsonb_build_object('duplicateOf', e.splose_id, 'title', e.title,
              'start', $4::text, 'end', $5::text, 'patientId', $6::text)
         FROM events e WHERE e.id = $1 AND e.splose_id IS NOT NULL
       ON CONFLICT (splose_appointment_id, kind, fingerprint) DO NOTHING`,
      [row.event_id, row.user_id, sploseId, row.payload.start || null, row.payload.end || null, row.payload.patientId ? String(row.payload.patientId) : null]);
    try { if (io) io.to(`user:${row.user_id}`).emit('sploseExternalChange', { count: 1 }); } catch (_) { /* best effort */ }
    log(`Splose publish: row ${row.id} is in Splose twice — reported`);
  }

  /**
   * Record a send's outcome in one transaction, and only if the row is still
   * this run's (same claim). A change made while it was being sent then becomes
   * the next one waiting. Returns false, with nothing written, when it is not.
   */
  async function finish(row, write) {
    let queued = false;
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows: [held] } = await c.query(
        `SELECT action, payload FROM splose_sync_queue WHERE id = $1 AND status = 'publishing' AND attempts = $2 FOR UPDATE`, [row.id, row.attempts]);
      if (!held) { await c.query('ROLLBACK'); return false; }
      const later = held.payload && held.payload._later;
      await write(c, held);
      // Still live after `write` (a failure) means the change was folded into the row itself.
      if (later && row.action !== 'cancel') {
        const r = await c.query(
          `INSERT INTO splose_sync_queue (user_id, created_by, event_id, action, payload)
           SELECT user_id, created_by, event_id, $2, $3::jsonb FROM splose_sync_queue WHERE id = $1 AND status = 'done'`,
          [row.id, later.action, JSON.stringify(later.payload)]);
        queued = r.rowCount > 0;
      }
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { c.release(); }
    if (queued && onRequeued) { try { onRequeued(row.user_id); } catch (_) { /* it waits for the next Sync */ } }
    return true;
  }

  /**
   * Splose says appointment `goneId` is gone: drop the queued change and cancel
   * the portal copy — but only while that is still the session's appointment and
   * no other one stands for it there. Otherwise false, nothing is removed, and
   * `err` says why.
   */
  async function cancelWithSplose(row, err, goneId) {
    let removed = false;
    // Others the watcher took for this same session: only one that still stands in Splose keeps the session.
    const { rows: others } = await db.pool.query(
      `SELECT DISTINCT splose_appointment_id AS id FROM splose_change_alerts a WHERE event_id = $1 AND kind = 'created' AND details->>'duplicateOf' = $2
          AND NOT EXISTS (SELECT 1 FROM events o WHERE o.splose_id = a.splose_appointment_id)`, [row.event_id, goneId]);
    const standing = [], over = [];
    try { for (const o of others) ((await readLive(o.id)).gone ? over : standing).push(String(o.id)); }
    catch (_) { err.message = 'Splose cancelled this appointment, but it could not be read to see whether another stands for the same session. Sync again'; return false; }
    if (standing.length) {
      err.message = `Splose cancelled this appointment but still has ${standing.slice(0, 3).join(' and ')} for the same session. If a question about it is open, answer that first. If it should not stand, cancel it in Splose and sync again`;
      return false;
    }
    await finish(row, async (q) => {
      const r = await q.query(
        `UPDATE events SET is_deleted = TRUE, deleted_at = NOW(), last_modified_by = 'splose', updated_at = NOW()
          WHERE id = $1 AND COALESCE(splose_id, $2) = $2 AND NOT EXISTS (
            SELECT 1 FROM splose_change_alerts a WHERE a.event_id = events.id AND a.kind = 'created' AND a.details->>'duplicateOf' = $2
               AND a.splose_appointment_id <> ALL($3::text[]))`, [row.event_id, goneId, over]);
      removed = r.rowCount > 0;
      if (removed) await q.query(`UPDATE splose_sync_queue SET status = 'discarded', error = $2, updated_at = NOW() WHERE id = $1`, [row.id, err.message]);
    });
    if (removed) return true;
    const { rows: [e] } = await db.pool.query(`SELECT splose_id FROM events WHERE id = $1`, [row.event_id]);
    err.message = e && String(e.splose_id) === goneId
      ? 'Splose cancelled this appointment, and something else about it changed while it was being sent. Sync again'
      : 'This session was linked to another Splose appointment while this was being sent. Sync again';
    return false;
  }

  /**
   * Publish this user's live queue (or a chosen subset). Runs to completion;
   * callers normally fire-and-forget and poll status(). Never throws for a
   * single row's failure — that row is marked failed and the run continues.
   */
  async function publish(userId, { queueIds = null, batchId = null, overrides = {} } = {}) {
    const key = String(userId);
    if (running.has(key)) return { alreadyRunning: true, ...running.get(key) };
    // Claim the slot before the first await so a status() call made straight
    // after the request returns sees the run as started.
    const state = { batchId: batchId || null, total: 0, done: 0, failed: 0, startedAt: new Date().toISOString(), current: null, results: [] };
    running.set(key, state);

    const params = [userId];
    let idFilter = '';
    if (Array.isArray(queueIds) && queueIds.length) { params.push(queueIds); idFilter = ' AND q.id = ANY($2::uuid[])'; }
    let rows;
    try {
      ({ rows } = await db.pool.query(
        `SELECT q.*, e.start_time, e.end_time, e.splose_id, e.title
           FROM splose_sync_queue q JOIN events e ON e.id = q.event_id
          WHERE q.user_id = $1 AND q.status IN ('pending', 'failed')${idFilter}`,
        params
      ));
    } catch (err) { running.delete(key); throw err; }
    // Copies of reports / non-face-to-face work are held, not failed, while
    // sending them is switched off: untouched, they go out once it is on.
    const copiesOn = require('./feature-flags').isSploseCopySendEnabled();
    const { isHeld } = require('./splose-activity-sync');
    const plan = planPublish(rows.filter(r => !isHeld(r, copiesOn)));
    state.held = rows.length - plan.length;
    state.total = plan.length;
    emit(userId, { phase: 'start', ...state });

    try {
      for (let i = 0; i < plan.length; i++) {
        const row = plan[i];
        // Row-level overrides from the review list (service, case, reason…)
        const o = withoutBookkeeping(overrides[row.id]);
        const triedBefore = Number(row.attempts || 0) > 0;
        state.current = { id: row.id, action: row.action, title: row.title };
        // Claim the row only while it is still live: a row linked to an
        // existing Splose appointment or ignored (080) after this run read
        // the queue must never be written — a create here would duplicate.
        const claim = await db.pool.query(
          `UPDATE splose_sync_queue SET status = 'publishing', payload = jsonb_build_object('_sends', '[]'::jsonb) || payload || $2::jsonb,
                  batch_id = $3, attempts = attempts + 1, updated_at = NOW()
            WHERE id = $1 AND status IN ('pending', 'failed') RETURNING *`,
          [row.id, JSON.stringify(o), state.batchId]
        );
        if (claim && claim.rowCount === 0) {
          state.results.push({ id: row.id, ok: true, action: row.action, skipped: 'resolved_elsewhere' });
          state.done++;
          emit(userId, { phase: 'progress', ...state });
          continue;
        }
        // Send what the row and its booking say now, not when this run began: an
        // edit, or a link made by the watcher, may have landed in between.
        Object.assign(row, claim.rows[0]);
        row._triedBefore = triedBefore;
        const { rows: [now] } = await db.pool.query(`SELECT start_time, end_time, splose_id FROM events WHERE id = $1`, [row.event_id]);
        const event = now || { start_time: row.start_time, end_time: row.end_time, splose_id: row.splose_id };
        try {
          const { sploseId, activity, as, removed } = await publishRow(row, event);
          const keepSends = row.action === 'cancel' && !sploseId;   // its number never learned: looked for again if the session is brought back
          const mine = await finish(row, async (q) => {
            await q.query(
              `UPDATE splose_sync_queue SET status = 'done', splose_appointment_id = $2, payload = payload - '_later' - '_reinstated'${keepSends ? '' : ` - '_sends'`},
                      error = NULL, published_at = NOW(), updated_at = NOW() WHERE id = $1`,
              [row.id, sploseId]
            );
            // Same transaction, so a crash cannot leave the row done and the event not knowing its appointment.
            if (!activity && sploseId && (row.action === 'create' || !event.splose_id)) await linkCreated(q, row, sploseId);
            if (activity && removed) {
              await q.query(
                `UPDATE events SET custom_metadata = jsonb_set(COALESCE(custom_metadata, '{}'::jsonb), '{sploseActivities}',
                          COALESCE(custom_metadata->'sploseActivities', '{}'::jsonb) - $2::text, true),
                        last_synced_to_splose = NOW(), updated_at = NOW()
                  WHERE id = $1`,
                [row.event_id, String(row.payload.patientId)]);
            } else if (activity) {
              // A copy's id is never events.splose_id (that is the event's own appointment).
              await q.query(
                `UPDATE events SET custom_metadata = jsonb_set(COALESCE(custom_metadata, '{}'::jsonb), '{sploseActivities}',
                          COALESCE(custom_metadata->'sploseActivities', '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb), true),
                        last_synced_to_splose = NOW(), updated_at = NOW()
                  WHERE id = $1`,
                [row.event_id, String(row.payload.patientId),
                 JSON.stringify({ id: sploseId, start: row.payload.start, end: row.payload.end, ...(as ? { as } : {}) })]
              );
            }
          });
          if (!mine && !activity && row.action === 'create') {
            // Answered after this row was taken for interrupted. Splose has the
            // booking, so link it: whoever sends the row next finds it linked.
            await linkCreated(db.pool, row, sploseId);
          }
          if (!mine) log(`Splose publish: row ${row.id} was answered after it was taken over`);
          if (!activity && row.action !== 'create') {
            await db.pool.query(`UPDATE events SET last_synced_to_splose = NOW(), updated_at = NOW() WHERE id = $1`, [row.event_id]);
          }
          await db.pool.query(
            `INSERT INTO sync_log (event_id, action, source, target, status) VALUES ($1, $2, 'app', 'splose', 'success')`,
            [row.event_id, row.action === 'create' ? 'created' : row.action === 'cancel' ? 'deleted' : 'updated']
          ).catch(() => {});
          state.results.push({ id: row.id, ok: true, action: row.action, sploseId });
        } catch (err) {
          // Reconcile rather than fail: Splose is the record, and it says the appointment is gone.
          if (err.code === 'SPLOSE_GONE' && await cancelWithSplose(row, err, err.sploseId)) {
            if (typeof deps.onLocalCancelled === 'function') { try { await deps.onLocalCancelled(row.event_id, userId); } catch (_) { /* best effort */ } }
            await db.pool.query(
              `INSERT INTO sync_log (event_id, action, source, target, status, error_message) VALUES ($1, 'deleted', 'splose', 'app', 'success', $2)`,
              [row.event_id, err.message]
            ).catch(() => {});
            state.results.push({ id: row.id, ok: true, action: row.action, reconciled: 'cancelled_in_splose', note: err.message });
            log(`Splose publish: row ${row.id} reconciled — ${err.message}`);
            state.done++;
            emit(userId, { phase: 'progress', ...state });
            if (i < plan.length - 1 && gapMs > 0) await sleep(gapMs);
            continue;
          }
          const msg = summariseError(err);
          await finish(row, async (q, held) => {
            const next = foldLater(held);
            await q.query(
              `UPDATE splose_sync_queue SET status = ${next === 'discard' ? `'discarded'` : `'failed'`}, error = $2, action = $3, payload = $4::jsonb, updated_at = NOW() WHERE id = $1`,
              [row.id, msg, next === 'discard' ? held.action : next.action,
                JSON.stringify(next === 'discard' ? withoutBookkeeping(held.payload) : next.payload)]);
          });
          await db.pool.query(
            `INSERT INTO sync_log (event_id, action, source, target, status, error_message) VALUES ($1, $2, 'app', 'splose', 'failed', $3)`,
            [row.event_id, row.action === 'create' ? 'created' : row.action === 'cancel' ? 'deleted' : 'updated', msg]
          ).catch(() => {});
          state.failed++;
          state.results.push({ id: row.id, ok: false, action: row.action, error: msg });
          log(`Splose publish: row ${row.id} (${row.action}) failed — ${msg}`);
        }
        state.done++;
        emit(userId, { phase: 'progress', ...state });
        if (i < plan.length - 1 && gapMs > 0) await sleep(gapMs);
      }
    } finally {
      state.current = null;
      state.finishedAt = new Date().toISOString();
      running.delete(key);
      lastRun.set(key, state);
      emit(userId, { phase: 'done', ...state });
    }
    return state;
  }

  const lastRun = new Map();
  function lastResult(userId) { return lastRun.get(String(userId)) || null; }

  return { publish, status, lastResult };
}

// ── Watcher (changes made inside Splose) ─────────────────────────────────────

function createWatcher(deps) {
  const {
    db, sploseApi, io = null,
    windowDays = 14,
    recentHours = 24,
    now = () => new Date(),
    log = () => {},
    // Sync settings (081), both optional:
    //   decideAlert(alert, userId) → 'keep' | 'drop' | 'auto'
    //   autoApply(alert, userId)   → { outcome: 'linked'|'imported'|'ask'|'skipped' }
    decideAlert = null,
    autoApply = null,
  } = deps;

  let running = false;
  const state = { lastRunAt: null, lastOk: null, lastError: null, lastAlerts: 0 };

  async function userForPractitioner(practitionerId) {
    if (!practitionerId) return null;
    const { rows } = await db.pool.query(
      'SELECT user_id FROM therapist_profiles WHERE splose_practitioner_id = $1 LIMIT 1', [String(practitionerId)]
    );
    return rows[0] ? rows[0].user_id : null;
  }

  async function run() {
    if (running) return { skipped: true };
    running = true;
    const t0 = now();
    try {
      const startDate = new Date(t0.getTime() - 1 * 86400000).toISOString().slice(0, 10);
      const endDate   = new Date(t0.getTime() + windowDays * 86400000).toISOString().slice(0, 10);
      const appts = await sploseApi.getAppointments(startDate, endDate, null, { fresh: true });
      if (appts && appts._fetchComplete === false) {
        state.lastError = 'Splose page fetch incomplete — skipped';
        return { skipped: true, reason: 'incomplete' };
      }
      const { rows: local } = await db.pool.query(
        `SELECT id, user_id, splose_id, start_time, end_time, title, last_synced_to_splose, is_deleted, status FROM events
          WHERE splose_id IS NOT NULL
            AND start_time >= $1::timestamptz AND start_time <= $2::timestamptz`,
        [new Date(t0.getTime() - 1 * 86400000).toISOString(), new Date(t0.getTime() + windowDays * 86400000).toISOString()]
      );
      const { rows: pendingRows } = await db.pool.query(
        `SELECT q.event_id, e.splose_id FROM splose_sync_queue q LEFT JOIN events e ON e.id = q.event_id
          WHERE q.status IN ('pending', 'publishing', 'failed')`
      );
      const pendingEventIds = new Set(pendingRows.map(r => r.event_id));
      // Splose ids with a live queue row are also "the portal's" — a cancel that
      // has not been written yet must not come back as a new booking.
      for (const r of pendingRows) if (r.splose_id) pendingEventIds.add('splose:' + String(r.splose_id));
      // The portal's own copies of reports and non-face-to-face work are not bookings made in Splose.
      const copies = await require('./splose-activity-sync').copyAppointmentIds(db.pool, (appts || []).map(a => String(a.id)));
      const alerts = detectExternalChanges({ localEvents: local, sploseAppointments: (appts || []).filter(a => !copies.has(String(a.id))),
        pendingEventIds, now: t0, recentHours });
      // Portal bookings that never reached Splose and have nothing queued.
      const { rows: unlinkedRows } = await db.pool.query(
        `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.client_id, e.created_by_source, e.is_deleted, e.splose_id, e.splose_sync_ignored_at,
                (e.created_by_source = 'outlook') AS confirmed_outlook_session
           FROM events e
          WHERE e.splose_id IS NULL AND e.client_id IS NOT NULL AND ${sploseOfferableSql('e')}
            AND (e.is_deleted IS NULL OR e.is_deleted = FALSE)
            AND LOWER(COALESCE(e.status, '')) <> 'cancelled'
            AND e.splose_sync_ignored_at IS NULL
            AND e.start_time >= $1::timestamptz AND e.start_time <= $2::timestamptz`,
        [new Date(t0.getTime() - 1 * 86400000).toISOString(), new Date(t0.getTime() + windowDays * 86400000).toISOString()]
      );
      alerts.push(...detectUnlinked({ localEvents: unlinkedRows, pendingEventIds }));

      // "Still in Splose" is over for one that is cancelled there now.
      await db.pool.query(
        `UPDATE splose_change_alerts SET acknowledged_at = NOW(), verdict = 'valid', note = 'Cancelled in Splose'
          WHERE acknowledged_at IS NULL AND kind = 'created' AND details ? 'cancelledHere' AND splose_appointment_id = ANY($1::text[])`,
        [(appts || []).filter(isCancelledAppointment).map(a => String(a.id))]);

      let inserted = 0;
      const notify = new Map();
      const standing = new Set((appts || []).filter(a => !isCancelledAppointment(a)).map(a => String(a.id)));
      const byId = new Map((appts || []).map(a => [String(a.id), a]));
      for (const a of alerts) {
        const userId = a.userId || await userForPractitioner(a.practitionerId);
        if (a.kind === 'created' && userId) {
          const own = await ownAppointment(db.pool, userId, byId.get(a.sploseAppointmentId), { isLive: id => standing.has(id) });
          if (own && own.waiting) continue;   // the queued change takes it up; looked at again next time
          if (own && (own.duplicateOf || own.cancelledHere)) {
            a.eventId = own.eventId;
            a.details = { ...a.details, ...(own.duplicateOf ? { duplicateOf: own.duplicateOf, likely: true } : { cancelledHere: true }) };
          }
        }
        let verdict = 'keep';
        if (decideAlert) {
          // Unreadable settings must not silence a warning: fall back to asking.
          try { verdict = (await decideAlert(a, userId)) || 'keep'; } catch (_) { verdict = 'keep'; }
        }
        if (verdict === 'drop') continue;
        const r = await db.pool.query(
          `INSERT INTO splose_change_alerts (user_id, event_id, splose_appointment_id, kind, fingerprint, details)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (splose_appointment_id, kind, fingerprint) DO NOTHING
           RETURNING id`,
          [userId, a.eventId, a.sploseAppointmentId, a.kind, a.fingerprint.slice(0, 120), JSON.stringify(a.details || {})]
        );
        if (r.rows.length) {
          inserted++;
          if (verdict === 'auto' && autoApply && userId) {
            // Recorded first, so the import is on file either way; closed only
            // when it really happened.
            let out = null;
            try { out = await autoApply(a, userId); } catch (err) { log('Splose auto-import failed: ' + summariseError(err)); }
            if (out && (out.outcome === 'linked' || out.outcome === 'imported' || out.outcome === 'skipped')) {
              await db.pool.query(
                `UPDATE splose_change_alerts SET acknowledged_at = NOW(), verdict = 'valid', note = $2 WHERE id = $1`,
                [r.rows[0].id, out.outcome === 'skipped' ? 'Already in the portal' : 'Brought in automatically (Sync settings)']);
              continue;
            }
          }
          if (userId) notify.set(userId, (notify.get(userId) || 0) + 1);
        }
      }
      for (const [userId, count] of notify) {
        try { if (io) io.to(`user:${userId}`).emit('sploseExternalChange', { count }); } catch (_) { /* best effort */ }
      }
      state.lastRunAt = t0.toISOString(); state.lastOk = t0.toISOString(); state.lastError = null; state.lastAlerts = inserted;
      if (inserted) log(`Splose watcher: ${inserted} new change alert(s)`);
      return { alerts: inserted };
    } catch (err) {
      state.lastRunAt = t0.toISOString(); state.lastError = summariseError(err);
      log('Splose watcher failed: ' + state.lastError);
      return { error: state.lastError };
    } finally {
      running = false;
    }
  }

  return { run, state };
}

// ── Auto-sync (publish on its own after a quiet period) ──────────────────────
//
// "Sync Splose" stays for review, but a change should not have to wait for
// it: every queued change nudges a per-user timer, and when the calendar has
// been quiet for `delayMs` (never longer than `maxWaitMs` after the first
// nudge) the publishable part of that user's queue is written through the
// same paced publisher. The lag is the rate-limit protection: a burst of
// drags collapses into one run, runs never overlap (one at a time across all
// users, at least `minGapMs` apart), and each run is itself spaced 1.5 s per
// call, so the pollers keep their headroom under Splose's 60 calls a minute.
//
// Only changes that need nothing from the user go automatically: moves and
// cancellations always; a new booking only when it already names its client
// and service. Rows that failed once, and creates still waiting for a
// service, stay in the review list — the auto run never retries a failure,
// so a wrong row cannot burn the rate limit every minute.

const AUTO_SYNC_DELAY_MS    = 45 * 1000;
const AUTO_SYNC_MAX_WAIT_MS = 3 * 60 * 1000;
const AUTO_SYNC_MIN_GAP_MS  = 15 * 1000;

/** Pure: which live rows may be published without a review step. */
function autoPublishable(rows) {
  return (rows || []).filter((r) => {
    if (r.status !== 'pending') return false;
    // Tried before: left for a person, unless a person has just brought the session back.
    if (Number(r.attempts || 0) > 0 && !(r.action === 'create' && (r.payload || {})._reinstated)) return false;
    if (r.action === 'create') {
      const p = r.payload || {};
      return !!(p.patientId && p.serviceId);
    }
    return r.action === 'update' || r.action === 'cancel';
  });
}

function createAutoSync(deps) {
  const {
    db, publisher,
    delayMs = AUTO_SYNC_DELAY_MS,
    maxWaitMs = AUTO_SYNC_MAX_WAIT_MS,
    minGapMs = AUTO_SYNC_MIN_GAP_MS,
    now = () => Date.now(),
    log = () => {},
  } = deps;

  const timers = new Map();   // userId → { handle, firstTouchAt, dueAt }
  let chain = Promise.resolve();
  let lastRunEndedAt = 0;
  let stopped = false;
  // The database is closing (a restart, or a test file finishing): nothing can
  // be read or claimed any more. The changes stay queued, as after any restart.
  const over = () => stopped || !!(db.pool && db.pool.ending);

  function schedule(userId, waitMs, firstTouchAt) {
    const key = String(userId);
    const cur = timers.get(key);
    if (cur && cur.handle) clearTimeout(cur.handle);
    const handle = setTimeout(() => { fire(key).catch((e) => { if (!over()) log('Splose auto-sync: ' + e.message); }); }, Math.max(0, waitMs));
    if (handle && typeof handle.unref === 'function') handle.unref();
    timers.set(key, { handle, firstTouchAt, dueAt: now() + Math.max(0, waitMs) });
  }

  /** A change was queued for this user: (re)start their quiet-period timer. */
  function touch(userId) {
    if (over()) return;
    const key = String(userId);
    const cur = timers.get(key);
    const first = cur && cur.firstTouchAt ? cur.firstTouchAt : now();
    // Debounce, but never let a busy calendar postpone its sync for ever.
    const wait = Math.min(delayMs, Math.max(0, first + maxWaitMs - now()));
    schedule(key, wait, first);
  }

  async function fire(key) {
    timers.delete(key);
    if (over()) return null;
    // Someone is already publishing this user (a manual Sync Splose, say):
    // come back after another quiet period rather than colliding.
    if (publisher.status(key)) { schedule(key, delayMs, now()); return null; }
    const sinceLast = now() - lastRunEndedAt;
    if (sinceLast < minGapMs) { schedule(key, minGapMs - sinceLast, now()); return null; }

    const run = chain.then(async () => {
      if (over()) return null;
      const { rows } = await db.pool.query(
        `SELECT id, action, status, attempts, payload FROM splose_sync_queue
          WHERE user_id = $1 AND status IN ('pending', 'failed')`, [key]
      );
      const copiesOn = require('./feature-flags').isSploseCopySendEnabled();
      const { isHeld } = require('./splose-activity-sync');
      const ready = autoPublishable(rows.filter(r => !isHeld(r, copiesOn)));
      if (!ready.length) return { skipped: true, reason: 'nothing_ready' };
      const batchId = require('crypto').randomUUID();
      if (db.logAuditEvent) {
        await db.logAuditEvent({
          actorUserId: null, action: 'splose_sync_auto_started', targetType: 'splose_sync_queue', targetId: batchId,
          metadata: { forUser: key, queueIds: ready.length, trigger: 'auto' },
        }).catch(() => {});
      }
      log(`Splose auto-sync: writing ${ready.length} change(s) for ${key}`);
      try {
        return await publisher.publish(key, { queueIds: ready.map(r => String(r.id)), batchId, auto: true });
      } finally {
        lastRunEndedAt = now();
      }
    });
    chain = run.catch(() => {});
    return run;
  }

  function status(userId) {
    const t = timers.get(String(userId));
    return t ? { dueAt: new Date(t.dueAt).toISOString(), firstTouchAt: new Date(t.firstTouchAt).toISOString() } : null;
  }

  /** Tests and shutdown: drop every timer; nothing further fires. */
  function stop() {
    stopped = true;
    for (const t of timers.values()) if (t.handle) clearTimeout(t.handle);
    timers.clear();
  }

  return { touch, status, stop, _fire: fire };
}

module.exports = {
  coalesceChange, maybeInSplose,
  autoPublishable,
  createAutoSync,
  AUTO_SYNC_DELAY_MS,
  AUTO_SYNC_MAX_WAIT_MS,
  AUTO_SYNC_MIN_GAP_MS,
  planPublish,
  summariseError,
  detectExternalChanges,
  detectUnlinked,
  sploseOfferableSql,
  isSploseOfferable,
  isCancelledAppointment,
  enqueueChange,
  recoverInterrupted,
  ownAppointment,
  mayNeedCancel,
  listPending,
  createPublisher,
  createWatcher,
  DEFAULT_GAP_MS,
};

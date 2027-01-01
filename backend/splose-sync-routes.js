'use strict';

/**
 * SPLOSE DRAFT-AND-PUBLISH ROUTES (migration 058)
 *
 *   GET    /api/splose-sync/pending             this user's queued changes
 *   DELETE /api/splose-sync/pending/:id         discard one queued change
 *   POST   /api/splose-sync/pending/:id/done-by-hand  a support activity changed in Splose by
 *                                               hand (its API cannot move/remove one); no write
 *   POST   /api/splose-sync/publish             start publishing { queueIds?, overrides? }
 *   GET    /api/splose-sync/status              running? last result? counts
 *   GET    /api/splose-sync/alerts              open "changed inside Splose" alerts
 *   POST   /api/splose-sync/alerts/:id/ack      { verdict: 'valid'|'invalid', note? }
 *   GET    /api/splose/cancellation-reasons     reference list for the review panel
 *
 * Match, link or ignore (080) — for a calendar migrated into the portal by hand:
 *   GET    /api/splose-sync/matches             per queued create: is it already in Splose?
 *   POST   /api/splose-sync/pending/:id/link    { sploseAppointmentId } — adopt that appointment, no write
 *   POST   /api/splose-sync/link-matches        { queueIds? } — link every row with one exact match
 *   POST   /api/splose-sync/pending/:id/ignore  never write this booking to Splose
 *   POST   /api/splose-sync/ignore              { queueIds } — bulk ignore
 *   GET    /api/splose-sync/ignored             the ignored bookings
 *   POST   /api/splose-sync/ignored/:eventId/undo  Owner/Admin: undo an ignore (re-queues the create)
 * Link and ignore read Splose at most; they never write to it, so they work
 * with ENABLE_SPLOSE_WRITE off.
 *
 * Guards: signed in, not read-only. Everything is scoped to the caller's own
 * calendar (user_id) — owners and admins see their own queue too; a manager
 * booking on a therapist's behalf queues onto that therapist's calendar and
 * the therapist publishes it. Owner/admin may publish for another user via
 * ?userId= on publish/pending, which is how reception drives a week.
 */

const express = require('express');
const router = express.Router();
const db = require('./database');
const { requireAuth } = require('./permissions');
const sploseApi = require('./splose-api');
const outlookApi = require('./outlook-oauth');
const draftSync = require('./splose-draft-sync');
const sploseMatch = require('./splose-match');
const flags = require('./feature-flags');
const { getIo } = require('./webhook-state');

function denyReadOnly(req, res, next) {
  if (!req.user || req.user.role === 'read_only' || req.user.role === 'pre_employee') {
    return res.status(403).json({ error: 'Your account cannot change bookings', code: 'splose_sync_denied' });
  }
  next();
}

function requireDraftSync(req, res, next) {
  if (!flags.isSploseDraftSyncEnabled()) {
    return res.status(403).json({ error: 'Splose sync is switched off in this environment', code: 'feature_disabled', flag: 'ENABLE_SPLOSE_DRAFT_SYNC' });
  }
  next();
}

/**
 * Whose queue: own, or (owner/admin only) a named user of the SAME practice.
 * Resolved once per request by resolveSyncTarget (below); a therapist naming
 * someone else still gets her own queue, as documented above.
 */
function targetUserId(req) {
  return req.sploseSyncTargetUserId || req.session.userId;
}

/**
 * An owner/admin ?userId= must be a real person in the caller's practice
 * (audit OWNERCAL-3) — the same rule and 404 as sync-settings-routes. Without
 * this, an owner of one practice could read (titles carry client names),
 * discard, publish, link or ignore another practice's queued changes.
 */
async function resolveSyncTarget(req, res, next) {
  try {
    const asked = (req.query && req.query.userId) || (req.body && req.body.userId);
    if (!asked || String(asked) === String(req.session.userId) || !['owner', 'admin'].includes(req.user.role)) {
      req.sploseSyncTargetUserId = String(req.session.userId);
      return next();
    }
    const u = await db.getUser(String(asked)).catch(() => null);
    if (!u || String(u.organisation_id ?? '') !== String(req.user.organisation_id ?? '')) {
      return res.status(404).json({ error: 'No such person', code: 'not_found' });
    }
    req.sploseSyncTargetUserId = String(u.id);
    next();
  } catch (err) {
    console.error('splose-sync target error:', err.message);
    res.status(500).json({ error: 'Something went wrong with Splose sync' });
  }
}

const safe = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error('splose-sync route error:', err.message);
  res.status(500).json({ error: 'Something went wrong with Splose sync' });
});

// Lazily built so tests can mock splose-api before the first request.
let _publisher = null;
function publisher() {
  if (!_publisher) {
    _publisher = draftSync.createPublisher({
      db, sploseApi, io: getIo(),
      // When a queued move finds Splose already cancelled the appointment, the
      // portal copy is cancelled to match; keep the Outlook mirror in step.
      onLocalCancelled: async (eventId, userId) => {
        if (!flags.isOutlookWriteEnabled()) return;
        const r = await db.pool.query('SELECT outlook_id FROM events WHERE id = $1', [eventId]);
        const outlookId = r.rows[0] && r.rows[0].outlook_id;
        if (!outlookId) return;
        const token = await outlookTokenFor(userId);
        if (token) await outlookApi.deleteOutlookEvent(token, outlookId);
      },
      gapMs: process.env.NODE_ENV === 'test' ? 0 : draftSync.DEFAULT_GAP_MS,
      onRequeued: (userId) => notifyQueued(userId),
      log: (m) => console.log('📤 ' + m),
    });
  }
  return _publisher;
}

// Auto-sync shares the publisher (one `running` map, so an automatic run and
// a manual Sync Splose can never overlap for the same user).
let _autoSync = null;
function autoSync() {
  if (!_autoSync) {
    const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
    _autoSync = draftSync.createAutoSync({
      db, publisher: publisher(),
      delayMs:   num(process.env.SPLOSE_AUTO_SYNC_DELAY_MS,    draftSync.AUTO_SYNC_DELAY_MS),
      maxWaitMs: num(process.env.SPLOSE_AUTO_SYNC_MAX_WAIT_MS, draftSync.AUTO_SYNC_MAX_WAIT_MS),
      minGapMs:  num(process.env.SPLOSE_AUTO_SYNC_MIN_GAP_MS,  draftSync.AUTO_SYNC_MIN_GAP_MS),
      log: (m) => console.log('📤 ' + m),
    });
  }
  return _autoSync;
}

/**
 * Called by the calendar routes after a change is queued. Starts (or
 * restarts) that user's quiet-period timer; a no-op when auto-sync is off.
 */
function notifyQueued(userId) {
  if (!userId || !flags.isSploseAutoSyncEnabled()) return false;
  // Sync settings (081): only a calendar whose portal → Splose sync is set to
  // run automatically publishes on its own; the rest wait for "Sync Splose".
  // The instance is taken NOW: the settings read is async, and a reset (or
  // shutdown) in between stops this instance, so a late touch is a no-op
  // instead of starting a fresh timer that outlives the database pool.
  const prefsMod = require('./sync-preferences');
  const runner = autoSync();
  prefsMod.effectiveOrNull(db, userId)
    .then((p) => { if (prefsMod.allows(p, 'portal_to_splose')) runner.touch(userId); })
    .catch(() => {});
  return true;
}

router.use('/api/splose-sync', requireAuth, denyReadOnly, requireDraftSync, resolveSyncTarget);

/** A report / non-face-to-face copy's client by name, from the event's booking (G4-4). */
function activityClientName(r, p) {
  const b = (r.event_meta && r.event_meta.booking) || {};
  const pid = String(p.patientId);
  const hit = Array.isArray(b.clients) ? b.clients.find(c => c && String(c.clientId) === pid) : null;
  if (hit && hit.clientName) return hit.clientName;
  if (b.clientId != null && String(b.clientId) === pid && b.clientName) return b.clientName;
  return r.client_id != null && String(r.client_id) === pid ? r.client_name || null : null;
}

function rowView(r) {
  const p = r.payload || {};
  const isActivity = p.target === 'activity';
  // Where Splose has the published copy now (custom_metadata.sploseActivities),
  // so a change to it can be read against Splose (G4-4).
  const held = isActivity && p.patientId != null && r.event_meta && r.event_meta.sploseActivities
    ? r.event_meta.sploseActivities[String(p.patientId)] || null : null;
  return {
    id: r.id, eventId: r.event_id, action: r.action, status: r.status, error: r.error || null,
    maybeInSplose: draftSync.maybeInSplose(r),   // sent once, answer lost
    byHand: require('./splose-activity-sync').isByHand(r),
    held: require('./splose-activity-sync').isHeld(r, flags.isSploseCopySendEnabled()),
    attempts: r.attempts, createdAt: r.created_at, updatedAt: r.updated_at,
    sploseAppointmentId: r.splose_appointment_id || r.splose_id || null,
    title: r.event_title, start: p.start || r.start_time, end: p.end || r.end_time,
    clientName: isActivity ? activityClientName(r, p) : r.client_name || null,
    inSplose: held && held.start ? { start: held.start, end: held.end || null } : null,
    payload: {
      patientId: p.patientId || null, serviceId: p.serviceId || null, locationId: p.locationId || null,
      caseId: p.caseId || null, practitionerId: p.practitionerId || null, reasonId: p.reasonId || null,
      note: p.note || '', sessionType: p.sessionType || null,
      // A report / non-face-to-face copy (splose-activity-sync.js): its own times, kind and target.
      ...(p.target === 'activity' ? { target: 'activity', group: p.group || null, bookingKind: p.bookingKind || null,
        start: p.start || null, end: p.end || null, sploseActivityId: p.sploseActivityId || null } : {}),
    },
  };
}

router.get('/api/splose-sync/pending', safe(async (req, res) => {
  const userId = targetUserId(req);
  const rows = await draftSync.listPending(db, userId);
  const changes = rows.map(rowView);
  // The review picks the standard or the Early Intervention service by age, as
  // the publisher does (null = no date of birth on file: the person chooses).
  const A = require('./splose-activity-sync');
  await Promise.all(rows.map(async (r, i) => {
    if (!isActivityRow(r) || r.action !== 'create') return;
    const p = r.payload;
    changes[i].payload.earlyIntervention = await A.earlyInterventionFor(db,
      { userId: r.user_id, patientId: p.patientId, start: p.start || r.start_time, meta: r.event_meta });
  }));
  res.json({ userId, count: rows.filter(r => r.status !== 'publishing').length, changes });
}));

const MAYBE_IN_SPLOSE = 'This may already be in Splose: it was sent once and the answer was lost. Check Splose, and remove it there if it should not stand.';

router.delete('/api/splose-sync/pending/:id', safe(async (req, res) => {
  const userId = targetUserId(req);
  const r = await db.pool.query(
    `UPDATE splose_sync_queue SET status = 'discarded', updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'failed') RETURNING id, action, payload`,
    [req.params.id, userId]
  );
  if (!r.rows.length) return res.status(404).json({ error: 'No such pending change' });
  res.json({ ok: true, discarded: r.rows[0].id, warning: draftSync.maybeInSplose(r.rows[0]) ? MAYBE_IN_SPLOSE : undefined });
}));

// A published support activity was moved or removed in the portal; Splose's
// API cannot follow, so the user changed it in Splose by hand. Records that —
// no Splose call, so it works with ENABLE_SPLOSE_WRITE off.
router.post('/api/splose-sync/pending/:id/done-by-hand', safe(async (req, res) => {
  const userId = targetUserId(req);
  const done = await require('./splose-activity-sync').markDoneByHand(db, req.params.id, userId);
  if (!done) return res.status(404).json({ error: 'No such change to fix in Splose by hand', code: 'not_found' });
  res.json({ ok: true, done: done.id });
}));

router.post('/api/splose-sync/publish', safe(async (req, res) => {
  const userId = targetUserId(req);
  // Refused up front (080): starting a run that can only fail would mark
  // every row failed, and a failed row is never auto-synced again.
  if (!flags.isSploseWriteEnabled()) {
    return res.status(403).json({ error: 'Splose writing is switched off in this environment', code: 'splose_write_disabled', flag: 'ENABLE_SPLOSE_WRITE' });
  }
  const queueIds = Array.isArray(req.body && req.body.queueIds) ? req.body.queueIds.map(String) : null;
  const overrides = (req.body && typeof req.body.overrides === 'object' && req.body.overrides) || {};
  // Only allow overriding the review-time fields, never the target event/client.
  const cleaned = {};
  for (const [id, o] of Object.entries(overrides)) {
    if (!o || typeof o !== 'object') continue;
    const c = {};
    if (o.serviceId)  c.serviceId  = Number(o.serviceId);
    if (o.locationId) c.locationId = Number(o.locationId);
    if (o.caseId)     c.caseId     = Number(o.caseId);
    if (o.reasonId)   c.reasonId   = Number(o.reasonId);
    if (typeof o.note === 'string') c.note = o.note.slice(0, 500);
    cleaned[id] = c;
  }
  const pub = publisher();
  const already = pub.status(userId);
  if (already) return res.status(409).json({ error: 'A sync is already running', status: already });

  const batchId = require('crypto').randomUUID();
  await db.logAuditEvent({
    actorUserId: req.session.userId, action: 'splose_sync_publish_started', targetType: 'splose_sync_queue', targetId: batchId,
    metadata: { forUser: userId, queueIds: queueIds ? queueIds.length : 'all' }, organisationId: req.user.organisation_id || null,
  }).catch(() => {});
  // Fire and forget — the run is paced under the rate limit and can take minutes.
  pub.publish(userId, { queueIds, batchId, overrides: cleaned }).catch((err) => {
    console.error('Splose publish run failed:', err.message);
  });
  res.status(202).json({ ok: true, batchId, started: true });
}));

router.get('/api/splose-sync/status', safe(async (req, res) => {
  const userId = targetUserId(req);
  const pub = publisher();
  const counts = await db.pool.query(
    `SELECT status, COUNT(*)::int AS n FROM splose_sync_queue WHERE user_id = $1 GROUP BY status`, [userId]
  );
  const byStatus = {};
  for (const r of counts.rows) byStatus[r.status] = r.n;
  res.json({
    userId,
    running: pub.status(userId),
    lastRun: pub.lastResult(userId),
    counts: byStatus,
    writeEnabled: flags.isSploseWriteEnabled(),
    autoSyncEnabled: flags.isSploseAutoSyncEnabled(),
    autoSync: flags.isSploseAutoSyncEnabled() ? autoSync().status(userId) : null,
  });
}));

router.get('/api/splose-sync/alerts', safe(async (req, res) => {
  const userId = targetUserId(req);
  const manager = ['owner', 'admin'].includes(req.user.role);
  // Managers also see alerts for practitioners with no portal account yet.
  const r = await db.pool.query(
    `SELECT a.*, e.title AS event_title, (e.id IS NOT NULL AND e.is_deleted IS NOT TRUE AND LOWER(COALESCE(e.status, '')) <> 'cancelled') AS event_stands
       FROM splose_change_alerts a
       LEFT JOIN events e ON e.id = a.event_id
      WHERE a.acknowledged_at IS NULL AND (a.user_id = $1 ${manager ? 'OR a.user_id IS NULL' : ''})
        AND NOT (a.kind = 'unlinked' AND COALESCE(e.splose_sync_ignored_at IS NOT NULL, FALSE))
        -- "cancelled here, still in Splose" no longer holds once a session has that appointment, or the booking is back and will take it up
        AND NOT (a.kind = 'created' AND a.details ? 'cancelledHere' AND (
              EXISTS (SELECT 1 FROM events h WHERE h.splose_id = a.splose_appointment_id)
              OR (e.is_deleted IS NOT TRUE AND LOWER(COALESCE(e.status, '')) <> 'cancelled' AND EXISTS (
                    SELECT 1 FROM splose_sync_queue w WHERE w.event_id = e.id AND w.action = 'create' AND w.status IN ('pending','publishing','failed')))))
      ORDER BY a.detected_at
      LIMIT 50`,
    [userId]
  );
  // Brought back but not on its way: an ordinary "booked in Splose" question, which links it.
  for (const a of r.rows) if (a.event_stands && a.details && a.details.cancelledHere) delete a.details.cancelledHere;
  res.json({ alerts: r.rows.map(a => ({
    id: a.id, kind: a.kind, sploseAppointmentId: a.splose_appointment_id, eventId: a.event_id,
    title: a.event_title || (a.details && a.details.title) || null, details: a.details || {}, detectedAt: a.detected_at,
  })) });
}));

const SPLOSE_UNREADABLE = { error: 'Splose could not be read, so nothing was changed. Try again.', code: 'splose_unreadable' };

/**
 * Acknowledge an alert. verdict 'valid' applies the Splose-side change to the
 * portal's copy (and best-effort to Outlook); 'invalid' records it for the
 * owner and leaves the portal as it is — the correction is made in Splose.
 */
router.post('/api/splose-sync/alerts/:id/ack', safe(async (req, res) => {
  const userId = req.session.userId;
  const verdict = req.body && req.body.verdict;
  if (!['valid', 'invalid'].includes(verdict)) return res.status(400).json({ error: "verdict must be 'valid' or 'invalid'" });
  const note = req.body && typeof req.body.note === 'string' ? req.body.note.slice(0, 500) : null;
  const manager = ['owner', 'admin'].includes(req.user.role);

  const found = await db.pool.query(
    `SELECT * FROM splose_change_alerts WHERE id = $1 AND acknowledged_at IS NULL
        AND (user_id = $2 ${manager ? 'OR user_id IS NULL' : ''})`,
    [req.params.id, userId]
  );
  const alert = found.rows[0];
  if (!alert) return res.status(404).json({ error: 'No such open alert' });
  if (alert.kind === 'created' && verdict === 'valid') {
    // Looked at again now: the booking may have changed since the alert was raised.
    const d = alert.details || {};
    const look = (more) => draftSync.ownAppointment(db.pool, alert.user_id, { ...d, ...more, id: alert.splose_appointment_id });
    let own = await look() || {};
    if (own.eventId) {
      // Ask Splose before refusing: when this one was made, and whether the other still stands.
      let is, other;
      try {
        is = await inSplose(alert.splose_appointment_id);
        if (is && is.createdAt && !d.createdAt) own = await look({ createdAt: is.createdAt }) || {};
        other = own.duplicateOf ? await inSplose(own.duplicateOf) : null;
      } catch (_) {
        return res.status(503).json(SPLOSE_UNREADABLE);
      }
      if (!is) return res.status(409).json({ error: 'Splose no longer has this appointment. Nothing was changed.', code: 'splose_cancelled' });
      if (own.duplicateOf && !other) {
        const moved = await takeRebooked(alert, own, userId);
        if (!moved) return res.status(409).json({ error: 'This booking changed while you were looking. Refresh and try again.', code: 'event_changed' });
        await db.logAuditEvent({ actorUserId: userId, action: 'splose_external_change_valid', targetType: 'splose_change_alerts', targetId: alert.id,
          metadata: { kind: alert.kind, sploseAppointmentId: alert.splose_appointment_id, rebooked: own.duplicateOf, applied: true }, organisationId: req.user.organisation_id || null }).catch(() => {});
        return res.json({ ok: true, verdict, applied: { kind: 'created', changed: true, eventId: own.eventId, rebooked: true } });
      }
    }
    if (d.duplicateOf || own.duplicateOf) {
      return res.status(409).json({ error: 'This client is already booked in the portal at this time under another Splose number. Cancel the extra one in Splose. If it really is a second session, book it in the portal.', code: 'duplicate' });
    }
    if (own.mine) {
      return res.status(409).json({ error: own.waiting
        ? 'This is the portal’s own copy of a report or other work, not a new booking. Press Sync Splose and it will be matched.'
        : 'The portal sent this one itself, so it is not a new booking. If it is not wanted in Splose, cancel it there.', code: 'own_booking' });
    }
    if (own.cancelledHere || (d.cancelledHere && !own.eventId)) {
      return res.status(409).json({ error: 'This looks like a booking the portal sent and then cancelled. If it is, cancel it in Splose. If it is a new booking, make it in the portal.', code: 'own_booking' });
    }
  }
  // Splose → portal switched off for this calendar: a "booked in Splose"
  // alert can no longer bring the appointment in.
  if (alert.kind === 'created' && verdict === 'valid' && alert.user_id) {
    const p = await require('./sync-preferences').effectiveOrNull(db, alert.user_id);
    if (!require('./sync-preferences').allows(p, 'splose_to_portal', { manual: true })) {
      return res.status(409).json({ error: 'Splose → portal is switched off in Calendar sync settings', code: 'sync_off' });
    }
  }

  let applied = null;
  if (verdict === 'valid') {
    try { applied = await applyExternalChange(alert, alert.user_id || userId, userId); }
    catch (err) { if (err.code === 'splose_unreadable') return res.status(503).json(SPLOSE_UNREADABLE); throw err; }
  }
  await db.pool.query(
    `UPDATE splose_change_alerts SET acknowledged_at = NOW(), acknowledged_by = $2, verdict = $3, note = $4 WHERE id = $1`,
    [alert.id, userId, verdict, note]
  );
  await db.logAuditEvent({
    actorUserId: userId, action: 'splose_external_change_' + verdict, targetType: 'splose_change_alerts', targetId: alert.id,
    metadata: { kind: alert.kind, sploseAppointmentId: alert.splose_appointment_id, applied: !!applied }, organisationId: req.user.organisation_id || null,
  }).catch(() => {});
  res.json({ ok: true, verdict, applied });
}));

// ── Match, link or ignore (080) ──────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPLOSE_ID_RE = /^\d{1,20}$/;
const isManager = (req) => ['owner', 'admin'].includes(req.user && req.user.role);

function sploseConnected() {
  return typeof sploseApi.isConfigured !== 'function' || sploseApi.isConfigured();
}

/** A live queued create of this user's calendar, joined to its event. */
async function loadLiveCreate(queueId, userId) {
  if (!UUID_RE.test(String(queueId))) return null;
  const r = await db.pool.query(
    `SELECT q.id, q.user_id, q.event_id, q.action, q.status, q.payload,
            e.splose_id, e.client_id, e.start_time, e.end_time, e.is_deleted, e.splose_sync_ignored_at
       FROM splose_sync_queue q JOIN events e ON e.id = q.event_id
      WHERE q.id = $1 AND q.user_id = $2 AND q.status IN ('pending', 'failed')`,
    [queueId, userId]
  );
  return r.rows[0] || null;
}

function refusal(status, code, error) { return { status, code, error }; }

/** Can this queued create be the appointment Splose already holds? null = yes. */
function linkRefusal(row, appt, practitionerId) {
  if (!row) return refusal(404, 'not_found', 'No such pending change');
  if (row.action !== 'create') return refusal(409, 'not_a_create', 'Only a new appointment can be linked to one already in Splose');
  if (row.splose_id) return refusal(409, 'already_linked', 'This booking is already linked to Splose');
  if (!appt) return refusal(404, 'splose_not_found', 'Splose has no appointment with that number');
  if (draftSync.isCancelledAppointment(appt)) return refusal(409, 'splose_cancelled', 'That Splose appointment is cancelled');
  const patient = String((row.payload && row.payload.patientId) || row.client_id || '');
  const holds = (appt.patients || []).map(p => String(p.patientId));
  if (!patient || !holds.includes(patient)) return refusal(409, 'patient_mismatch', 'That Splose appointment is for a different client');
  if (practitionerId && appt.practitionerId && String(practitionerId) !== String(appt.practitionerId)) {
    return refusal(409, 'practitioner_mismatch', 'That Splose appointment belongs to another practitioner');
  }
  return null;
}

/**
 * Adopt a Splose appointment as this booking: the event takes its splose_id
 * (so the watcher knows it, and later edits queue an update or cancel against
 * it), the queued create is resolved as 'linked', and any open "unlinked" /
 * "created in Splose" alert about the pair is closed. One transaction; the
 * one-live-row-per-Splose-id index (061) is the last word on duplicates.
 */
async function applyLink(row, sploseId, actorUserId) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const held = await client.query(`SELECT id FROM events WHERE splose_id = $1 AND id <> $2 LIMIT 1`, [sploseId, row.event_id]);
    if (held.rows.length || (await require('./splose-activity-sync').copyAppointmentIds(client, [sploseId])).size) { await client.query('ROLLBACK'); return refusal(409, 'already_linked_elsewhere', 'That Splose appointment is already linked to another portal booking'); }
    const patient = (row.payload && row.payload.patientId) || row.client_id || null;
    const ev = await client.query(
      `UPDATE events SET splose_id = $2, client_id = COALESCE(client_id, $3), last_synced_to_splose = NOW(), updated_at = NOW()
        WHERE id = $1 AND splose_id IS NULL AND splose_sync_ignored_at IS NULL AND (is_deleted IS NULL OR is_deleted = FALSE)
        RETURNING id`,
      [row.event_id, sploseId, patient !== null ? String(patient) : null]
    );
    if (!ev.rows.length) { await client.query('ROLLBACK'); return refusal(409, 'event_changed', 'This booking changed while you were looking — refresh and try again'); }
    const q = await client.query(
      `UPDATE splose_sync_queue SET status = 'done', resolution = 'linked', splose_appointment_id = $2, error = NULL, updated_at = NOW()
        WHERE id = $1 AND status IN ('pending', 'failed') RETURNING id`,
      [row.id, sploseId]
    );
    if (!q.rows.length) { await client.query('ROLLBACK'); return refusal(409, 'queue_changed', 'This change is no longer waiting — refresh and try again'); }
    await client.query(
      `UPDATE splose_change_alerts SET acknowledged_at = NOW(), acknowledged_by = $3, verdict = 'valid', note = 'Linked to a portal booking'
        WHERE acknowledged_at IS NULL
          AND ((kind = 'unlinked' AND event_id = $1) OR (kind = 'created' AND splose_appointment_id = $2))`,
      [row.event_id, sploseId, actorUserId]
    );
    await client.query('COMMIT');
    return null;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return refusal(409, 'already_linked_elsewhere', 'That Splose appointment is already linked to another portal booking');
    throw err;
  } finally {
    client.release();
  }
}

async function auditLink(req, row, sploseId, how) {
  await db.logAuditEvent({
    actorUserId: req.session.userId, action: 'splose_sync_linked', targetType: 'events', targetId: row.event_id,
    metadata: { queueId: row.id, sploseAppointmentId: sploseId, forUser: row.user_id, how }, organisationId: req.user.organisation_id || null,
  }).catch(() => {});
}

/** Link and ignore change the queue; never while this user's run is writing it. */
function runningRefusal(userId) {
  return publisher().status(userId) ? refusal(409, 'sync_running', 'A sync is running — wait for it to finish') : null;
}

function isActivityRow(r) { return !!(r && r.payload && r.payload.target === 'activity'); }

router.get('/api/splose-sync/matches', safe(async (req, res) => {
  const userId = targetUserId(req);
  if (!sploseConnected()) return res.status(503).json({ error: 'Splose is not connected', code: 'splose_not_connected' });
  // A copy is its own record, never the event's appointment, so it has no match to link.
  const rows = (await draftSync.listPending(db, userId)).filter(r => !isActivityRow(r));
  let result;
  try {
    result = await sploseMatch.computeMatches({ db, sploseApi, userId, rows });
  } catch (err) {
    return res.status(502).json({ error: 'Could not read Splose to look for matches: ' + draftSync.summariseError(err), code: 'splose_read_failed' });
  }
  res.json({ userId, windowMinutes: sploseMatch.MATCH_WINDOW_MINUTES, checkedAt: new Date().toISOString(), matches: result.matches });
}));

router.post('/api/splose-sync/pending/:id/link', safe(async (req, res) => {
  const userId = targetUserId(req);
  const sploseId = String((req.body && req.body.sploseAppointmentId) || '');
  if (!SPLOSE_ID_RE.test(sploseId)) return res.status(400).json({ error: 'sploseAppointmentId must be a Splose appointment number' });
  const busy = runningRefusal(userId);
  if (busy) return res.status(busy.status).json(busy);
  const row = await loadLiveCreate(req.params.id, userId);
  if (!row) return res.status(404).json({ error: 'No such pending change', code: 'not_found' });
  if (isActivityRow(row)) return res.status(409).json({ error: 'A report or non-face-to-face record cannot be linked to a Splose appointment', code: 'activity_not_linkable' });
  if (!sploseConnected()) return res.status(503).json({ error: 'Splose is not connected', code: 'splose_not_connected' });
  let appt = null;
  try {
    appt = await sploseApi.getAppointment(sploseId);
  } catch (err) {
    const st = err.response && err.response.status;
    if (st !== 404) return res.status(502).json({ error: 'Could not read Splose: ' + draftSync.summariseError(err), code: 'splose_read_failed' });
  }
  const practitionerId = (row.payload && row.payload.practitionerId) || await sploseMatch._practitionerFor(db, row.user_id);
  const no = linkRefusal(row, appt, practitionerId) || await applyLink(row, sploseId, req.session.userId);
  if (no) return res.status(no.status).json(no);
  await auditLink(req, row, sploseId, 'single');
  res.json({ ok: true, queueId: row.id, eventId: row.event_id, sploseAppointmentId: sploseId });
}));

router.post('/api/splose-sync/link-matches', safe(async (req, res) => {
  const userId = targetUserId(req);
  const only = Array.isArray(req.body && req.body.queueIds) ? new Set(req.body.queueIds.map(String)) : null;
  const busy = runningRefusal(userId);
  if (busy) return res.status(busy.status).json(busy);
  if (!sploseConnected()) return res.status(503).json({ error: 'Splose is not connected', code: 'splose_not_connected' });
  const rows = (await draftSync.listPending(db, userId)).filter(r => (!only || only.has(String(r.id))) && !isActivityRow(r));
  let result;
  try {
    // A fresh read: a bulk link must not trust a list cached before a change in Splose.
    result = await sploseMatch.computeMatches({ db, sploseApi, userId, rows, fresh: true, withNames: false });
  } catch (err) {
    return res.status(502).json({ error: 'Could not read Splose to look for matches: ' + draftSync.summariseError(err), code: 'splose_read_failed' });
  }
  const plan = sploseMatch.planBulkLink(result.matches);
  const byAppt = new Map(result.appointments.map(a => [String(a.id), a]));
  const byRow = new Map(rows.map(r => [String(r.id), r]));
  const linked = [], skipped = [];
  for (const p of plan) {
    const row = byRow.get(String(p.queueId));
    const no = linkRefusal(row, byAppt.get(p.sploseAppointmentId), result.practitionerId)
      || await applyLink(row, p.sploseAppointmentId, req.session.userId);
    if (no) { skipped.push({ queueId: p.queueId, code: no.code }); continue; }
    await auditLink(req, row, p.sploseAppointmentId, 'bulk_exact');
    linked.push({ queueId: row.id, eventId: row.event_id, sploseAppointmentId: p.sploseAppointmentId });
  }
  const considered = Object.keys(result.matches).length;
  res.json({ ok: true, linked, skipped, considered, notEligible: considered - plan.length });
}));

async function ignoreRow(req, row) {
  const actor = req.session.userId;
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const ev = await client.query(
      `UPDATE events SET splose_sync_ignored_at = NOW(), splose_sync_ignored_by = $2, updated_at = NOW()
        WHERE id = $1 AND splose_id IS NULL AND splose_sync_ignored_at IS NULL RETURNING id`,
      [row.event_id, actor]
    );
    if (!ev.rows.length) { await client.query('ROLLBACK'); return refusal(409, 'event_changed', 'This booking can no longer be ignored — refresh and try again'); }
    const q = await client.query(
      `UPDATE splose_sync_queue SET status = 'discarded', resolution = 'ignored', updated_at = NOW()
        WHERE id = $1 AND status IN ('pending', 'failed') RETURNING id`, [row.id]);
    if (!q.rows.length) { await client.query('ROLLBACK'); return refusal(409, 'queue_changed', 'This change is no longer waiting — refresh and try again'); }
    await client.query(
      `UPDATE splose_change_alerts SET acknowledged_at = NOW(), acknowledged_by = $2, verdict = 'invalid', note = 'Ignored for Splose sync'
        WHERE acknowledged_at IS NULL AND kind = 'unlinked' AND event_id = $1`, [row.event_id, actor]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await db.logAuditEvent({
    actorUserId: actor, action: 'splose_sync_ignored', targetType: 'events', targetId: row.event_id,
    metadata: { queueId: row.id, forUser: row.user_id }, organisationId: req.user.organisation_id || null,
  }).catch(() => {});
  return null;
}

function ignoreRefusal(row) {
  if (!row) return refusal(404, 'not_found', 'No such pending change');
  if (row.action !== 'create' || row.splose_id) return refusal(409, 'not_a_create', 'Only a new appointment that is not in Splose can be ignored');
  return null;
}

router.post('/api/splose-sync/pending/:id/ignore', safe(async (req, res) => {
  const userId = targetUserId(req);
  const busy = runningRefusal(userId);
  if (busy) return res.status(busy.status).json(busy);
  const row = await loadLiveCreate(req.params.id, userId);
  const no = ignoreRefusal(row) || await ignoreRow(req, row);
  if (no) return res.status(no.status).json(no);
  res.json({ ok: true, queueId: row.id, eventId: row.event_id, warning: draftSync.maybeInSplose(row) ? MAYBE_IN_SPLOSE : undefined });
}));

router.post('/api/splose-sync/ignore', safe(async (req, res) => {
  const userId = targetUserId(req);
  const ids = Array.isArray(req.body && req.body.queueIds) ? req.body.queueIds.map(String).slice(0, 500) : [];
  if (!ids.length) return res.status(400).json({ error: 'queueIds is required' });
  const busy = runningRefusal(userId);
  if (busy) return res.status(busy.status).json(busy);
  const ignored = [], skipped = [];
  for (const id of ids) {
    const row = await loadLiveCreate(id, userId);
    const no = ignoreRefusal(row) || await ignoreRow(req, row);
    if (no) skipped.push({ queueId: id, code: no.code }); else ignored.push({ queueId: row.id, eventId: row.event_id });
  }
  res.json({ ok: true, ignored, skipped });
}));

router.get('/api/splose-sync/ignored', safe(async (req, res) => {
  const userId = targetUserId(req);
  const r = await db.pool.query(
    `SELECT e.id, e.title, e.start_time, e.end_time, e.client_name, e.splose_sync_ignored_at
       FROM events e
      WHERE e.user_id = $1 AND e.splose_sync_ignored_at IS NOT NULL AND (e.is_deleted IS NULL OR e.is_deleted = FALSE)
      ORDER BY e.start_time
      LIMIT 500`,
    [userId]
  );
  res.json({ userId, canUndo: isManager(req), count: r.rows.length, events: r.rows.map(e => ({
    eventId: e.id, title: e.title, start: e.start_time, end: e.end_time, clientName: e.client_name || null,
    ignoredAt: e.splose_sync_ignored_at,
  })) });
}));

/** Owner/Admin: undo an ignore. The booking is queued for Splose again. */
router.post('/api/splose-sync/ignored/:eventId/undo', safe(async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: 'Only an Owner or Admin can undo an ignore', code: 'splose_sync_denied' });
  const userId = targetUserId(req);
  if (!UUID_RE.test(String(req.params.eventId))) return res.status(404).json({ error: 'No such ignored booking' });
  const r = await db.pool.query(
    `UPDATE events SET splose_sync_ignored_at = NULL, splose_sync_ignored_by = NULL, updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND splose_sync_ignored_at IS NOT NULL
      RETURNING id, user_id, title, start_time, end_time, client_id, splose_id, is_deleted`,
    [req.params.eventId, userId]
  );
  const e = r.rows[0];
  if (!e) return res.status(404).json({ error: 'No such ignored booking' });
  // The "unlinked" alert for it was closed on ignore and is keyed once per
  // event, so the watcher would not offer it again: queue the create directly.
  let queued = null;
  if (!e.splose_id && e.client_id && !e.is_deleted) {
    const last = await db.pool.query(
      `SELECT payload FROM splose_sync_queue WHERE event_id = $1 AND action = 'create' ORDER BY created_at DESC LIMIT 1`, [e.id]);
    const prev = (last.rows[0] && last.rows[0].payload) || {};
    const qrow = await draftSync.enqueueChange(db, {
      userId: e.user_id, createdBy: req.session.userId, eventId: e.id, action: 'create',
      payload: { ...prev, start: new Date(e.start_time).toISOString(), end: new Date(e.end_time).toISOString(),
        patientId: prev.patientId || (Number(e.client_id) || e.client_id), summary: prev.summary || e.title },
    });
    queued = qrow ? qrow.id : null;
    if (qrow) notifyQueued(e.user_id);
  }
  await db.logAuditEvent({
    actorUserId: req.session.userId, action: 'splose_sync_ignore_undone', targetType: 'events', targetId: e.id,
    metadata: { forUser: e.user_id, requeued: !!queued }, organisationId: req.user.organisation_id || null,
  }).catch(() => {});
  res.json({ ok: true, eventId: e.id, queued });
}));

async function outlookTokenFor(userId) {
  try {
    const user = await db.getUser(userId);
    if (!user || !user.access_token) return null;
    const expiresAt = user.token_expires_at ? new Date(user.token_expires_at).getTime() : 0;
    if (expiresAt > Date.now() + 60000) return user.access_token;
    if (!user.refresh_token) return null;
    const refreshed = await outlookApi.refreshAccessToken(user.refresh_token);
    await db.updateUserTokens(user.id, refreshed.accessToken, refreshed.refreshToken, refreshed.expiresIn);
    return refreshed.accessToken;
  } catch (_) { return null; }
}

/** Bring the portal (and Outlook, best effort) into line with a valid Splose-side change. */
/** An appointment as Splose has it now, or null when it is cancelled or gone. */
async function inSplose(id) {
  try {
    const a = await sploseApi.getAppointment(id);
    return a && !draftSync.isCancelledAppointment(a) ? a : null;
  } catch (err) {
    if (err.response && err.response.status === 404) return null;
    throw err;
  }
}

/** The session's old appointment was cancelled in Splose and booked again there: it takes the new number. */
async function takeRebooked(alert, own, actorUserId) {
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const r = await c.query(
      `UPDATE events SET splose_id = $3, last_synced_to_splose = NOW(), updated_at = NOW()
        WHERE id = $1 AND splose_id = $2 AND is_deleted IS NOT TRUE AND LOWER(COALESCE(status, '')) <> 'cancelled' AND NOT EXISTS (SELECT 1 FROM events o WHERE o.splose_id = $3)`,
      [own.eventId, own.duplicateOf, alert.splose_appointment_id]);
    if (!r.rowCount) { await c.query('ROLLBACK'); return false; }
    // What was said about the old number no longer says anything about this session.
    await c.query(
      `UPDATE splose_change_alerts SET acknowledged_at = NOW(), acknowledged_by = $3, verdict = 'valid', note = 'Booked again in Splose; the session now follows the new appointment'
        WHERE acknowledged_at IS NULL AND (id = $1 OR (event_id = $2 AND splose_appointment_id = $4))`, [alert.id, own.eventId, actorUserId, own.duplicateOf]);
    await c.query('COMMIT');
    return true;
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err; }
  finally { c.release(); }
}

/**
 * The session's appointment is gone from Splose. If the watcher had found a
 * second one there for the same session and it still stands, the session
 * follows that one: removing it would leave the client booked in Splose with
 * nothing here to bill. Cancelling that one too then removes the session.
 */
async function followTheOther(alert, actorUserId) {
  const { rows } = await db.pool.query(
    `SELECT a.* FROM splose_change_alerts a JOIN events e ON e.id = a.event_id AND e.splose_id = $2 AND e.is_deleted IS NOT TRUE
      WHERE a.event_id = $1 AND a.kind = 'created' AND a.details->>'duplicateOf' = $2 ORDER BY a.detected_at DESC`, [alert.event_id, String(alert.splose_appointment_id)]);
  for (const other of rows) {
    let is;
    try { is = await inSplose(other.splose_appointment_id); }
    catch (_) { throw Object.assign(new Error('Splose could not be read'), { code: 'splose_unreadable' }); }
    if (is && await takeRebooked(other, { eventId: alert.event_id, duplicateOf: String(alert.splose_appointment_id) }, actorUserId)) return other.splose_appointment_id;
  }
  return null;
}

async function applyExternalChange(alert, userId, actorUserId = userId) {
  const d = alert.details || {};
  if (alert.kind === 'cancelled' || alert.kind === 'deleted') {
    if (!alert.event_id) return { kind: alert.kind, changed: false };
    // Cancelled here as well: both agree, and the record of it (reason, charge) is kept.
    const { rows: [here] } = await db.pool.query(`SELECT LOWER(COALESCE(status, '')) = 'cancelled' AS cancelled FROM events WHERE id = $1`, [alert.event_id]);
    if (here && here.cancelled) return { kind: alert.kind, changed: false };
    const now = await followTheOther(alert, actorUserId);
    if (now) return { kind: alert.kind, changed: true, eventId: alert.event_id, rebooked: true, sploseAppointmentId: now };
    const r = await db.pool.query(
      `UPDATE events SET is_deleted = TRUE, deleted_at = NOW(), last_modified_by = 'splose', updated_at = NOW()
        WHERE id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE) AND splose_id = $2 RETURNING outlook_id`,
      [alert.event_id, String(alert.splose_appointment_id)]   // not a session that has since moved on to another appointment
    );
    // A queued change for a now-cancelled appointment has nothing left to do.
    await db.pool.query(`UPDATE splose_sync_queue SET status = 'discarded', updated_at = NOW() WHERE event_id = $1 AND status IN ('pending','failed')
      AND EXISTS (SELECT 1 FROM events e WHERE e.id = $1 AND e.is_deleted IS TRUE)`, [alert.event_id]);
    const outlookId = r.rows[0] && r.rows[0].outlook_id;
    let outlook = false;
    if (outlookId && flags.isOutlookWriteEnabled()) {
      const token = await outlookTokenFor(userId);
      if (token) { try { await outlookApi.deleteOutlookEvent(token, outlookId); outlook = true; } catch (_) { /* best effort */ } }
    }
    return { kind: alert.kind, changed: r.rows.length > 0, outlook };
  }
  if (alert.kind === 'moved') {
    if (!alert.event_id || !d.to) return { kind: 'moved', changed: false };
    const r = await db.pool.query(
      `UPDATE events SET start_time = $2, end_time = $3, last_modified_by = 'splose', updated_at = NOW()
        WHERE id = $1 AND splose_id = $4 RETURNING outlook_id`,
      [alert.event_id, d.to.start, d.to.end, String(alert.splose_appointment_id)]
    );
    const outlookId = r.rows[0] && r.rows[0].outlook_id;
    let outlook = false;
    if (outlookId && flags.isOutlookWriteEnabled()) {
      const token = await outlookTokenFor(userId);
      if (token) { try { await outlookApi.updateOutlookEvent(token, outlookId, { startTime: d.to.start, endTime: d.to.end }); outlook = true; } catch (_) { /* best effort */ } }
    }
    return { kind: 'moved', changed: r.rows.length > 0, outlook };
  }
  if (alert.kind === 'unlinked') {
    // Queue the portal booking for Splose. The service is chosen at review if
    // the booking type did not carry one.
    if (!alert.event_id) return { kind: 'unlinked', changed: false };
    const ev = await db.pool.query(`SELECT id, user_id, title, start_time, end_time, client_id, splose_id FROM events WHERE id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE)`, [alert.event_id]);
    const e = ev.rows[0];
    if (!e || e.splose_id || !e.client_id) return { kind: 'unlinked', changed: false };
    const qrow = await draftSync.enqueueChange(db, {
      userId: e.user_id, createdBy: userId, eventId: e.id, action: 'create',
      payload: { start: new Date(e.start_time).toISOString(), end: new Date(e.end_time).toISOString(), patientId: Number(e.client_id) || e.client_id, serviceId: null, summary: e.title },
    });
    try { require('./splose-sync-routes').notifyQueued(e.user_id); } catch (_) { /* optional */ }
    return { kind: 'unlinked', changed: !!qrow, queued: qrow ? qrow.id : null };
  }
  if (alert.kind === 'created') {
    if (!d.start || !d.end) return { kind: 'created', changed: false };
    // Any local row for this Splose id — live OR cancelled — means the portal
    // already knows the appointment; never insert a second copy.
    const exists = await db.pool.query(`SELECT id, is_deleted FROM events WHERE splose_id = $1 ORDER BY is_deleted NULLS FIRST, updated_at DESC LIMIT 1`, [alert.splose_appointment_id]);
    if (exists.rows.length) return { kind: 'created', changed: false, eventId: exists.rows[0].id, alreadyCancelled: exists.rows[0].is_deleted === true };
    // Sent from here, answer lost: it is that booking's appointment, not another session.
    const own = await draftSync.ownAppointment(db.pool, userId, { ...d, id: alert.splose_appointment_id });
    if (own && own.link) {
      const l = await db.pool.query(`UPDATE events SET splose_id = $2, last_synced_to_splose = NOW(), updated_at = NOW() WHERE id = $1 AND splose_id IS NULL RETURNING id`, [own.eventId, alert.splose_appointment_id]);
      return { kind: 'created', changed: l.rows.length > 0, eventId: own.eventId, linked: true };
    }
    if ((await require('./splose-activity-sync').copyAppointmentIds(db.pool, [String(alert.splose_appointment_id)])).size) return { kind: 'created', changed: false };
    const r = await db.pool.query(
      `INSERT INTO events (user_id, title, start_time, end_time, event_type, splose_id, client_id, source, sync_status, last_modified_by, last_synced_to_splose, custom_metadata)
       VALUES ($1, $2, $3, $4, 'therapy', $5, $6, 'splose', 'synced', 'splose', NOW(), $7::jsonb) RETURNING id`,
      [userId, 'Client Appointment (booked in Splose)', d.start, d.end, alert.splose_appointment_id, d.patientId ? String(d.patientId) : null,
        JSON.stringify(d.serviceId != null ? { splose_service_id: String(d.serviceId) } : {})]
    );
    const eventId = r.rows[0].id;
    let outlook = false;
    // Sync settings (081): Splose → Outlook off, manual-only or before its
    // sync-from date leaves the copy to "Sync now".
    const sp81 = require('./sync-preferences');
    const prefs = await sp81.effectiveOrNull(db, userId);
    if (flags.isOutlookWriteEnabled() && sp81.allows(prefs, 'splose_to_outlook', { start: d.start })) {
      const token = await outlookTokenFor(userId);
      if (token) {
        try {
          const created = await outlookApi.createOutlookEvent(token, {
            title: 'Client Appointment (booked in Splose)', startTime: d.start, endTime: d.end,
            location: '', categories: ['Client Appointments'], appEventId: eventId, sploseId: alert.splose_appointment_id,
          });
          if (created && created.outlookId) { await db.updateEventOutlookId(eventId, created.outlookId); outlook = true; }
        } catch (_) { /* best effort */ }
      }
    }
    return { kind: 'created', changed: true, eventId, outlook };
  }
  return { kind: alert.kind, changed: false };
}

// Reference data for the review panel (read, cached in splose-api).
router.get('/api/splose/cancellation-reasons', requireAuth, denyReadOnly, safe(async (req, res) => {
  const reasons = await sploseApi.getCancellationReasons();
  res.json({ data: reasons.map(r => ({ id: r.id, reason: r.reason, code: r.code || null })) });
}));

module.exports = router;
module.exports._applyExternalChange = applyExternalChange;
module.exports.notifyQueued = notifyQueued;
module.exports._resetPublisher = () => { if (_autoSync) _autoSync.stop(); _autoSync = null; _publisher = null; };

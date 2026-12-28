'use strict';

/**
 * CANCEL A SESSION — not the same as deleting it (29 Nov 2026).
 *
 *   Delete  = the booking was a mistake: it goes from the calendar, Outlook
 *             and (queued) Splose, and is never billed.
 *   Cancel  = the session was genuinely called off. It STAYS on the calendar,
 *             greyed and out of the way (new bookings sit beside it), keeps
 *             its history, and is recorded everywhere as a cancellation:
 *               • events.status = 'cancelled' + custom_metadata.cancellation
 *               • Splose: a cancel is queued with the chosen reason (the reason
 *                 drives Splose's own short-notice charging)
 *               • Outlook: kept at its time, renamed "Cancelled: …", shown free
 *               • Invoicing: charged only when the cancellation says so — the
 *                 Cancellation Policy: under 48 hours' notice CAN be charged,
 *                 session time at the normal rate. The therapist confirms it.
 *   Reinstate = undo a cancellation: status back, Outlook title back, and the
 *             Splose cancel dropped from the queue (or, if it was already
 *             sent, a new Splose appointment queued in its place).
 *
 * This file holds the pure rules (tested without a database) and the two
 * cores the routes call. Routes: event-cancel-routes.js.
 */

const SHORT_NOTICE_HOURS = 48;
const OUTLOOK_PREFIX = 'Cancelled: ';

/** Whole hours of notice between when it was cancelled and when it was due. */
function noticeHours(startTime, cancelledAt) {
  const s = new Date(startTime).getTime();
  const c = new Date(cancelledAt).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(c)) return null;
  return Math.floor((s - c) / 3600000);
}

/** Under 48 hours' notice (or after it started) is short notice. */
function isShortNotice(hours) {
  return hours != null && hours < SHORT_NOTICE_HOURS;
}

/** "Cancelled: Jane Smith" — never doubled. */
function outlookCancelledTitle(title) {
  const t = String(title || '').trim();
  return t.startsWith(OUTLOOK_PREFIX) ? t : OUTLOOK_PREFIX + t;
}

/**
 * The record stored at custom_metadata.cancellation. `charge` is the
 * therapist's answer; when they gave none it follows the notice (short notice
 * → charge). It is only ever true for a client session.
 */
function buildCancellation({ startTime, cancelledAt, by, reasonId, reasonLabel, charge, travelStarted, note, clientId }) {
  const hours = noticeHours(startTime, cancelledAt);
  const short = isShortNotice(hours);
  const wantCharge = typeof charge === 'boolean' ? charge : short;
  return {
    at: new Date(cancelledAt).toISOString(),
    by: by || null,
    reasonId: reasonId != null && reasonId !== '' && Number.isFinite(Number(reasonId)) ? Number(reasonId) : null,
    reasonLabel: reasonLabel ? String(reasonLabel).slice(0, 120) : null,
    noticeHours: hours,
    shortNotice: short,
    charge: !!(wantCharge && clientId),
    travelStarted: !!travelStarted,
    note: note ? String(note).slice(0, 500) : '',
  };
}

/** May this event be cancelled at all? Returns a refusal code or null. */
function cancelRefusal(ev) {
  if (!ev) return 'not_found';
  if (ev.is_deleted) return 'not_found';
  if (String(ev.status || '').toLowerCase() === 'cancelled') return 'already_cancelled';
  if (ev.event_type === 'travel') return 'travel';
  return null;
}

// ── Cores (DB + side effects) ───────────────────────────────────────────────

function deps() {
  return {
    db: require('./database'),
    draftSync: require('./splose-draft-sync'),
    flags: require('./feature-flags'),
    prefs: require('./sync-preferences'),
    outlook: require('./outlook-oauth'),
    token: (user) => require('./routes').getValidAccessToken(user),
    notifyQueued: (uid) => require('./splose-sync-routes').notifyQueued(uid),
  };
}

/** Best-effort Outlook mirror of the event owner's copy. Returns a status word. */
async function mirrorOutlook(d, ev, fields, prefs) {
  if (!ev.outlook_id) return 'not_linked';
  if (!d.prefs.allowsLinked(prefs, 'portal_to_outlook')) return 'held';
  let token = null;
  try { token = await d.token(await d.db.getUser(ev.user_id)); } catch (_) { return 'not_connected'; }
  if (!token) return 'not_connected';
  try {
    await d.outlook.updateOutlookEvent(token, ev.outlook_id, fields);
    return 'saved';
  } catch (err) {
    return err && err.code === 'FEATURE_DISABLED' ? 'disabled' : 'failed';
  }
}

async function cancelEvent({ ev, actorId, body = {}, now = new Date(), ip = null }, d = deps()) {
  const refusal = cancelRefusal(ev);
  if (refusal) return { status: refusal === 'not_found' ? 404 : 409, body: { error: refusalText(refusal), code: refusal } };

  const prefs = await d.prefs.effectiveOrNull(d.db, ev.user_id);
  const record = buildCancellation({
    startTime: ev.start_time, cancelledAt: now, by: actorId,
    reasonId: body.reasonId, reasonLabel: body.reasonLabel,
    charge: typeof body.charge === 'boolean' ? body.charge : undefined,
    travelStarted: body.travelStarted, note: body.note, clientId: ev.client_id,
  });

  record.sploseQueued = false;
  record.sploseId = ev.splose_id || null;

  // Local first: this is the authoritative change. The status guard makes it
  // a claim (OWNERCAL-D1-1): of two concurrent cancels (owner + admin, or a
  // double click) exactly one updates the row; the other gets 409 and queues,
  // mirrors and audits nothing, so the first cancellation record stands.
  const claim = await d.db.pool.query(
    `UPDATE events
        SET status = 'cancelled',
            custom_metadata = jsonb_set(COALESCE(custom_metadata, '{}'::jsonb), '{cancellation}', $2::jsonb, true),
            last_modified_by = 'app', updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
        AND LOWER(COALESCE(status, '')) <> 'cancelled'
        AND is_deleted IS NOT TRUE
      RETURNING id, outlook_id`,
    [ev.id, JSON.stringify(record)]);
  if (!claim || !claim.rows || !claim.rows.length) {
    return { status: 409, body: { error: refusalText('already_cancelled'), code: 'already_cancelled' } };
  }

  // Its background Outlook copy may have landed since the event was read. One
  // that lands after this claim is renamed by routes.js / the push sweep.
  ev = { ...ev, outlook_id: ev.outlook_id || claim.rows[0].outlook_id || null };

  // Splose: queue a cancel exactly as Delete does (058 / 081).
  let sploseQueued = false;
  if (d.flags.isSploseDraftSyncEnabled() && d.prefs.allowsLinked(prefs, 'portal_to_splose', { manual: true })) {
    try {
      if (await d.draftSync.mayNeedCancel(d.db, ev.id, ev.splose_id)) {
        const qrow = await d.draftSync.enqueueChange(d.db, {
          userId: ev.user_id, createdBy: actorId, eventId: ev.id, action: 'cancel',
          payload: { reasonId: record.reasonId, summary: ev.title,
                     cancelNote: record.note || 'Cancelled from the Opal portal',
                     start: new Date(ev.start_time).toISOString(), end: new Date(ev.end_time).toISOString() },
        });
        // A create that never reached Splose is discarded, not queued: nothing to cancel there.
        // One that may have reached it (still being sent, or its answer lost) is queued.
        sploseQueued = !!qrow;
        if (qrow) d.notifyQueued(ev.user_id);
      }
    } catch (qErr) { console.warn('⚠️  Splose queue (session cancel) failed (non-fatal):', qErr.message); }
  }
  if (sploseQueued) {
    record.sploseQueued = true;
    await d.db.pool.query(
      `UPDATE events
          SET custom_metadata = jsonb_set(custom_metadata, '{cancellation,sploseQueued}', 'true'::jsonb, true)
        WHERE id = $1 AND custom_metadata ? 'cancellation'`,
      [ev.id]);
  }

  const outlookStatus = await mirrorOutlook(d, ev, { title: outlookCancelledTitle(ev.title), showAs: 'free' }, prefs);

  await d.db.logAuditEvent({
    actorUserId: actorId, action: 'calendar.event_cancelled', targetType: 'event', targetId: ev.id, ipAddress: ip,
    metadata: { forUser: ev.user_id, shortNotice: record.shortNotice, charge: record.charge, sploseQueued, outlookStatus },
  }).catch(() => {});

  return { status: 200, body: { ok: true, cancellation: record, sploseQueued, outlookStatus } };
}

async function reinstateEvent({ ev, actorId, ip = null }, d = deps()) {
  if (!ev || ev.is_deleted) return { status: 404, body: { error: 'Event not found', code: 'not_found' } };
  if (String(ev.status || '').toLowerCase() !== 'cancelled') {
    return { status: 409, body: { error: 'This session is not cancelled', code: 'not_cancelled' } };
  }
  const meta = ev.custom_metadata || {};
  const was = meta.cancellation || {};
  const prefs = await d.prefs.effectiveOrNull(d.db, ev.user_id);

  // Splose: drop a cancel that has not gone yet; if it has, book it again.
  let splose = 'unchanged';
  const { rows: live } = await d.db.pool.query(
    `SELECT id, action, status FROM splose_sync_queue WHERE event_id = $1 AND status IN ('pending','failed','publishing') LIMIT 1`, [ev.id]);
  if (live[0] && live[0].status === 'publishing') {
    return { status: 409, body: { error: 'The cancellation is being sent to Splose right now. Try again in a moment.', code: 'publishing' } };
  }
  if (live[0] && live[0].action === 'cancel') {
    // A booking whose own create was never confirmed goes back to being that
    // create: sending it looks in Splose first.
    const back = ev.splose_id ? { rowCount: 0 } : await d.db.pool.query(
      `UPDATE splose_sync_queue SET action = 'create', status = 'pending', error = NULL, payload = payload || jsonb_build_object('_reinstated', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), updated_at = NOW()
        WHERE id = $1 AND status IN ('pending','failed') AND jsonb_array_length(COALESCE(payload->'_sends', '[]'::jsonb)) > 0`, [live[0].id]);
    if (back.rowCount) d.notifyQueued(ev.user_id);
    else await d.db.pool.query(`DELETE FROM splose_sync_queue WHERE id = $1 AND status IN ('pending','failed')`, [live[0].id]);
    splose = 'cancel_dropped';
  } else if (was.sploseQueued && !live[0]) {
    const { rows: sent } = await d.db.pool.query(
      `SELECT action, status, payload FROM splose_sync_queue WHERE event_id = $1 AND COALESCE(payload->>'target', '') <> 'activity'
        ORDER BY created_at DESC, updated_at DESC`, [ev.id]);
    // The person dropped the cancellation: a known appointment still stands, so there is nothing to book again.
    const cancel = sent.find(r => r.action === 'cancel');
    const dropped = ev.splose_id && cancel && cancel.status === 'discarded';
    // Otherwise it is cancelled there for good, or (its number never learned) none was left: queue a new one.
    if (!dropped && d.flags.isSploseDraftSyncEnabled()) {
      const last = sent.find(r => r.action === 'create') || sent.find(r => r.payload && r.payload.serviceId) || {};
      const { reasonId, cancelNote, ...prev } = last.payload || {};
      await d.db.pool.query(`UPDATE events SET splose_id = NULL WHERE id = $1`, [ev.id]);
      // Questions about the old appointment no longer say anything about this session.
      if (ev.splose_id) {
        await d.db.pool.query(
          `UPDATE splose_change_alerts SET acknowledged_at = NOW(), acknowledged_by = $3, verdict = 'valid', note = 'The session was brought back and is booked again'
            WHERE acknowledged_at IS NULL AND event_id = $1 AND splose_appointment_id = $2 AND kind IN ('cancelled', 'deleted', 'moved')`,
          [ev.id, String(ev.splose_id), actorId]);
      }
      const qrow = await d.draftSync.enqueueChange(d.db, {
        userId: ev.user_id, createdBy: actorId, eventId: ev.id, action: 'create', reinstated: true,
        payload: { ...prev, start: new Date(ev.start_time).toISOString(), end: new Date(ev.end_time).toISOString(),
          patientId: prev.patientId || (Number(ev.client_id) || ev.client_id), summary: prev.summary || ev.title },
      });
      if (qrow) d.notifyQueued(ev.user_id);
      splose = qrow ? 'rebook_queued' : 'unchanged';
    }
  }

  const back = await d.db.pool.query(
    `UPDATE events
        SET status = 'confirmed',
            custom_metadata = COALESCE(custom_metadata, '{}'::jsonb) - 'cancellation',
            last_modified_by = 'app', updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 RETURNING outlook_id`, [ev.id]);
  if (!ev.outlook_id && back && back.rows && back.rows[0]) ev = { ...ev, outlook_id: back.rows[0].outlook_id };

  const outlookStatus = await mirrorOutlook(d, ev, { title: ev.title, showAs: 'busy' }, prefs);

  await d.db.logAuditEvent({
    actorUserId: actorId, action: 'calendar.event_reinstated', targetType: 'event', targetId: ev.id, ipAddress: ip,
    metadata: { forUser: ev.user_id, splose, outlookStatus },
  }).catch(() => {});

  return { status: 200, body: { ok: true, splose, outlookStatus } };
}

function refusalText(code) {
  return ({
    not_found: 'Event not found',
    already_cancelled: 'This session is already cancelled',
    travel: 'Travel is not cancelled on its own. Cancel the session it belongs to, or delete the travel.',
  })[code] || 'This session cannot be cancelled';
}

module.exports = {
  SHORT_NOTICE_HOURS, OUTLOOK_PREFIX,
  noticeHours, isShortNotice, outlookCancelledTitle, buildCancellation, cancelRefusal,
  cancelEvent, reinstateEvent,
};

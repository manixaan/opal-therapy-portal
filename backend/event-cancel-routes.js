'use strict';

/**
 * CANCEL / REINSTATE A SESSION (29 Nov 2026) — see event-cancel.js.
 *
 *   POST /api/events/:dbId/cancel     { reasonId?, reasonLabel?, charge?, travelStarted?, note? }
 *   POST /api/events/:dbId/reinstate
 *   GET  /api/events/:dbId/no-show     → { noShow }
 *   POST /api/events/:dbId/no-show     { noShow: true|false, note? }  "Did not attend" (31 Dec 2026)
 *
 * Guard: signed in; the event's own calendar, or an owner/admin of the same
 * organisation (the series-routes rule). Read-only and pre-employee accounts
 * cannot change the diary.
 */

const express = require('express');
const router = express.Router();
const db = require('./database');
const { requireAuth } = require('./permissions');
const C = require('./event-cancel');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
  console.error('Session cancel error:', err.message);
  res.status(500).json({ error: 'Could not update the session' });
});

async function loadEvent(req, dbId) {
  if (!UUID_RE.test(String(dbId))) return null;
  const { rows: [ev] } = await db.pool.query(
    `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.status, e.event_type, e.is_deleted,
            e.outlook_id, e.splose_id, e.client_id, e.custom_metadata, u.organisation_id AS owner_org
       FROM events e JOIN users u ON u.id = e.user_id
      WHERE e.id = $1 AND COALESCE(e.is_deleted, FALSE) = FALSE`, [dbId]);
  if (!ev) return null;
  const own = String(ev.user_id) === String(req.session.userId);
  const manager = ['owner', 'admin'].includes(req.user && req.user.role)
    && req.user.organisation_id && String(req.user.organisation_id) === String(ev.owner_org);
  return own || manager ? ev : null;
}

function denyReadOnly(req, res) {
  if (req.user && ['read_only', 'pre_employee'].includes(req.user.role)) {
    res.status(403).json({ error: 'Your account cannot change the calendar' });
    return true;
  }
  return false;
}

router.post('/api/events/:dbId/cancel', requireAuth, safe(async (req, res) => {
  if (denyReadOnly(req, res)) return;
  const ev = await loadEvent(req, req.params.dbId);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  const b = req.body || {};
  const r = await C.cancelEvent({
    ev, actorId: req.session.userId, ip: req.ip,
    body: {
      reasonId: b.reasonId, reasonLabel: typeof b.reasonLabel === 'string' ? b.reasonLabel : null,
      charge: typeof b.charge === 'boolean' ? b.charge : undefined,
      travelStarted: b.travelStarted === true, note: typeof b.note === 'string' ? b.note : '',
    },
  });
  res.status(r.status).json(r.body);
}));

router.post('/api/events/:dbId/reinstate', requireAuth, safe(async (req, res) => {
  if (denyReadOnly(req, res)) return;
  const ev = await loadEvent(req, req.params.dbId);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  const r = await C.reinstateEvent({ ev, actorId: req.session.userId, ip: req.ip });
  res.status(r.status).json(r.body);
}));

/** "Did not attend": the session is billed as a no-show; another practitioner's waits for an owner (billing/owner-approval.js). */
router.get('/api/events/:dbId/no-show', requireAuth, safe(async (req, res) => {
  const ev = await loadEvent(req, req.params.dbId);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  const { rows: [m] } = await db.pool.query(`SELECT attendance FROM calendar_event_billing WHERE event_id = $1`, [ev.id]);
  res.json({ noShow: !!m && m.attendance === 'DID_NOT_ATTEND' });
}));

router.post('/api/events/:dbId/no-show', requireAuth, safe(async (req, res) => {
  if (denyReadOnly(req, res)) return;
  const ev = await loadEvent(req, req.params.dbId);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  const b = req.body || {};
  if (typeof b.noShow !== 'boolean') return res.status(400).json({ error: 'Choose an answer' });
  if (!ev.owner_org) return res.status(409).json({ error: 'This calendar is not linked to an organisation' });
  if (b.noShow) {
    if (ev.event_type === 'travel' || !ev.client_id) return res.status(409).json({ error: 'Only a client session can be marked as did not attend', code: 'not_a_session' });
    if (String(ev.status || '').toLowerCase() === 'cancelled') return res.status(409).json({ error: 'This session is cancelled', code: 'already_cancelled' });
    if (new Date(ev.start_time).getTime() > Date.now()) return res.status(409).json({ error: 'This session has not started yet. Use Cancel session instead.', code: 'not_started' });
  }
  const out = await require('./billing/invoice-lifecycle').withTx(db.pool, async tx => {
    const { rows: [m] } = await tx.query(`SELECT attendance FROM calendar_event_billing WHERE event_id = $1 FOR UPDATE`, [ev.id]);
    const was = m ? m.attendance : null;
    if (b.noShow === (was === 'DID_NOT_ATTEND')) return { changed: false };
    // An owner's "Not billable" stands: a practitioner cannot charge it again.
    if (b.noShow && was === 'NOT_BILLABLE' && req.user.role !== 'owner') return { refused: true };
    await require('./billing/owner-approval').setAttendance(tx, { orgId: ev.owner_org, userId: req.session.userId, eventId: ev.id,
      attendance: b.noShow ? 'DID_NOT_ATTEND' : null, reason: typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 500) : 'Set from the calendar' });
    return { changed: true };
  });
  if (out.refused) return res.status(409).json({ error: 'An owner has marked this session as not billable', code: 'not_billable' });
  res.json({ ok: true, noShow: b.noShow, changed: out.changed });
}));

module.exports = router;

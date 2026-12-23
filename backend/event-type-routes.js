'use strict';

/**
 * THE EVENT PANEL'S TYPE AND EARLY INTERVENTION, IN PLACE (owner, 7 Dec 2026).
 *
 *   GET  /api/early-intervention/clients/:clientId?date=YYYY-MM-DD
 *        Smart Booking's indication for a picked client: EI | STANDARD |
 *        UNKNOWN by age on that date. Never the date of birth itself.
 *   GET  /api/events/:dbId/early-intervention
 *        Each client on the event: what the age rule says, the override (if
 *        any) and what bills.
 *   PUT  /api/events/:dbId/early-intervention   { clientId, override: true|false|null }
 *        Tick / untick early intervention for one client on this event (null
 *        = back to the age rule). Stored on the event
 *        (custom_metadata.eiOverrides), audited; it wins over the age rule.
 *   POST /api/events/:dbId/swap-type            { kind }
 *        The event becomes another session type: the SAME event (same id,
 *        time, client, address, travel choices, notes), its booking type and
 *        event type changed. Replaces the old "Swap type" that rebooked the
 *        slot through Smart Booking and deleted the old event.
 *
 * Local only: nothing here writes to Splose or Outlook or queues a Splose
 * change (owner: never automate appointment writes). The invoicing trigger on
 * events (migration 107) re-prices the event within seconds, as for any
 * calendar edit.
 *
 * Guard: signed in; the event's own calendar, or an owner/admin of the same
 * organisation (event-cancel-routes.js rule). Read-only and pre-employee
 * accounts cannot change the diary. A client lookup is limited to the
 * caller's Splose caseload (splose-caseload.js), as booking is.
 * Fail-closed: an unknown type, a client rule the new type breaks, or a
 * client not on the event is refused before anything is written.
 */

const express = require('express');
const router = express.Router();
const db = require('./database');
const { requireAuth } = require('./permissions');
const bookingRules = require('./booking-rules');
const { applyBooking } = require('./booking-apply');
const { eventTypeFor } = require('./block-review');
const EI = require('./billing/early-intervention');
const { recordAudit } = require('./billing/billing-audit');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/* The types an event can be swapped to: Smart Booking's plain leaves. Never a
   travel block or flight (they are made from their own details), a custom
   name, an `-ei` copy (early intervention is decided by age now) or the
   retired MDU. */
const SWAP_KINDS = Object.freeze(['assessment', 'initial', 'mdt', 'telehealth', 'therapy',
  'fca', 'at-report', 'progress-report', 'support-letter',
  'case-noting', 'case-management', 'resource-prep', 'emails', 'phone-calls',
  'pd', 'supervision', 'lunch']);
const BILLABLE_GROUPS = ['direct', 'report', 'nf2f'];

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
  console.error('Event type error:', err.message);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not update the event' });
});

function denyReadOnly(req, res) {
  if (req.user && ['read_only', 'pre_employee'].includes(req.user.role)) {
    res.status(403).json({ error: 'Your account cannot change the calendar' });
    return true;
  }
  return false;
}

async function loadEvent(req, dbId, q = db.pool) {
  if (!UUID_RE.test(String(dbId))) return null;
  const { rows: [ev] } = await q.query(
    `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.status, e.event_type, e.client_id, e.client_name,
            e.custom_metadata, e.is_teams_meeting, e.teams_join_link, u.organisation_id AS owner_org,
            to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(bs.timezone, 'Australia/Perth'))::date, 'YYYY-MM-DD') AS local_date
       FROM events e JOIN users u ON u.id = e.user_id
       LEFT JOIN billing_settings bs ON bs.organisation_id = u.organisation_id
      WHERE e.id = $1 AND COALESCE(e.is_deleted, FALSE) = FALSE`, [dbId]);
  if (!ev) return null;
  const own = String(ev.user_id) === String(req.session.userId);
  const manager = ['owner', 'admin'].includes(req.user && req.user.role)
    && req.user.organisation_id && String(req.user.organisation_id) === String(ev.owner_org);
  return own || manager ? ev : null;
}

const meta = ev => (ev && ev.custom_metadata && typeof ev.custom_metadata === 'object' ? ev.custom_metadata : {});

/** PURE — the clients on an event: its booking's list, else its client link. */
function eventClients(ev) {
  const b = meta(ev).booking || {};
  const out = [];
  const add = (id, name) => {
    if (id == null || id === '') return;
    const k = String(id);
    if (!out.some(c => c.clientId === k)) out.push({ clientId: k, clientName: name || null });
  };
  if (Array.isArray(b.clients)) for (const c of b.clients) if (c) add(c.clientId, c.clientName);
  add(b.clientId, b.clientName);
  // The client link stays on an event swapped to a client-less type (lunch, PD,
  // supervision), so a swap back — or the panel's Undo — finds its client (G3-2).
  if (!b.group || b.group === 'direct' || b.group === 'other') add(ev.client_id, ev.client_name);
  return out;
}

/** PURE — is this event billable work for its clients (so early intervention applies)? */
function isBillableForClients(ev) {
  const b = meta(ev).booking;
  if (b && b.group) return BILLABLE_GROUPS.includes(b.group);
  return !!ev.client_id;   // an appointment made outside the portal, with a client
}

/**
 * PURE — the booking the event becomes for `kind`, or { error, status }.
 * The clients come with it where the new type takes them; a type that takes
 * one client is refused for an event with several (nothing is dropped
 * silently). Anything else on the booking (route, flight) is not carried.
 */
function planSwap(ev, kind) {
  if (!SWAP_KINDS.includes(kind)) return { status: 400, error: 'Choose a session type' };
  const old = meta(ev).booking || null;
  if (old && (old.group === 'travel' || ['travel-block', 'flight', 'flight-checkin'].includes(old.kind))) {
    return { status: 409, error: 'A travel block or flight cannot be swapped to another type' };
  }
  const oldKind = old && typeof old.kind === 'string' ? old.kind.replace(/-ei$/, '') : null;
  if (oldKind === kind) return { status: 409, error: 'The event is already that type' };
  const clients = eventClients(ev);
  const group = bookingRules.bookingGroup(kind);
  const multi = group === 'nf2f' || kind === 'mdt';
  if (group === 'direct' || group === 'report') {
    if (!clients.length) return { status: 409, error: 'This type needs a client, and the event has none. Book it from Smart Booking instead.' };
    if (clients.length > 1 && !multi) {
      return { status: 409, error: `This event has ${clients.length} clients; that type is for one. Remove the others first.` };
    }
  }
  const body = { booking: { kind, clientId: clients[0] ? clients[0].clientId : null, clientName: clients[0] ? clients[0].clientName : null } };
  if (multi && clients.length) body.booking.clients = clients;
  const r = bookingRules.validateBooking(body);
  if (!r.ok) return { status: 400, error: r.error };
  return { booking: r.booking, before: old, eventType: eventTypeFor(kind) };
}

/** What the age rule says for one client on a date, from the billing profile (never the date itself). */
async function ruleFor(q, orgId, clientId, date) {
  const { rows: [p] } = await q.query(
    `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM billing_profiles WHERE organisation_id = $1 AND client_id = $2`,
    [orgId, String(clientId)]);
  const d = EI.decide({ dob: p ? p.dob : null, serviceDate: date });
  return d.ei === null ? 'UNKNOWN' : d.ei ? 'EI' : 'STANDARD';
}

// Smart Booking: the indication shown when a client is picked.
router.get('/api/early-intervention/clients/:clientId', requireAuth, safe(async (req, res) => {
  if (denyReadOnly(req, res)) return;
  const clientId = String(req.params.clientId || '');
  if (!CLIENT_RE.test(clientId)) return res.status(400).json({ error: 'Invalid client' });
  const date = YMD_RE.test(String(req.query.date || '')) ? String(req.query.date) : new Date().toISOString().slice(0, 10);
  const refused = await require('./splose-caseload').refuseOutsideCaseload(req, [clientId]);
  if (refused) return res.status(refused.status).json({ error: refused.error, code: refused.code });
  if (!req.user || !req.user.organisation_id) return res.status(403).json({ error: 'No organisation' });
  res.json({ clientId, date, status: await ruleFor(db.pool, req.user.organisation_id, clientId, date) });
}));

// The event panel: each client's early intervention, as it bills.
router.get('/api/events/:dbId/early-intervention', requireAuth, safe(async (req, res) => {
  const ev = await loadEvent(req, req.params.dbId);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  const overrides = meta(ev).eiOverrides || {};
  const clients = [];
  for (const c of isBillableForClients(ev) ? eventClients(ev) : []) {
    const rule = await ruleFor(db.pool, ev.owner_org, c.clientId, ev.local_date);
    const o = overrides[c.clientId];
    const override = o === true || o === false ? o : null;
    clients.push({ ...c, rule, override, effective: override !== null ? override : rule === 'UNKNOWN' ? null : rule === 'EI' });
  }
  res.json({ eventId: ev.id, date: ev.local_date, billable: isBillableForClients(ev), clients });
}));

// Tick / untick early intervention for one client on this event (null = the age rule again).
router.put('/api/events/:dbId/early-intervention', requireAuth, safe(async (req, res) => {
  if (denyReadOnly(req, res)) return;
  const body = req.body || {};
  const clientId = body.clientId != null ? String(body.clientId) : '';
  if (!CLIENT_RE.test(clientId)) return res.status(400).json({ error: 'Choose the client' });
  if (!(body.override === true || body.override === false || body.override === null)) {
    return res.status(400).json({ error: 'override must be true, false or null' });
  }
  const out = await withTx(async tx => {
    const ev = await loadEvent(req, req.params.dbId, tx);
    if (!ev) return { status: 404, body: { error: 'Event not found' } };
    if (!isBillableForClients(ev)) return { status: 409, body: { error: 'This event is not billable work for a client' } };
    if (!eventClients(ev).some(c => c.clientId === clientId)) return { status: 409, body: { error: 'That client is not on this event' } };
    await tx.query(`SELECT id FROM events WHERE id = $1 FOR UPDATE`, [ev.id]);
    const before = (meta(ev).eiOverrides || {})[clientId];
    const next = { ...(meta(ev).eiOverrides || {}) };
    if (body.override === null) delete next[clientId]; else next[clientId] = body.override;
    await tx.query(
      `UPDATE events SET custom_metadata = CASE WHEN $2::jsonb = '{}'::jsonb THEN COALESCE(custom_metadata, '{}'::jsonb) - 'eiOverrides'
                                              ELSE COALESCE(custom_metadata, '{}'::jsonb) || jsonb_build_object('eiOverrides', $2::jsonb) END,
              updated_at = NOW()
        WHERE id = $1`, [ev.id, JSON.stringify(next)]);
    await recordAudit(tx, { orgId: ev.owner_org, actorUserId: req.session.userId, action: 'event.early_intervention_override',
      entityType: 'event', entityId: ev.id,
      before: { clientId, override: before === true || before === false ? before : null },
      after: { clientId, override: body.override }, reason: 'Calendar event panel' });
    return { status: 200, body: { ok: true, eventId: ev.id, clientId, override: body.override } };
  });
  res.status(out.status).json(out.body);
}));

// Swap type in place: the same event becomes another session type.
router.post('/api/events/:dbId/swap-type', requireAuth, safe(async (req, res) => {
  if (denyReadOnly(req, res)) return;
  const kind = typeof (req.body || {}).kind === 'string' ? req.body.kind : '';
  const out = await withTx(async tx => {
    const ev = await loadEvent(req, req.params.dbId, tx);
    if (!ev) return { status: 404, body: { error: 'Event not found' } };
    if (String(ev.status || '').toLowerCase() === 'cancelled') return { status: 409, body: { error: 'A cancelled session cannot change type. Reinstate it first.' } };
    await tx.query(`SELECT id FROM events WHERE id = $1 FOR UPDATE`, [ev.id]);
    const plan = planSwap(ev, kind);
    if (plan.error) return { status: plan.status, body: { error: plan.error } };
    const b = plan.booking;
    const linkClient = b.group === 'direct' && b.clientId && !ev.client_id;
    await applyBooking(tx, ev.id, {
      booking: b, eventType: plan.eventType, telehealth: kind === 'telehealth',
      clientLink: linkClient ? { id: b.clientId, name: b.clientName || null } : null,
    });
    // Away from telehealth the event is face to face again (G3-1): the online flag a
    // telehealth booking set is cleared — unless the event is a real Teams meeting
    // (an Outlook invite with a join link), which stays online whatever its type.
    const clearedOnline = kind !== 'telehealth' && !!ev.is_teams_meeting && !ev.teams_join_link;
    if (clearedOnline) await tx.query(`UPDATE events SET is_teams_meeting = FALSE, updated_at = NOW() WHERE id = $1`, [ev.id]);
    await recordAudit(tx, { orgId: ev.owner_org, actorUserId: req.session.userId, action: 'event.type_swapped',
      entityType: 'event', entityId: ev.id,
      before: { kind: plan.before ? plan.before.kind || null : null, eventType: ev.event_type, online: !!ev.is_teams_meeting },
      after: { kind: b.kind, eventType: plan.eventType, online: kind === 'telehealth' || (!!ev.is_teams_meeting && !clearedOnline) },
      reason: 'Calendar event panel — Swap type' });
    return { status: 200, body: { ok: true, eventId: ev.id, booking: b, eventType: plan.eventType },
      prevKind: plan.before ? plan.before.kind || null : null };
  });
  if (out.status === 200) {
    // What Splose holds for the old type no longer matches (G4-3): its copy is
    // queued for cancelling; an old support activity becomes a "change it in
    // Splose by hand" item. Nothing is sent or created here.
    try {
      out.body.sploseByHand = await require('./splose-activity-sync').queueEventRetyped(db, req.params.dbId, req.session.userId, out.prevKind);
    } catch (e) {
      console.error('Swap type: Splose activity check failed:', e.message);
      out.body.sploseError = 'The type was changed, but its Splose copy could not be checked. Open Sync → Splose to review it.';
    }
  }
  res.status(out.status).json(out.body);
}));

async function withTx(fn) {
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query(r && r.status === 200 ? 'COMMIT' : 'ROLLBACK');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

module.exports = router;
module.exports._test = { planSwap, eventClients, isBillableForClients, SWAP_KINDS };

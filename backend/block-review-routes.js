'use strict';

/**
 * BLOCK REVIEW ROUTES (migration 086) — blocks booked outside the portal.
 *
 *   GET  /api/block-review?since=YYYY-MM-DD     classify new outside blocks, list the open ones
 *   POST /api/block-review/:eventId/confirm     { kind, clientId?, location?, travel?: { before, after } }
 *                                               travel is required for a block at a real place:
 *                                               each side { mode: 'home' } or { mode: 'address', address, placeId?, lat?, lng? }
 *                                               location '' clears the block's own place (desk / online)
 *   POST /api/block-review/:eventId/dismiss     leave the block as it came in
 *   POST /api/block-review/confirm-guessed      { eventIds: [] } accept applied guesses as they stand
 *                                               (a block at a place takes "as the day runs" travel)
 *   POST /api/block-review/confirm-day          { date: YYYY-MM-DD } the same, for one day's guessed blocks
 *   GET  /api/block-review/count                unresolved counts for the calendar badge (no sweep)
 *
 * Confirm also takes (1 Dec 2026): clientIds[] (nf2f, MDT/MDU — up to the
 * booking validator's limit), route { from, to } (travel block), flight
 * (flight / check-in), travel: 'default' ("as the day runs"), outcome
 * 'cancelled' | 'late_cancellation', pendingClientName (client not on the
 * caseload yet — held), applyToSeries. Confirm and dismiss refresh the
 * practitioner's drafts for that week.
 *
 * Guards: signed in, not read-only / pre-employee. The caller's own calendar
 * only, matched against the caller's own caseload (splose-caseload.js) — a
 * client the caller may not see can be neither guessed nor attached. Audited
 * with ids and counts; never titles, client names or addresses.
 */

const express = require('express');
const router = express.Router();
const db = require('./database');
const { requireAuth } = require('./permissions');
const caseload = require('./splose-caseload');
const { bookingGroup, CLIENT_RULE, MAX_NF2F_CLIENTS } = require('./booking-rules');
const { createBlockReview, travelFrom } = require('./block-review');

// After confirm / dismiss: the practitioner's drafts for that week catch up at
// once (billing/run-jobs.js). Not awaited by the response; swappable in tests.
let _refresh = (eventIds) => require('./billing/run-jobs').refreshDraftsForEvents(eventIds);
function refreshDrafts(eventIds) {
  try { Promise.resolve(_refresh(eventIds)).catch((e) => console.warn('[block-review] draft refresh failed:', e && e.message)); } catch (_) { /* best effort */ }
}
const CLIENTS_UNAVAILABLE = 'Your Splose client list cannot be read right now, so this block stays in To check until it can. Blocks that are not for a client can still be confirmed.';

const DEFAULT_LOOKBACK_DAYS = 30;
const MAX_LOOKBACK_DAYS = 366;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function denyReadOnly(req, res, next) {
  if (!req.user || req.user.role === 'read_only' || req.user.role === 'pre_employee') {
    return res.status(403).json({ error: 'Your account cannot review calendar blocks', code: 'block_review_denied' });
  }
  next();
}

const safe = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error(`[block-review] ${req.method} ${req.path} failed:`, err.message);
  res.status(500).json({ error: 'Block review is unavailable right now' });
});

let _svc = null;
function svc() {
  if (!_svc) {
    _svc = createBlockReview({ db, sploseApi: require('./splose-api'), log: (m) => console.log(`[block-review] ${m}`) });
  }
  return _svc;
}

function ymd(d) { return d.toISOString().slice(0, 10); }
function sinceFrom(q) {
  const today = new Date();
  const floor = new Date(today.getTime() - MAX_LOOKBACK_DAYS * 86400000);
  const s = typeof q.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.since) ? new Date(q.since + 'T00:00:00Z') : null;
  if (!s || isNaN(s.getTime())) return ymd(new Date(today.getTime() - DEFAULT_LOOKBACK_DAYS * 86400000));
  return ymd(s < floor ? floor : s);
}

/** The caller's caseload, or [] (with the reason) when it cannot be read. */
async function ownClients(req) {
  try {
    const { clients } = await caseload.listOwnClients(req);
    return { clients, clientsAvailable: true };
  } catch (err) {
    return { clients: [], clientsAvailable: false, clientsError: err instanceof caseload.CaseloadError ? err.code : 'splose_unavailable' };
  }
}

/**
 * Intake on sync (1 Dec 2026): classify a person's new outside blocks right
 * after an Outlook delta or full sync, without the review tab being open.
 * Same caseload rule as the tab (the person's own clients); never throws.
 */
async function sweepForUser(userId, { log = () => {} } = {}) {
  try {
    const user = await db.getUser(userId);
    if (!user || user.role === 'read_only' || user.role === 'pre_employee') return { classified: 0 };
    const fakeReq = { user, session: { userId: String(userId) } };
    const { clients, clientsAvailable } = await ownClients(fakeReq);
    const since = sinceFrom({});
    const out = await svc().sweep(String(userId), { since, clients });
    if (out.classified) {
      await db.logAuditEvent({ actorUserId: null, organisationId: user.organisation_id || null, action: 'block_review.sweep',
        targetType: 'event', targetId: null, metadata: { since, trigger: 'sync', clientsAvailable, ...out } }).catch(() => {});
    }
    return out;
  } catch (err) {
    log(`intake sweep failed (${err && err.code || 'error'})`);
    return { classified: 0, error: true };
  }
}

/** Awaited by every caller: the entry is written before the response goes, so the trail is complete when the client sees success (CI caught the race, 3 Nov 2026). */
function audit(req, action, metadata, targetId) {
  return db.logAuditEvent({
    actorUserId: req.session.userId, organisationId: req.user.organisation_id || null,
    action, targetType: 'event', targetId: targetId || null, metadata, ipAddress: req.ip,
  }).catch(() => {});
}

router.use('/api/block-review', requireAuth, denyReadOnly);

router.get('/api/block-review', safe(async (req, res) => {
  const userId = String(req.session.userId);
  const since = sinceFrom(req.query || {});
  const { clients, clientsAvailable, clientsError } = await ownClients(req);
  const swept = await svc().sweep(userId, { since, clients });
  if (swept.classified) await audit(req, 'block_review.sweep', { since, ...swept });
  const rows = await svc().list(userId, { since });
  // Suggested clients are named from the caller's own caseload only.
  const byId = new Map(clients.map(c => [String(c.id), c]));
  const blocks = rows.map(r => {
    const g = r.guess || {};
    const cands = ((g.fields && g.fields.client && g.fields.client.candidates) || [])
      .map(id => byId.get(String(id))).filter(Boolean).map(c => ({ id: String(c.id), fullName: c.fullName }));
    return {
      eventId: r.event_id, status: r.status, origin: r.origin, inSeries: !!r.outlook_series_master_id, online: !!r.is_teams_meeting,
      pendingClientName: (g.confirmed && g.confirmed.pendingClientName) || null,
      title: r.title, start: r.start_time, end: r.end_time, location: r.location || null,
      guess: {
        kind: g.kind || null, group: g.group || null,
        clientId: g.clientId || null, clientName: g.clientName || null,
        location: g.location || null, virtual: !!g.virtual,
        fields: g.fields || {}, missing: g.missing || [], unsure: g.unsure || [],
        needsTravel: !!g.needsTravel, clientCandidates: cands,
      },
    };
  });
  res.json({
    since, blocks, clientsAvailable, clientsError: clientsError || null,
    counts: { guessed: blocks.filter(b => b.status === 'guessed').length, needsInput: blocks.filter(b => b.status === 'needs_input').length,
      clientPending: blocks.filter(b => b.status === 'client_pending').length },
  });
}));

router.get('/api/block-review/count', safe(async (req, res) => {
  res.json(await svc().counts(String(req.session.userId), { since: sinceFrom(req.query || {}) }));
}));

router.post('/api/block-review/confirm-guessed', safe(async (req, res) => {
  const ids = Array.isArray(req.body && req.body.eventIds) ? req.body.eventIds.filter(id => UUID_RE.test(String(id))).slice(0, 300) : [];
  if (!ids.length) return res.status(400).json({ error: 'No blocks named' });
  const out = await svc().confirmAllGuessed(String(req.session.userId), ids);
  await audit(req, 'block_review.confirm_guessed', { requested: ids.length, confirmed: out.confirmed, defaultedTravel: out.defaultedTravel || 0 });
  refreshDrafts(out.eventIds);
  res.json({ confirmed: out.confirmed, defaultedTravel: out.defaultedTravel, needTravel: 0 });
}));

router.post('/api/block-review/confirm-day', safe(async (req, res) => {
  const date = req.body && typeof req.body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : null;
  if (!date) return res.status(400).json({ error: 'Choose a day' });
  const out = await svc().confirmDay(String(req.session.userId), date);
  await audit(req, 'block_review.confirm_day', { confirmed: out.confirmed, defaultedTravel: out.defaultedTravel || 0 });
  refreshDrafts(out.eventIds);
  res.json({ confirmed: out.confirmed, defaultedTravel: out.defaultedTravel });
}));

router.post('/api/block-review/:eventId/confirm', safe(async (req, res) => {
  const eventId = String(req.params.eventId);
  if (!UUID_RE.test(eventId)) return res.status(404).json({ error: 'No such block' });
  const b = req.body || {};
  const kind = typeof b.kind === 'string' ? b.kind : '';
  const group = bookingGroup(kind);
  if (!group) return res.status(400).json({ error: 'Choose what this block is', code: 'kind_required' });
  const rule = CLIENT_RULE[group];

  // Clients: one (clientId) or several (clientIds — nf2f, MDT/MDU), each from the caller's caseload.
  const multi = group === 'nf2f' || kind === 'mdt' || kind === 'mdu';
  let ids = [];
  if (rule !== 'none') {
    if (Array.isArray(b.clientIds) && multi) ids = b.clientIds.map(String);
    if (b.clientId != null && b.clientId !== '' && !ids.includes(String(b.clientId))) ids.unshift(String(b.clientId));
  }
  if (ids.length > MAX_NF2F_CLIENTS) return res.status(400).json({ error: `At most ${MAX_NF2F_CLIENTS} clients on one block` });
  if (ids.length > 1 && !multi) return res.status(400).json({ error: 'Only one client for this kind of block' });
  const pendingClientName = typeof b.pendingClientName === 'string' && b.pendingClientName.trim() && !ids.length && rule === 'required'
    ? b.pendingClientName.trim().slice(0, 120) : null;
  const clients = [];
  for (const id of ids) {
    if (!caseload.isSploseClientId(id)) return res.status(400).json({ error: 'Invalid client' });
    let c;
    try {
      c = await caseload.loadOwnClient(req, id);
    } catch (err) {
      if (err instanceof caseload.CaseloadError) return res.status(err.status).json({ error: err.message, code: err.code });
      // Splose unreadable: the block stays pending — no hard 503.
      return res.status(409).json({ error: CLIENTS_UNAVAILABLE, code: 'clients_unavailable' });
    }
    if (!c) return res.status(400).json({ error: 'That client is not on your caseload — choose "Client to be added" to hold it until they are', code: 'not_on_caseload' });
    clients.push({ id: String(c.id), fullName: c.fullName || null });
  }
  if (rule === 'required' && !clients.length && !pendingClientName) {
    return res.status(400).json({ error: group === 'direct' ? 'Choose the client for this service' : 'Choose the client this report is for', code: 'client_required' });
  }
  const outcome = b.outcome === 'cancelled' || b.outcome === 'late_cancellation' ? b.outcome : null;
  if (b.outcome != null && b.outcome !== '' && b.outcome !== 'happened' && !outcome) return res.status(400).json({ error: 'Unknown outcome' });
  if (outcome && (group !== 'direct' || pendingClientName)) return res.status(400).json({ error: 'Only a client session can be marked cancelled', code: 'outcome_invalid' });

  const location = typeof b.location === 'string' ? b.location.trim().slice(0, 300) || null : null;
  // An explicit empty place means "at my desk / online": the block's own place is cleared.
  const clearPlace = typeof b.location === 'string' && !b.location.trim();
  let travel = null;
  if (b.travel === 'default') travel = 'default';
  else if (b.travel != null) {
    const t = travelFrom(b.travel);
    if (t.error) return res.status(400).json({ error: `Say where you were ${t.error === 'before' ? 'before' : 'after'} this — Home or an address`, code: 'travel_invalid', side: t.error });
    travel = t.travel;
  }

  const out = await svc().confirm(String(req.session.userId), eventId, {
    kind, client: clients[0] || null, clients, route: b.route || null, flight: b.flight || null,
    location, travel, clearPlace, outcome, pendingClientName, applyToSeries: b.applyToSeries === true,
  });
  if (out.error === 'not_found') return res.status(404).json({ error: 'No such block' });
  if (out.error === 'travel_required') return res.status(400).json({ error: 'Say where you were before and after this — Home or an address — so travel can be worked out', code: 'travel_required' });
  if (out.error === 'already_resolved') return res.status(409).json({ error: 'This block has already been settled', code: 'already_resolved' });
  if (out.error === 'invalid') return res.status(400).json({ error: out.message || 'This booking is not complete', code: 'booking_invalid' });
  await audit(req, 'block_review.confirm', { kind, group, withClient: clients.length > 0, clients: clients.length, withLocation: !!location,
    pendingClient: !!pendingClientName, outcome, series: out.series || 0,
    travel: travel === 'default' ? 'default' : travel ? { before: travel.before.purpose, after: travel.after.purpose } : null }, eventId);
  refreshDrafts(out.eventIds);
  res.json({ ok: true, status: out.status, series: out.series || 0 });
}));

router.post('/api/block-review/:eventId/dismiss', safe(async (req, res) => {
  const eventId = String(req.params.eventId);
  if (!UUID_RE.test(eventId)) return res.status(404).json({ error: 'No such block' });
  const out = await svc().dismiss(String(req.session.userId), eventId);
  if (out.error === 'not_found') return res.status(404).json({ error: 'No such block' });
  if (out.error === 'already_resolved') return res.status(409).json({ error: 'This block has already been settled', code: 'already_resolved' });
  await audit(req, 'block_review.dismiss', {}, eventId);
  refreshDrafts(out.eventIds);
  res.json({ ok: true });
}));

module.exports = router;
module.exports._sinceFrom = sinceFrom;
module.exports._resetForTests = () => { _svc = null; };
module.exports._setRefreshForTests = (fn) => { _refresh = fn; };
module.exports.sweepForUser = sweepForUser;

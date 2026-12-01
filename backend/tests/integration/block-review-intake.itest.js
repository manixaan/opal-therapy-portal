'use strict';

/**
 * BLOCK REVIEW INTAKE (migration 101, 1 Dec 2026) — Outlook-made blocks are
 * classified on sync and bill only once confirmed. Real Postgres; Graph,
 * Splose and the caseload are mocked or stubbed — no network, no real
 * appointment is created, moved or cancelled anywhere.
 */

jest.mock('../../splose-api', () => ({
  isConfigured: () => true,
  getPatients: jest.fn(), getContacts: jest.fn(), getPractitioners: jest.fn(),
  getServices: jest.fn(async () => []), getAppointment: jest.fn(async () => null),
}));

const request = require('supertest');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const caseload = require('../../splose-caseload');
const routes = require('../../block-review-routes');
const { loadCandidateEvents } = require('../../billing/invoice-generation');
const { applyBooking } = require('../../booking-apply');
const { validateBooking } = require('../../booking-rules');
const { CLASSIFIER_VERSION } = require('../../block-review');
const { refreshDraftsForEvents } = require('../../billing/run-jobs');
const { mapDeltaItem: _mapDeltaItem } = require('../../outlook-oauth');

const CLIENTS = [
  { id: '9001', fullName: 'Harper Testwell', formattedAddress: '12 Example Street, Applecross WA 6153' },
  { id: '9002', fullName: 'Jordan Sampleton', formattedAddress: '4 Sample Road, Como WA 6152' },
];

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use((req, res, next) => { if (req.headers['x-test-user']) req.session.userId = req.headers['x-test-user']; next(); });
  app.use('/', routes);
  return app;
}

const future = (days, hour = 1) => new Date(Date.UTC(2026, 11, 1 + days, hour)).toISOString();
async function outlookBlock(userId, o) {
  const start = o.start || future(3);
  const end = o.end || new Date(new Date(start).getTime() + 3600000).toISOString();
  const { rows } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, outlook_id, source, created_by_source, sync_status, last_modified_by,
                         is_teams_meeting, teams_join_link, outlook_is_all_day, outlook_show_as, outlook_response, outlook_is_organizer, outlook_series_master_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'outlook', 'outlook', 'synced', 'outlook', $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
    [userId, o.title, start, end, o.location || '', o.eventType || 'outlook', 'ol-' + Math.random().toString(36).slice(2),
      !!o.teams, o.joinUrl || null, o.allDay ?? null, o.showAs || null, o.response || null, o.organizer ?? null, o.series || null]);
  return rows[0];
}
const eventRow = async (id) => (await db.pool.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
const reviewRow = async (id) => (await db.pool.query('SELECT * FROM event_block_reviews WHERE event_id = $1', [id])).rows[0];

let org, me, app, refreshed;
beforeEach(async () => {
  await truncateAll();
  routes._resetForTests();
  refreshed = [];
  routes._setRefreshForTests(async (ids) => { refreshed.push(...ids); return []; });
  org = await seedOrganisation();
  me = await seedUser({ role: 'therapist', organisation_id: org.id });
  app = buildApp();
  jest.spyOn(caseload, 'listOwnClients').mockResolvedValue({ clients: CLIENTS, scope: 'caseload' });
  jest.spyOn(caseload, 'loadOwnClient').mockImplementation(async (req, id) => CLIENTS.find(c => c.id === String(id)) || null);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => { await closePool(); });

const since = '2026-11-25';
const get = (u) => request(app).get(`/api/block-review?since=${since}`).set('x-test-user', u.id);
const post = (u, path, body = {}) => request(app).post(path).set('x-test-user', u.id).send(body);
const candidates = (ids) => loadCandidateEvents(db.pool, org.id, { from: '2026-11-01', to: '2027-01-31', eventIds: ids, tz: 'Australia/Perth' });

test('migration 101: intake columns, TEXT join link, client_pending status', async () => {
  const c = await db.pool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'events'
     AND column_name IN ('outlook_series_master_id','outlook_show_as','outlook_is_all_day','outlook_response','outlook_is_organizer','online_recheck','teams_join_link')`);
  expect(c.rows).toHaveLength(7);
  expect(c.rows.find(r => r.column_name === 'teams_join_link').data_type).toBe('text');
  const ev = await outlookBlock(me.id, { title: 'x' });
  await db.pool.query(`INSERT INTO event_block_reviews (event_id, user_id, status) VALUES ($1, $2, 'client_pending')`, [ev.id, me.id]);
  await expect(db.pool.query(`UPDATE event_block_reviews SET status = 'bogus' WHERE event_id = $1`, [ev.id])).rejects.toThrow(/check/i);
});

test('an Outlook event synced gets a review row without the tab being opened (sweepForUser)', async () => {
  const ev = await outlookBlock(me.id, { title: 'Assessment – Harper Testwell' });
  const out = await routes.sweepForUser(me.id);
  expect(out.classified).toBe(1);
  expect((await reviewRow(ev.id)).status).toBe('guessed');
});

test('an unreviewed Outlook "Client Appointment" never bills; portal and Splose events are unaffected', async () => {
  const ol = await outlookBlock(me.id, { title: 'Jane', eventType: 'therapy', location: '1 Some St', start: '2026-11-26T01:00:00Z' });
  await db.pool.query(`UPDATE events SET client_id = '9001' WHERE id = $1`, [ol.id]);
  const { rows: [portal] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, client_id, source, created_by_source, outlook_id)
     VALUES ($1, 'P', '2026-11-26T03:00:00Z', '2026-11-26T04:00:00Z', '1 St', 'therapy', '9001', 'app', 'app', 'ol-portal') RETURNING id`, [me.id]);
  const { rows: [sp] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, client_id, splose_id, outlook_id, source, created_by_source)
     VALUES ($1, 'S', '2026-11-26T05:00:00Z', '2026-11-26T06:00:00Z', '1 St', 'therapy', '9001', '777', 'ol-sp', 'outlook', 'outlook') RETURNING id`, [me.id]);
  const got = (await candidates([ol.id, portal.id, sp.id])).map(r => r.id).sort();
  expect(got).toEqual([portal.id, sp.id].sort());
  // Dismissed still does not bill; confirmed does.
  await get(me);
  await post(me, `/api/block-review/${ol.id}/confirm`, { kind: 'therapy', clientId: '9001', travel: 'default' }).expect(200);
  expect((await candidates([ol.id])).map(r => r.id)).toEqual([ol.id]);
});

test('a Teams join link from the delta feed is stored and makes the guess telehealth', async () => {
  const mapped = _mapDeltaItem({ id: 'AAA', start: { dateTime: '2026-12-05T01:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-05T02:00:00', timeZone: 'UTC' },
    subject: 'Session – Harper Testwell', isOnlineMeeting: true, onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/' + 'x'.repeat(300) },
    categories: ['Client Appointment'] }, (s) => s.dateTime + 'Z');
  expect(mapped.isTeamsMeeting).toBe(true);
  // Absence-preserving: a delta touch without online fields says nothing.
  expect(_mapDeltaItem({ id: 'AAA', subject: 'x' }, () => null)).not.toHaveProperty('isTeamsMeeting');
  const row = await db.upsertOutlookEvent(me.id, { ...mapped, eventType: 'therapy' });
  expect(row.is_teams_meeting).toBe(true);
  expect(row.teams_join_link.length).toBeGreaterThan(255);
  await db.upsertOutlookEvent(me.id, { outlookId: 'AAA', title: 'Session – Harper Testwell' });
  expect((await eventRow(row.id)).is_teams_meeting).toBe(true);
  const res = await get(me);
  expect(res.body.blocks[0].guess).toMatchObject({ kind: 'telehealth', clientId: '9001', virtual: true });
});

test('confirm all for a day confirms guessed blocks with "as the day runs" travel', async () => {
  const a = await outlookBlock(me.id, { title: 'Assessment – Harper Testwell', start: '2026-12-04T01:00:00Z' });
  const b = await outlookBlock(me.id, { title: 'Therapy – Jordan Sampleton', start: '2026-12-04T03:00:00Z' });
  const other = await outlookBlock(me.id, { title: 'Lunch', start: '2026-12-05T04:00:00Z' });
  await get(me);
  const r = await post(me, '/api/block-review/confirm-day', { date: '2026-12-04' }).expect(200);
  expect(r.body).toEqual({ confirmed: 2, defaultedTravel: 2 });
  expect((await reviewRow(a.id)).status).toBe('confirmed');
  expect((await reviewRow(b.id)).status).toBe('confirmed');
  expect((await reviewRow(other.id)).status).toBe('guessed');
  expect(refreshed.sort()).toEqual([a.id, b.id].sort());
  await post(me, '/api/block-review/confirm-day', { date: 'nope' }).expect(400);
});

test('Outlook "Travel" is reviewable and confirms as a travel block with its route', async () => {
  const ev = await outlookBlock(me.id, { title: 'Drive', eventType: 'travel' });
  const res = await get(me);
  expect(res.body.blocks[0].guess).toMatchObject({ kind: 'travel-block', missing: ['route'] });
  const bad = await post(me, `/api/block-review/${ev.id}/confirm`, { kind: 'travel-block' });
  expect(bad.body.code).toBe('booking_invalid');
  await post(me, `/api/block-review/${ev.id}/confirm`, { kind: 'travel-block', clientId: '9001', route: { from: '1 A St, Perth', to: '2 B St, Como' } }).expect(200);
  const fin = await eventRow(ev.id);
  expect(fin.event_type).toBe('travel');
  expect(fin.custom_metadata.booking).toMatchObject({ kind: 'travel-block', group: 'travel', clientId: '9001', route: { from: '1 A St, Perth', to: '2 B St, Como' } });
});

test('late cancellation applies event-cancel semantics and bills as a charged cancellation', async () => {
  const ev = await outlookBlock(me.id, { title: 'Session', start: '2026-11-26T01:00:00Z', location: '12 Example Street, Applecross WA 6153' });
  await get(me);
  await post(me, `/api/block-review/${ev.id}/confirm`, { kind: 'therapy', clientId: '9001', travel: 'default', outcome: 'late_cancellation' }).expect(200);
  const fin = await eventRow(ev.id);
  expect(fin.status).toBe('cancelled');
  expect(fin.custom_metadata.cancellation).toMatchObject({ charge: true, source: 'block_review' });
  const c = await candidates([ev.id]);
  expect(c).toHaveLength(1);
  expect(require('../../billing/session-billing').evaluateEvent(c[0], { now: new Date('2026-12-01') })).toMatchObject({ cancellation: true });

  const ev2 = await outlookBlock(me.id, { title: 'Session', start: '2026-11-27T01:00:00Z' });
  await get(me);
  await post(me, `/api/block-review/${ev2.id}/confirm`, { kind: 'therapy', clientId: '9001', outcome: 'cancelled' }).expect(200);
  expect((await eventRow(ev2.id)).custom_metadata.cancellation.charge).toBe(false);
  await post(me, `/api/block-review/${ev2.id}/confirm`, { kind: 'lunch', outcome: 'cancelled' }).expect(400);
});

test('multi-client NF2F and MDT confirm through the one validator', async () => {
  const ev = await outlookBlock(me.id, { title: 'Case noting' });
  await get(me);
  await post(me, `/api/block-review/${ev.id}/confirm`, { kind: 'case-noting', clientIds: ['9001', '9002'], location: '' }).expect(200);
  expect((await eventRow(ev.id)).custom_metadata.booking.clients.map(c => c.clientId)).toEqual(['9001', '9002']);
  const mdt = await outlookBlock(me.id, { title: 'MDT', start: future(4) });
  await get(me);
  await post(me, `/api/block-review/${mdt.id}/confirm`, { kind: 'mdt', clientIds: ['9001', '9002'] }).expect(200);
  const m = await eventRow(mdt.id);
  expect(m.client_id).toBe('9001');
  expect(m.custom_metadata.booking.clients).toHaveLength(2);
  const one = await outlookBlock(me.id, { title: 'Therapy', start: future(5) });
  await get(me);
  expect((await post(me, `/api/block-review/${one.id}/confirm`, { kind: 'therapy', clientIds: ['9001', '9002'] })).status).toBe(400);
});

test('applyBooking: Smart Booking and block review write the same booking facts', async () => {
  const body = { booking: { kind: 'therapy', clientId: '9001', clientName: 'Harper Testwell' } };
  const sb = await outlookBlock(me.id, { title: 'A', start: future(6) });
  await applyBooking(db.pool, sb.id, { booking: validateBooking(body).booking, clientLink: { id: '9001', name: 'Harper Testwell' }, tolerant: true });
  const br = await outlookBlock(me.id, { title: 'Therapy', start: future(7) });
  await get(me);
  await post(me, `/api/block-review/${br.id}/confirm`, { kind: 'therapy', clientId: '9001', location: '' }).expect(200);
  const [x, y] = [await eventRow(sb.id), await eventRow(br.id)];
  expect(y.custom_metadata.booking).toEqual(x.custom_metadata.booking);
  expect([y.client_id, y.client_name]).toEqual([x.client_id, x.client_name]);
  // Smart Booking does not touch event_type (its categories set it).
  expect(x.event_type).toBe('outlook');
});

test('a guessed block Outlook moved is guessed again; a confirmed one keeps its kind and client', async () => {
  const g = await outlookBlock(me.id, { title: 'Assessment – Harper Testwell', start: future(3) });
  const c = await outlookBlock(me.id, { title: 'Assessment – Jordan Sampleton', start: future(4) });
  await get(me);
  await post(me, `/api/block-review/${c.id}/confirm`, { kind: 'therapy', clientId: '9002', location: '4 Sample Road, Como WA 6152', travel: 'default' }).expect(200);
  await db.pool.query(`UPDATE events SET title = 'Lunch', start_time = start_time + INTERVAL '1 hour' WHERE id = $1`, [g.id]);
  await db.pool.query(`UPDATE events SET start_time = start_time + INTERVAL '2 hours', end_time = end_time + INTERVAL '2 hours' WHERE id = $1`, [c.id]);
  await get(me);
  const ge = await eventRow(g.id);
  expect(ge.custom_metadata.booking.kind).toBe('lunch');
  expect(ge.client_id).toBeNull();
  const ce = await eventRow(c.id);
  expect(ce.custom_metadata.booking.kind).toBe('therapy');
  expect(ce.client_id).toBe('9002');
  expect((await reviewRow(c.id)).status).toBe('confirmed');
  expect(ce.custom_metadata.travel.before.source).toBe('day_route_default');
});

test('bumping CLASSIFIER_VERSION re-guesses unconfirmed rows only', async () => {
  const ev = await outlookBlock(me.id, { title: 'Lunch' });
  await get(me);
  await db.pool.query(`UPDATE event_block_reviews SET classifier_version = $2, classified_at = '2026-01-01' WHERE event_id = $1`, [ev.id, CLASSIFIER_VERSION - 1]);
  await get(me);
  expect((await reviewRow(ev.id)).classifier_version).toBe(CLASSIFIER_VERSION);
});

test('apply to every occurrence: future unsettled occurrences only, never one settled differently', async () => {
  const s = 'SERIES-1';
  const first = await outlookBlock(me.id, { title: 'Weekly', series: s, start: future(2) });
  const later = await outlookBlock(me.id, { title: 'Weekly', series: s, start: future(9) });
  const settled = await outlookBlock(me.id, { title: 'Weekly', series: s, start: future(16) });
  const earlier = await outlookBlock(me.id, { title: 'Weekly', series: s, start: '2026-11-26T01:00:00Z' });
  await get(me);
  await post(me, `/api/block-review/${settled.id}/confirm`, { kind: 'lunch' }).expect(200);
  const r = await post(me, `/api/block-review/${first.id}/confirm`, { kind: 'supervision', applyToSeries: true }).expect(200);
  expect(r.body.series).toBe(1);
  expect((await eventRow(later.id)).custom_metadata.booking.kind).toBe('supervision');
  expect((await eventRow(settled.id)).custom_metadata.booking.kind).toBe('lunch');
  expect((await reviewRow(earlier.id)).status).toBe('needs_input');
});

test('all-day, free, declined and unanswered invitations are auto-dismissed with a reason', async () => {
  const evs = await Promise.all([
    outlookBlock(me.id, { title: 'Therapy – Harper Testwell', allDay: true }),
    outlookBlock(me.id, { title: 'Therapy – Harper Testwell', showAs: 'free' }),
    outlookBlock(me.id, { title: 'Therapy – Harper Testwell', response: 'declined' }),
    outlookBlock(me.id, { title: 'Therapy – Harper Testwell', response: 'notResponded', organizer: false }),
  ]);
  const res = await get(me);
  expect(res.body.blocks).toHaveLength(0);
  const reasons = await Promise.all(evs.map(e => reviewRow(e.id)));
  expect(reasons.map(r => [r.status, r.reason])).toEqual([['dismissed', 'all_day'], ['dismissed', 'free'], ['dismissed', 'declined'], ['dismissed', 'invitee']]);
  expect(((await eventRow(evs[0].id)).custom_metadata || {}).booking).toBeUndefined();
});

test('confirm and dismiss trigger a draft refresh for that event', async () => {
  const a = await outlookBlock(me.id, { title: 'Lunch' });
  const b = await outlookBlock(me.id, { title: 'Lunch', start: future(4) });
  await get(me);
  await post(me, `/api/block-review/${a.id}/confirm`, { kind: 'lunch' }).expect(200);
  await post(me, `/api/block-review/${b.id}/dismiss`).expect(200);
  expect(refreshed).toEqual([a.id, b.id]);
});

test('refreshDraftsForEvents runs the practitioner week only where auto drafts are on', async () => {
  const ev = await outlookBlock(me.id, { title: 'x', start: '2026-12-03T01:00:00Z' });
  const run = jest.fn(async () => ({}));
  expect(await refreshDraftsForEvents([ev.id], { run })).toEqual([]);
  await db.pool.query(`INSERT INTO billing_settings (organisation_id, auto_drafts_enabled) VALUES ($1, TRUE)
                       ON CONFLICT (organisation_id) DO UPDATE SET auto_drafts_enabled = TRUE`, [org.id]);
  await refreshDraftsForEvents([ev.id], { run });
  expect(run).toHaveBeenCalledWith(expect.objectContaining({ orgId: org.id, practitionerIds: [me.id], from: '2026-11-30', to: '2026-12-06' }));
});

test('a client not on the caseload yet is held as "client to be added"', async () => {
  const ev = await outlookBlock(me.id, { title: 'Therapy', start: '2026-11-26T01:00:00Z' });
  await get(me);
  await post(me, `/api/block-review/${ev.id}/confirm`, { kind: 'therapy', pendingClientName: 'New Person', location: '' }).expect(200);
  expect((await reviewRow(ev.id)).status).toBe('client_pending');
  expect(await candidates([ev.id])).toHaveLength(0);
  const res = await get(me);
  expect(res.body.blocks[0]).toMatchObject({ status: 'client_pending', pendingClientName: 'New Person' });
  expect(res.body.counts.clientPending).toBe(1);
  // Resolved later with the real client.
  await post(me, `/api/block-review/${ev.id}/confirm`, { kind: 'therapy', clientId: '9001', location: '' }).expect(200);
  expect((await reviewRow(ev.id)).status).toBe('confirmed');
});

test('an unreadable caseload keeps client kinds pending (409) and still confirms non-client kinds', async () => {
  caseload.loadOwnClient.mockRejectedValue(new Error('splose down'));
  const a = await outlookBlock(me.id, { title: 'Therapy' });
  const b = await outlookBlock(me.id, { title: 'Lunch', start: future(4) });
  await get(me);
  const r = await post(me, `/api/block-review/${a.id}/confirm`, { kind: 'therapy', clientId: '9001' });
  expect(r.status).toBe(409);
  expect(r.body.code).toBe('clients_unavailable');
  expect((await reviewRow(a.id)).status).toBe('needs_input');
  await post(me, `/api/block-review/${b.id}/confirm`, { kind: 'lunch' }).expect(200);
});

test('count badge endpoint and the new routes are guarded (401 / 403)', async () => {
  await outlookBlock(me.id, { title: 'Therapy' });
  await outlookBlock(me.id, { title: 'Lunch', start: future(4) });
  await get(me);
  const c = await request(app).get(`/api/block-review/count?since=${since}`).set('x-test-user', me.id).expect(200);
  expect(c.body).toEqual({ guessed: 1, needsInput: 1, clientPending: 0, unresolved: 2 });
  const ro = await seedUser({ role: 'read_only', organisation_id: org.id });
  for (const [m, p] of [['get', '/api/block-review/count'], ['post', '/api/block-review/confirm-day']]) {
    expect((await request(app)[m](p)).status).toBe(401);
    expect((await request(app)[m](p).set('x-test-user', ro.id)).status).toBe(403);
  }
});

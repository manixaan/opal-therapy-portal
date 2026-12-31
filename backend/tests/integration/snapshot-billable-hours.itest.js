'use strict';

/**
 * Snapshot billable hours (rebuilt 1 Dec 2026) — GET /api/snapshot/billable-hours.
 * PARITY: the snapshot's billable figures are the invoice lines a real
 * invoicing run writes for the same practitioner and Perth week, per
 * component, to the 4th decimal. Plus: booked / not-counted buckets, the
 * snapshot writes nothing, and the 401 / 403 guards.
 */

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const { canonAddr } = require('../../billing/route-facts');
const { setMapsProvider } = require('../../billing/maps-adapter');
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });
const IG = require('../../billing/invoice-generation');
const M = require('../../billing/money');

// Deterministic maps: every route 20 min / 15 km; no geocoding.
setMapsProvider({ async geocode() { return null; }, async route() { return { minutes: 20, km: 15, provider: 'test_routes' }; } });

const PASSWORD = 'SnapHours1';
const MON = '2026-11-16';                       // a past Perth Monday
const WED = '2026-11-18';
const at = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();
const A = '12 Example St, Bertram WA 6167';
const B = '5 Sample Rd, Como WA 6152';

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../snapshot-routes'));
  return app;
}

async function agentFor(app, overrides = {}) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, ...overrides });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}

async function ev(userId, { title, date = MON, start, end, type = 'therapy', clientId = null, location = null, status = 'confirmed', meta = {}, teams = false }) {
  const { rows } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, event_type, client_id, client_name, location, status, custom_metadata, is_teams_meeting)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [userId, title, at(date, start), at(date, end), type, clientId, clientId ? 'Client ' + clientId : null, location, status, JSON.stringify(meta), teams]);
  return rows[0];
}
async function timer(eventId, orgId, userId, cols) {
  const keys = Object.keys(cols);
  await db.pool.query(
    `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, ${keys.join(', ')}) VALUES ($1,$2,$3,${keys.map((_, i) => '$' + (i + 4)).join(',')})`,
    [eventId, orgId, userId, ...keys.map(k => (k === 'allocation' ? JSON.stringify(cols[k]) : cols[k]))]);
}
const nf2fMeta = (kind, clients) => ({ booking: { kind, group: 'nf2f', clients: clients.map(c => ({ clientId: c, clientName: 'Client ' + c })) } });
const reportMeta = (kind, c) => ({ booking: { kind, group: 'report', clientId: c, clientName: 'Client ' + c } });

async function fixtureWeek(org, user) {
  // Face-to-face sessions 60 + 90 min (A then B), calendar drive A → B 20 min.
  const s1 = await ev(user.id, { title: 'Therapy C1', start: '09:00', end: '10:00', clientId: 'c1', location: A });
  await ev(user.id, { title: 'Therapy C2', start: '11:00', end: '12:30', clientId: 'c2', location: B });
  await db.pool.query(
    `INSERT INTO calendar_travel_legs (user_id, local_date, origin_canon, destination_canon, origin, destination, minutes, owner_event_id, side)
     VALUES ($1,$2,$3,$4,$5,$6,20,$7,'after')`, [user.id, MON, canonAddr(A), canonAddr(B), A, B, s1.id]);
  // Telehealth 45 min; charged cancellation 50 min; plain cancellation 60; no-show 30 (billed, 31 Dec 2026).
  await ev(user.id, { title: 'Tele C3', start: '13:00', end: '13:45', clientId: 'c3', teams: true });
  await ev(user.id, { title: 'Cancel charged C4', date: WED, start: '09:00', end: '09:50', clientId: 'c4', location: A, status: 'cancelled', meta: { cancellation: { charge: true } } });
  await ev(user.id, { title: 'Cancelled C5', date: WED, start: '11:00', end: '12:00', clientId: 'c5', location: B, status: 'cancelled' });
  const dna = await ev(user.id, { title: 'DNA C6', date: WED, start: '13:00', end: '13:30', clientId: 'c6', location: B });
  await db.pool.query(`INSERT INTO calendar_event_billing (event_id, organisation_id, attendance) VALUES ($1,$2,'DID_NOT_ATTEND')`, [dna.id, org.id]);
  // Multi-client NF2F, FULL_BLOCK with a 70/30 split, 60 min.
  const nfFull = await ev(user.id, { title: 'Case noting C1+C2', start: '15:00', end: '16:00', type: 'admin', meta: nf2fMeta('case-noting', ['c1', 'c2']) });
  // Case noting bills at the client's own zone (3 Dec 2026), so these clients have one.
  for (const c of ['c1', 'c2']) {
    await db.pool.query(`INSERT INTO billing_profiles (organisation_id, client_id, participant_name, mmm_manual_override) VALUES ($1,$2,$3,1)
                         ON CONFLICT (organisation_id, client_id) DO UPDATE SET mmm_manual_override = 1`, [org.id, c, `Client ${c}`]);
  }
  await timer(nfFull.id, org.id, user.id, { status: 'STOPPED', accumulated_seconds: 0, limit_seconds: 3600, resolution: 'FULL_BLOCK',
    allocation: [{ clientId: 'c1', clientName: 'Client c1', percent: 70 }, { clientId: 'c2', clientName: 'Client c2', percent: 30 }] });
  // Allocated but never timed, 30 min, one client.
  const nfAlloc = await ev(user.id, { title: 'Resource prep C3', start: '16:00', end: '16:30', type: 'admin', meta: nf2fMeta('resource-prep', ['c3']) });
  await timer(nfAlloc.id, org.id, user.id, { status: 'STOPPED', accumulated_seconds: 0, limit_seconds: 1800,
    allocation: [{ clientId: 'c3', clientName: 'Client c3', percent: 100 }] });
  // Timer still running (no limit reached), 60-min block.
  const nfRun = await ev(user.id, { title: 'Emails C1', date: WED, start: '15:00', end: '16:00', type: 'admin', meta: nf2fMeta('emails', ['c1']) });
  await timer(nfRun.id, org.id, user.id, { status: 'RUNNING', accumulated_seconds: 60, limit_seconds: 999999999, run_started_at: new Date().toISOString() });
  // Reports: one with BILL (120 min), one with no decision (90 min) — both bill (4 Dec 2026).
  const rBill = await ev(user.id, { title: 'FCA C1', date: WED, start: '16:00', end: '18:00', type: 'admin', meta: reportMeta('fca', 'c1') });
  await db.pool.query(`INSERT INTO billing_event_decisions (event_id, organisation_id, decision) VALUES ($1,$2,'BILL')`, [rBill.id, org.id]);
  await ev(user.id, { title: 'Progress C2', date: WED, start: '18:00', end: '19:30', type: 'admin', meta: reportMeta('progress-report', 'c2') });
  // Held for block review (60 min).
  const held = await ev(user.id, { title: 'Guessed C7', date: WED, start: '07:00', end: '08:00', clientId: 'c7', location: A });
  await db.pool.query(`INSERT INTO event_block_reviews (event_id, user_id, status) VALUES ($1,$2,'guessed')`, [held.id, user.id]);
  // Someone else's session never shows.
  const other = await seedUser({ organisation_id: org.id });
  await ev(other.id, { title: 'Other', start: '09:00', end: '12:00', clientId: 'x', location: A });
}

beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(closePool);

test('parity: snapshot billable = the invoice lines a real run writes, per component, to 2 dp', async () => {
  const app = buildApp();
  const org = await seedOrganisation();
  const { agent, user } = await agentFor(app, { organisation_id: org.id, role: 'therapist' });
  await fixtureWeek(org, user);

  // A real run first (it looks up and caches the route; the snapshot never calls the maps provider).
  await IG.runInvoicing({ pool: db.pool, orgId: org.id, userId: user.id, from: MON, to: '2026-11-22', practitionerIds: [user.id] });
  const { rows: lines } = await db.pool.query(
    `SELECT l.component, l.quantity, l.calculation->>'claimType' AS claim_type, l.calculation
       FROM invoice_lines l WHERE l.practitioner_user_id = $1 AND l.line_status = 'ACTIVE'`, [user.id]);
  const sumE4 = pred => lines.filter(pred).reduce((a, l) => a + M.toQtyE4(l.quantity), 0);
  const inv = {
    sessions: sumE4(l => l.component === 'SESSION'),
    reports: sumE4(l => l.component === 'NF2F' && JSON.stringify(l.calculation).includes('NDIA_REPORT')),
    travel: sumE4(l => l.component === 'TRAVEL_LABOUR'),
  };
  inv.nf2f = sumE4(l => l.component === 'NF2F') - inv.reports;

  const counts = async () => (await db.pool.query(
    `SELECT (SELECT COUNT(*) FROM invoice_lines) + (SELECT COUNT(*) FROM billing_issues) * 1000 + (SELECT COUNT(*) FROM invoice_runs) * 1000000 AS n`)).rows[0].n;
  const before = await counts();
  const res = await agent.get(`/api/snapshot/billable-hours?date=${WED}`);
  expect(res.status).toBe(200);
  expect(await counts()).toBe(before);                         // the snapshot writes nothing
  const b = res.body;
  expect([b.from, b.to]).toEqual([MON, '2026-11-22']);
  const q = b.billable.quantityE4;
  expect(q.sessions).toBe(inv.sessions);
  expect(q.nf2f).toBe(inv.nf2f);
  expect(q.reports).toBe(inv.reports);
  expect(q.travel).toBe(inv.travel);
  expect(q.total).toBe(inv.sessions + inv.nf2f + inv.reports + inv.travel);

  // And the absolute figures: 60 + 90 + 45 tele + 50 charged cancellation + 30 no-show; NF2F 60 (70/30) + 30; reports 120 + 90; travel 20.
  expect(b.billable.sessions.hours).toBe('4.58');
  expect(b.billable.sessions).toMatchObject({ count: 5, telehealth: 1, chargedCancellations: 1 });
  expect(b.billable.nf2f.hours).toBe('1.50');
  expect(b.billable.nf2f.count).toBe(3);                        // c1 + c2 shares of one block, no double count
  expect(b.billable.reports.hours).toBe('3.50');
  expect(b.billable.travel.hours).toBe('0.33');     // two clients × 10 min, exact (4 Dec 2026): 20/60

  // Not counted yet, each with a reason.
  expect(b.notCounted.heldForReview).toMatchObject({ count: 1, minutes: 60 });
  expect(b.notCounted.reportsAwaitingDecision.count || 0).toBe(0);   // reports bill without being asked
  expect(b.notCounted.nf2fTimerRunning).toMatchObject({ count: 1, minutes: 60 });
  expect(b.notCounted.cancelled).toMatchObject({ count: 1, minutes: 60 });
  expect(b.notCounted.didNotAttend.count || 0).toBe(0);
  expect(b.travel).toMatchObject({ calendarMinutes: 20, billedMinutes: 20, difference: 0 });
});

test('booked: a future session is booked, not billable; week snaps to the Perth Monday', async () => {
  const app = buildApp();
  const org = await seedOrganisation();
  const { agent, user } = await agentFor(app, { organisation_id: org.id, role: 'therapist' });
  await ev(user.id, { title: 'Booked', date: '2099-01-07', start: '09:00', end: '10:00', clientId: 'c2', location: B });
  const res = await agent.get('/api/snapshot/billable-hours?date=2099-01-08');
  expect(res.status).toBe(200);
  expect([res.body.from, res.body.to]).toEqual(['2099-01-05', '2099-01-11']);
  expect(res.body.billable.total.hours).toBe('0.00');
  expect(res.body.booked.sessions).toMatchObject({ count: 1, minutes: 60 });
});

test('guards: 401 signed out, 403 onboarding account, 400 bad date', async () => {
  const app = buildApp();
  expect((await request(app).get(`/api/snapshot/billable-hours?date=${MON}`)).status).toBe(401);
  const org = await seedOrganisation();
  const { agent } = await agentFor(app, { organisation_id: org.id, role: 'pre_employee' });
  expect((await agent.get(`/api/snapshot/billable-hours?date=${MON}`)).status).toBe(403);
  const t = await agentFor(app, { organisation_id: org.id, role: 'therapist' });
  expect((await t.agent.get('/api/snapshot/billable-hours?date=2026-02-31')).status).toBe(400);
  expect((await t.agent.get('/api/snapshot/billable-hours?date=nope')).status).toBe(400);
});

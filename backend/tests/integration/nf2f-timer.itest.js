'use strict';

/** Non-face-to-face timer endpoints (nf2f-routes.js, migration 076). */
// Caseload scoping on booking (contractor spec, 3 Dec 2026) is exercised for
// real in contractor-caseload.itest.js and booking-rules.test.js. These
// scenarios are about sync, booked by a practice-wide clinician, so the
// caseload guards pass through here.
jest.mock('../../splose-caseload', () => ({
  ...jest.requireActual('../../splose-caseload'),
  refuseOutsideCaseload: async () => null,
  caseloadParam: (req, res, next) => next(),
  caseloadBody: (req, res, next) => next(),
  filterToCaseload: async (req, rows) => rows,
}));
jest.mock('../../splose-api', () => ({ getPatients: jest.fn(async () => []), fetchAllCases: jest.fn(async () => []) }));
jest.mock('../../outlook-oauth', () => ({ MICROSOFT_OAUTH_CONFIG: { scopes: [] }, getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(), refreshAccessToken: jest.fn() }));

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');

const PASSWORD = 'TimerPass1';
beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../routes'));
  app.use('/', require('../../nf2f-routes'));
  return app;
}
async function agentFor(app, role, orgId) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role, organisation_id: orgId || null });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return { agent, user };
}
const block = (clients) => ({ title: 'Case Management', startTime: '2026-10-12T05:00:00.000Z', endTime: '2026-10-12T06:00:00.000Z',
  categories: ['Case Management'], booking: { kind: 'case-management', clients } });
const five = ['11', '12', '13', '14', '15'].map((id) => ({ clientId: id, clientName: 'Client ' + id }));

describe('non-face-to-face timer', () => {
  test('book with several clients → equal shares → start, running chip, stop, allocate', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await agentFor(app, 'therapist', org.id);
    const b = await agent.post('/api/outlook/events').send(block(five));
    expect(b.status).toBe(201);
    const id = b.body.dbId;

    let v = (await agent.get(`/api/events/${id}/nf2f`)).body;
    expect(v).toMatchObject({ billable: true, timer: { status: 'IDLE', elapsedSeconds: 0, limitSeconds: 3600 } });
    expect(v.allocation.clients.map((c) => c.percent)).toEqual([20, 20, 20, 20, 20]);

    v = (await agent.post(`/api/events/${id}/nf2f/start`)).body;
    expect(v.timer.status).toBe('RUNNING');
    const running = (await agent.get('/api/nf2f/running')).body.running;
    expect(running.map((r) => r.eventId)).toEqual([id]);

    // Pretend 10 minutes passed, then stop.
    await db.pool.query(`UPDATE event_billing_timers SET run_started_at = NOW() - interval '10 minutes' WHERE event_id = $1`, [id]);
    v = (await agent.post(`/api/events/${id}/nf2f/stop`)).body;
    expect(v.timer.status).toBe('STOPPED');
    expect(v.timer.elapsedSeconds).toBeGreaterThanOrEqual(600);
    expect((await agent.get('/api/nf2f/running')).body.running).toEqual([]);

    // One client at 40%: the rest share 60%; a non-billable share comes off the top.
    const bad = await agent.put(`/api/events/${id}/nf2f/allocation`).send({ allocation: five.map((c, i) => ({ clientId: c.clientId, percent: i === 0 ? 40 : 10 })) });
    expect(bad.status).toBe(400);
    const ok = await agent.put(`/api/events/${id}/nf2f/allocation`).send({ nonBillablePercent: 20,
      allocation: five.map((c, i) => ({ clientId: c.clientId, percent: i === 0 ? 40 : 10 })) });
    expect(ok.status).toBe(200);
    expect(ok.body.allocation).toMatchObject({ nonBillablePercent: 20 });
    expect(ok.body.allocation.clients.map((c) => c.percent)).toEqual([40, 10, 10, 10, 10]);
    expect(ok.body.split.reduce((s, p) => s + p.seconds, 0)).toBe(Math.round(ok.body.timer.elapsedSeconds * 0.8));
  });

  test('starting a second block\'s timer stops the first; no clients = no timer', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await agentFor(app, 'therapist', org.id);
    const a = (await agent.post('/api/outlook/events').send(block(five.slice(0, 1)))).body.dbId;
    const b = (await agent.post('/api/outlook/events').send({ ...block(five.slice(1, 2)), startTime: '2026-10-12T07:00:00.000Z', endTime: '2026-10-12T08:00:00.000Z' })).body.dbId;
    await agent.post(`/api/events/${a}/nf2f/start`);
    await agent.post(`/api/events/${b}/nf2f/start`);
    expect((await agent.get('/api/nf2f/running')).body.running.map((r) => r.eventId)).toEqual([b]);
    expect((await agent.get(`/api/events/${a}/nf2f`)).body.timer.status).toBe('STOPPED');

    const none = (await agent.post('/api/outlook/events').send(block([]))).body.dbId;
    expect((await agent.get(`/api/events/${none}/nf2f`)).body.billable).toBe(false);
    expect((await agent.post(`/api/events/${none}/nf2f/start`)).status).toBe(400);
  });

  test('guards: someone else\'s block is not found; unauthenticated is 401', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await agentFor(app, 'therapist', org.id);
    const id = (await agent.post('/api/outlook/events').send(block(five.slice(0, 2)))).body.dbId;
    const other = await agentFor(app, 'therapist', org.id);
    expect((await other.agent.post(`/api/events/${id}/nf2f/start`)).status).toBe(404);
    expect((await other.agent.put(`/api/events/${id}/nf2f/allocation`).send({ allocation: [] })).status).toBe(404);
    expect((await request(app).get('/api/nf2f/running')).status).toBe(401);
    expect((await request(app).post(`/api/events/${id}/nf2f/start`)).status).toBe(401);
  });

  test('full block keeps a saved allocation, and a later allocation reprices it', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await agentFor(app, 'therapist', org.id);
    const end = new Date(Date.now() - 2 * 3600e3); end.setUTCSeconds(0, 0);
    const start = new Date(end.getTime() - 30 * 60e3);
    const id = (await agent.post('/api/outlook/events').send({ ...block(five.slice(0, 2)), startTime: start.toISOString(), endTime: end.toISOString() })).body.dbId;
    expect((await agent.put(`/api/events/${id}/nf2f/allocation`).send({ allocation: [
      { clientId: five[0].clientId, percent: 25 }, { clientId: five[1].clientId, percent: 75 }] })).status).toBe(200);
    const r = await agent.post(`/api/events/${id}/nf2f/resolve`).send({ mode: 'FULL_BLOCK' });
    expect(r.status).toBe(200);
    expect(r.body.split.map((p) => p.seconds)).toEqual([450, 1350]);   // not overwritten with 50/50
    expect((await agent.put(`/api/events/${id}/nf2f/allocation`).send({ allocation: [
      { clientId: five[0].clientId, percent: 50 }, { clientId: five[1].clientId, percent: 50 }] })).status).toBe(200);
    expect((await agent.get(`/api/events/${id}/nf2f`)).body.split.map((p) => p.seconds)).toEqual([900, 900]);
  });

  test('allocating an untimed block shows the whole block as billed, as invoicing bills it (6 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await agentFor(app, 'therapist', org.id);
    const end = new Date(Date.now() - 2 * 3600e3); end.setUTCSeconds(0, 0);
    const start = new Date(end.getTime() - 30 * 60e3);
    const id = (await agent.post('/api/outlook/events').send({ ...block(five.slice(0, 1)), startTime: start.toISOString(), endTime: end.toISOString() })).body.dbId;
    let v = (await agent.get(`/api/events/${id}/nf2f`)).body;
    expect(v.billing).toEqual({ wholeBlock: false, billedSeconds: 0 });
    v = (await agent.put(`/api/events/${id}/nf2f/allocation`).send({ allocation: [{ clientId: five[0].clientId, percent: 100 }] })).body;
    expect(v.billing).toEqual({ wholeBlock: true, billedSeconds: 1800 });
    expect(v.split.map((p) => p.seconds)).toEqual([1800]);
    expect(v.needsAnswer).toBe(false);
    // Once the timer has really run, the timed time is billed instead.
    await db.pool.query(`UPDATE event_billing_timers SET status = 'STOPPED', accumulated_seconds = 600 WHERE event_id = $1`, [id]);
    v = (await agent.get(`/api/events/${id}/nf2f`)).body;
    expect(v.billing).toEqual({ wholeBlock: false, billedSeconds: 600 });
    expect(v.split.map((p) => p.seconds)).toEqual([600]);
  });

  test('a block that ended with no time entered must be answered (migration 089)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent, user } = await agentFor(app, 'therapist', org.id);
    const owner = await seedUser({ role: 'owner', organisation_id: org.id });
    const end = new Date(Date.now() - 2 * 3600e3); end.setUTCSeconds(0, 0);
    const start = new Date(end.getTime() - 30 * 60e3);
    const mk = async (clients, offsetH = 0) => (await agent.post('/api/outlook/events').send({ ...block(clients),
      startTime: new Date(start.getTime() - offsetH * 3600e3).toISOString(), endTime: new Date(end.getTime() - offsetH * 3600e3).toISOString() })).body.dbId;
    const a = await mk(five.slice(0, 2));
    const b = await mk(five.slice(2, 4), 3);
    const c = await mk(five.slice(4, 5), 6);

    let list = (await agent.get('/api/nf2f/untimed')).body.blocks;
    expect(list.map((x) => x.eventId).sort()).toEqual([a, b, c].sort());
    expect(list.find((x) => x.eventId === a)).toMatchObject({ blockMinutes: 30 });

    // Full block, split evenly.
    let r = await agent.post(`/api/events/${a}/nf2f/resolve`).send({ mode: 'FULL_BLOCK' });
    expect(r.status).toBe(200);
    expect(r.body.split.map((p) => p.seconds)).toEqual([900, 900]);
    expect((await agent.post(`/api/events/${a}/nf2f/start`)).status).toBe(409);

    // Per client: exact minutes; longer than the block is refused.
    expect((await agent.post(`/api/events/${b}/nf2f/resolve`).send({ mode: 'PER_CLIENT', minutes: [{ clientId: '13', minutes: 25 }, { clientId: '14', minutes: 10 }] })).status).toBe(400);
    r = await agent.post(`/api/events/${b}/nf2f/resolve`).send({ mode: 'PER_CLIENT', minutes: [{ clientId: '13', minutes: 10 }, { clientId: '14', minutes: 7 }] });
    expect(r.status).toBe(200);
    expect(r.body.split.map((p) => p.seconds)).toEqual([600, 420]);
    expect((await agent.put(`/api/events/${b}/nf2f/allocation`).send({ allocation: [{ clientId: '13', percent: 50 }, { clientId: '14', percent: 50 }] })).status).toBe(409);

    // Did not happen: a reason is required, nothing billed, the owner is told.
    expect((await agent.post(`/api/events/${c}/nf2f/resolve`).send({ mode: 'DID_NOT_HAPPEN' })).status).toBe(400);
    r = await agent.post(`/api/events/${c}/nf2f/resolve`).send({ mode: 'DID_NOT_HAPPEN', reason: 'Report postponed by the family' });
    expect(r.status).toBe(200);
    expect(r.body.split).toEqual([]);
    const { rows: notes } = await db.pool.query(`SELECT user_id, type, message FROM user_notifications WHERE type = 'nf2f_not_done'`);
    expect(notes).toHaveLength(1);
    expect(notes[0].user_id).toBe(owner.id);
    expect(notes[0].message).toMatch(/Report postponed by the family/);

    expect((await agent.get('/api/nf2f/untimed')).body.blocks).toEqual([]);
    expect(user.id).toBeTruthy();
  });

  test('an untimed block holds its clients from invoicing until answered', async () => {
    const G = require('../../billing/invoice-generation');
    require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent, user } = await agentFor(app, 'therapist', org.id);
    const end = new Date(Date.now() - 26 * 3600e3); end.setUTCSeconds(0, 0);
    const start = new Date(end.getTime() - 30 * 60e3);
    const id = (await agent.post('/api/outlook/events').send({ ...block(five.slice(0, 1)), startTime: start.toISOString(), endTime: end.toISOString() })).body.dbId;
    const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Australia/Perth' });
    const plan = await G.prepare(db.pool, org.id, { from: ymd(new Date(end.getTime() - 2 * 86400e3)), to: ymd(new Date()), practitionerIds: [user.id] });
    const held = plan.issues.list().filter((i) => i.type === 'NF2F_UNTIMED');
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ eventId: id, clientId: '11', severity: 'BLOCKING' });
    expect(plan.nf2f).toEqual([]);

    await agent.post(`/api/events/${id}/nf2f/resolve`).send({ mode: 'PER_CLIENT', minutes: [{ clientId: '11', minutes: 10 }] });
    const plan2 = await G.prepare(db.pool, org.id, { from: ymd(new Date(end.getTime() - 2 * 86400e3)), to: ymd(new Date()), practitionerIds: [user.id] });
    expect(plan2.issues.list().filter((i) => i.type === 'NF2F_UNTIMED')).toEqual([]);
    expect(plan2.nf2f.map((n) => n.part.seconds)).toEqual([600]);
  });

  test('the owner can answer for an employee; a resize after "full block" bills the new length', async () => {
    const G = require('../../billing/invoice-generation');
    require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent, user } = await agentFor(app, 'therapist', org.id);
    const { agent: owner } = await agentFor(app, 'owner', org.id);
    const end = new Date(Date.now() - 26 * 3600e3); end.setUTCSeconds(0, 0);
    const start = new Date(end.getTime() - 90 * 60e3);
    const id = (await agent.post('/api/outlook/events').send({ ...block(five.slice(0, 2)), startTime: start.toISOString(), endTime: end.toISOString() })).body.dbId;

    const v = (await owner.get(`/api/events/${id}/nf2f`)).body;
    expect(v).toMatchObject({ needsAnswer: true, blockMinutes: 90 });
    expect((await owner.post(`/api/events/${id}/nf2f/resolve`).send({ mode: 'FULL_BLOCK' })).status).toBe(200);

    // The block is shortened to 30 minutes afterwards: the invoice follows the block.
    await db.pool.query(`UPDATE events SET end_time = start_time + interval '30 minutes' WHERE id = $1`, [id]);
    const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Australia/Perth' });
    const plan = await G.prepare(db.pool, org.id, { from: ymd(new Date(end.getTime() - 2 * 86400e3)), to: ymd(new Date()), practitionerIds: [user.id] });
    expect(plan.nf2f.map((n) => n.part.seconds)).toEqual([900, 900]);
  });
});

describe('master G4-2 — the untimed popup never asks about work before "Invoicing starts from"', () => {
  test('a block dated before the start date is not listed; one on or after it still is', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await agentFor(app, 'therapist', org.id);
    const mk = async (daysAgo) => {
      const end = new Date(Date.now() - daysAgo * 86400e3); end.setUTCSeconds(0, 0);
      const start = new Date(end.getTime() - 30 * 60e3);
      return (await agent.post('/api/outlook/events').send({ ...block(five.slice(0, 1)), startTime: start.toISOString(), endTime: end.toISOString() })).body.dbId;
    };
    const old = await mk(10);
    const recent = await mk(1);
    expect((await agent.get('/api/nf2f/untimed')).body.blocks.map(x => x.eventId).sort()).toEqual([old, recent].sort());
    const startYmd = new Date(Date.now() - 5 * 86400e3 + 8 * 3600e3).toISOString().slice(0, 10);
    await db.pool.query(
      `INSERT INTO billing_settings (organisation_id, invoicing_starts_from) VALUES ($1, $2::date)
       ON CONFLICT (organisation_id) DO UPDATE SET invoicing_starts_from = EXCLUDED.invoicing_starts_from`, [org.id, startYmd]);
    expect((await agent.get('/api/nf2f/untimed')).body.blocks.map(x => x.eventId)).toEqual([recent]);
  });
});

'use strict';

/**
 * Needs attention — end-to-end verification of the queue (raise → answer → re-run → gone).
 * Real Postgres; maps and Splose are faked. Helper idiom copied from invoicing-quick-fix.itest.js.
 *
 * Covers: Dismiss (blocking + warning items, tenancy/permission guard, dedupe on the next run,
 * the payer/NDIS exception), quick fixes for travel blocks, flights, client address, NDIS number,
 * NF2F untimed / timer running, and the billing rules that decide whether an item may be raised
 * at all (online never travel, non-face-to-face never needs a zone, online from metro needs no address).
 *
 */

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const { setMapsProvider } = require('../../billing/maps-adapter');
const DR = require('../../billing/day-route');
const RJ = require('../../billing/run-jobs');
const Gen = require('../../billing/invoice-generation');
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });

const PASSWORD = 'NavPass1!';

const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-NAV'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-NAV', 'synthetic test squares', TRUE) RETURNING id`);
  for (let k = 1; k <= 7; k++) {
    const x0 = 100 + 2 * k, x1 = x0 + 1;
    const coords = Float64Array.from([x0, -20, x0, -19, x1, -19, x1, -20, x0, -20]);
    await db.pool.query(
      `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords)
       VALUES ($1,$2,0,$3,-20,$4,-19,$5)`, [ds.id, k, x0, x1, Buffer.from(coords.buffer)]);
  }
}
setMapsProvider({
  async geocode(address) { const m = /Zone MM(\d)/.exec(address); return m ? { ...zonePoint(Number(m[1])), precise: true, provider: 'test' } : null; },
  async route() { return { minutes: 10, km: 8, provider: 'test_routes' }; },
});

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../invoicing-routes'));
  return app;
}
async function login(app, role, orgId) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role, organisation_id: orgId, name: `${role} user` });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return { agent, user };
}

function perthYmd(d) { return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); }
const anchor = new Date(Date.now() - 21 * 86400000);
const dow = new Date(perthYmd(anchor) + 'T00:00:00Z').getUTCDay();
const MON = new Date(Date.parse(perthYmd(anchor) + 'T00:00:00Z') - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
const day = n => new Date(Date.parse(MON + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();

async function practitioner(orgId, dates, { withBase = true } = {}) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name: 'Pat Practitioner' });
  if (!withBase) return u;
  const schedule = {};
  for (const d of dates) { const wk = DR.weekKeyForDate(d); schedule[wk] = schedule[wk] || {}; schedule[wk][DR.dayKeyForDate(d)] = 'home-1'; }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: 'Base, Perth WA 6000' }] }), JSON.stringify(schedule)]);
  return u;
}
async function session_(user, { clientId, clientName, date, start = '09:00', minutes = 60, location, booking = null }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
     VALUES ($1,$2,$3,$4,$5,'therapy','confirmed',$6,$7,$8,$9) RETURNING id`,
    [user.id, clientName, s, e, location ?? `${clientName} home, Perth WA 6000`, clientId, clientName, user.organisation_id,
      JSON.stringify(booking ? { booking } : {})]);
  return r.id;
}
async function block(user, { date, start = '14:00', minutes = 30, booking, eventType = 'report' }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, organisation_id, custom_metadata)
     VALUES ($1,$2,$3,$4,'',$5,'confirmed',$6,$7) RETURNING id`,
    [user.id, booking.kind || 'Travel', s, e, eventType, user.organisation_id, JSON.stringify({ booking })]);
  return r.id;
}
const caseNote = (clientId, clientName) => ({ kind: 'case-noting', group: 'nf2f', clientId, clientName, clients: [{ clientId, clientName }] });
const online = (clientId, clientName) => ({ kind: 'telehealth', group: 'direct', clientId, clientName });
const ADULT_DOB = '1980-01-01';
const planManaged = (name, zone) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM${zone}`,
  dateOfBirth: ADULT_DOB });   // early intervention by age (7 Dec 2026): an adult bills the standard codes

async function profile(agent, clientId, body) { const r = await agent.put(`/api/invoicing/clients/${clientId}`).send(body); expect(r.status).toBe(200); return r.body; }
async function run(agent, from, to) { const r = await agent.post('/api/invoicing/runs').send({ from, to }); if (r.status !== 201) console.warn('RUN', r.status, JSON.stringify(r.body)); expect(r.status).toBe(201); return r.body.summary; }
async function invoices(agent) { const r = await agent.get('/api/invoicing/invoices'); expect(r.status).toBe(200); return r.body.invoices; }
async function detail(agent, id) { const r = await agent.get(`/api/invoicing/invoices/${id}`); expect(r.status).toBe(200); return r.body; }
async function openIssues(agent, type) { const r = await agent.get('/api/invoicing/issues'); return r.body.issues.filter(i => (!type || i.issue_type === type) && i.status === 'OPEN'); }
async function issueRow(id) { const { rows: [r] } = await db.pool.query(`SELECT status, resolution_note FROM billing_issues WHERE id = $1`, [id]); return r; }
async function dismiss(agent, id) { return agent.post(`/api/invoicing/issues/${id}/dismiss`).send({}); }
async function waitJob(agent, jobId) {
  for (let i = 0; i < 100; i++) {
    const r = await agent.get(`/api/invoicing/runs/jobs/${jobId}`);
    expect(r.status).toBe(200);
    if (r.body.state !== 'RUNNING') return r.body;
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error('job did not finish');
}
const active = lines => lines.filter(l => l.line_status === 'ACTIVE');

beforeAll(async () => { await seedMmmDataset(); });
beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(async () => {
  for (let i = 0; i < 50 && [...RJ._jobs.values()].some(j => j.state === 'RUNNING'); i++) await new Promise(r => setTimeout(r, 100));
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-NAV'`);
  await closePool();
});

describe('Dismiss', () => {
  test('guarded: a therapist gets 403, another organisation 404; an owner dismisses once (a second press is a quiet success, audit B203), audited', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const ther = await login(app, 'therapist', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'g1', planManaged('Gil One', 1));
    await session_(pr, { clientId: 'g1', clientName: 'Gil One', date: day(0) });
    await run(agent, day(0), day(4));
    const [cn] = await openIssues(agent, 'CASE_NOTE_MISSING');
    expect(cn).toBeTruthy();
    expect((await dismiss(ther.agent, cn.id)).status).toBe(403);
    const other = await seedOrganisation('Other org');
    const o = await login(app, 'owner', other.id);
    expect((await dismiss(o.agent, cn.id)).status).toBe(404);
    expect((await dismiss(agent, cn.id)).status).toBe(200);
    { const again = await dismiss(agent, cn.id); expect([again.status, again.body.already]).toEqual([200, 'DISMISSED']); }
    expect((await issueRow(cn.id)).status).toBe('DISMISSED');
    const { rows } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'issue.dismissed' AND entity_id = $1`, [cn.id]);
    expect(rows).toHaveLength(1);
    // Listed under Dismissed, not Open.
    const d = await agent.get('/api/invoicing/issues?status=DISMISSED');
    expect(d.body.issues.map(i => i.id)).toContain(cn.id);
  });

  test('a dismissed BLOCKING item (session with no location) is not raised again — and the session stays unbilled', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'l1', planManaged('Lou One', 1));
    const ev = await session_(pr, { clientId: 'l1', clientName: 'Lou One', date: day(0), location: '' });
    await run(agent, day(0), day(4));
    const [nl] = await openIssues(agent, 'EVENT_NO_LOCATION');
    expect(nl).toMatchObject({ severity: 'BLOCKING', calendar_event_id: ev });
    expect((await dismiss(agent, nl.id)).status).toBe(200);
    await run(agent, day(0), day(4));
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'EVENT_NO_LOCATION')).toHaveLength(0);
    const { rows } = await db.pool.query(`SELECT status FROM billing_issues WHERE issue_type = 'EVENT_NO_LOCATION'`);
    expect(rows.map(r => r.status)).toEqual(['DISMISSED']); // one row, never duplicated
    // Consequence worth knowing: nothing bills the session and nothing asks about it any more.
    const { rows: lines } = await db.pool.query(`SELECT 1 FROM invoice_lines WHERE calendar_event_id = $1 AND line_status = 'ACTIVE'`, [ev]);
    expect(lines).toHaveLength(0);
  });

  test('a missing work location warning stays dismissed across runs; travel priced from the lookup raises nothing (3 Dec 2026)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    const nb = await practitioner(org.id, [day(1)], { withBase: false });
    await profile(agent, 'w1', planManaged('Wes One', 1));
    await session_(pr, { clientId: 'w1', clientName: 'Wes One', date: day(0) });
    await session_(nb, { clientId: 'w1', clientName: 'Wes One', date: day(1) });
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'TRAVEL_MINUTES_NOT_FROM_CALENDAR')).toHaveLength(0);   // retired
    const wl = await openIssues(agent, 'WORK_LOCATION_NOT_SET');
    expect(wl).toHaveLength(1);
    expect(wl[0].severity).toBe('WARNING');
    for (const i of wl) expect((await dismiss(agent, i.id)).status).toBe(200);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'WORK_LOCATION_NOT_SET')).toHaveLength(0);
  });

  test('a dismissed missing payer comes back on the next run (it still holds the invoice)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'p1', { participantName: 'Pia One', ndisNumber: '431793102', managementType: 'PLAN_MANAGED', serviceAddress: 'Pia home, Zone MM1' });
    await session_(pr, { clientId: 'p1', clientName: 'Pia One', date: day(0) });
    await run(agent, day(0), day(4));
    const [mp] = await openIssues(agent, 'CLIENT_MISSING_PAYER');
    expect((await dismiss(agent, mp.id)).status).toBe(200);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_MISSING_PAYER')).toHaveLength(1);
    expect((await invoices(agent))[0].status).toBe('NEEDS_ATTENTION');
  });
});

describe('quick fixes resolve the item and it does not come back', () => {
  test('NDIS number: saved on the client, applied to the draft, not raised again', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'n1', { ...planManaged('Ned One', 1), ndisNumber: null });
    await session_(pr, { clientId: 'n1', clientName: 'Ned One', date: day(0) });
    await run(agent, day(0), day(4));
    const [ni] = await openIssues(agent, 'NDIS_NUMBER_MISSING');
    expect(ni.severity).toBe('BLOCKING');
    await profile(agent, 'n1', { ndisNumber: '431793102' });
    const qf = await agent.post(`/api/invoicing/issues/${ni.id}/quick-fix`).send({});
    expect(qf.status).toBe(200);
    expect(qf.body.stillMissing).toEqual([]);
    expect((await issueRow(ni.id)).status).toBe('RESOLVED');
    expect((await invoices(agent))[0].status).toBe('DRAFT');
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'NDIS_NUMBER_MISSING')).toHaveLength(0);
  });

  test('travel block for a client seen in person: "Bill it" adds a travel line once; never asked again; online-only days never ask', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(agent, 't1', planManaged('Tam One', 1));
    await profile(agent, 'o1', planManaged('Oli Online', 1));
    await session_(pr, { clientId: 't1', clientName: 'Tam One', date: day(0) });
    const tb = await block(pr, { date: day(0), start: '15:00', minutes: 40, eventType: 'travel', booking: { kind: 'travel-block', group: 'travel', clientId: 't1', clientName: 'Tam One' } });
    // Online only for Oli on day 1, with a travel block naming Oli: online never has travel.
    await session_(pr, { clientId: 'o1', clientName: 'Oli Online', date: day(1), location: '', booking: online('o1', 'Oli Online') });
    await block(pr, { date: day(1), start: '15:00', minutes: 40, eventType: 'travel', booking: { kind: 'travel-block', group: 'travel', clientId: 'o1', clientName: 'Oli Online' } });
    await run(agent, day(0), day(4));
    const asks = await openIssues(agent, 'TRAVEL_BLOCK_NOT_INVOICED');
    expect(asks.map(a => a.calendar_event_id)).toEqual([tb]);
    // A travel block is never added as a line: travel is billed only from the day's route (owner, 1 Dec 2026).
    const qf = await agent.post(`/api/invoicing/issues/${asks[0].id}/quick-fix`).send({ decision: 'BILL' });
    expect(qf.status).toBe(400);
    expect(qf.body.code).toBe('BILLED_FROM_ROUTE');
    const inv = (await invoices(agent)).find(i => i.client_id === 't1');
    expect(active((await detail(agent, inv.id)).lines).filter(l => l.calculation && l.calculation.travelBlock === tb)).toHaveLength(0);
    // Oli's online session carries no travel at all.
    const oli = (await invoices(agent)).find(i => i.client_id === 'o1');
    expect(active((await detail(agent, oli.id)).lines).filter(l => /TRAVEL/.test(l.component) || (l.calculation && l.calculation.travelBlock))).toHaveLength(0);
  });

  test('travel block "Already a travel leg" (not billable) is remembered', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 't2', planManaged('Tod Two', 1));
    await session_(pr, { clientId: 't2', clientName: 'Tod Two', date: day(0) });
    await block(pr, { date: day(0), start: '15:00', minutes: 20, eventType: 'travel', booking: { kind: 'travel-block', group: 'travel', clientId: 't2', clientName: 'Tod Two' } });
    await run(agent, day(0), day(4));
    const [a] = await openIssues(agent, 'TRAVEL_BLOCK_NOT_INVOICED');
    expect((await agent.post(`/api/invoicing/issues/${a.id}/quick-fix`).send({ decision: 'NOT_BILLABLE' })).status).toBe(200);
    expect((await issueRow(a.id)).status).toBe('RESOLVED');
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'TRAVEL_BLOCK_NOT_INVOICED')).toHaveLength(0);
  });

  test('a flight not on a trip: "Not billable" is remembered; an unanswered item cannot be answered with anything else', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'f1', planManaged('Fay One', 1));
    await session_(pr, { clientId: 'f1', clientName: 'Fay One', date: day(0) });
    const fl = await block(pr, { date: day(0), start: '06:00', minutes: 120, eventType: 'travel', booking: { kind: 'flight', group: 'travel' } });
    await run(agent, day(0), day(4));
    const [f] = await openIssues(agent, 'FLIGHT_NO_TRIP');
    expect(f).toMatchObject({ calendar_event_id: fl, severity: 'WARNING' });
    expect((await agent.post(`/api/invoicing/issues/${f.id}/quick-fix`).send({ decision: 'BILL' })).status).toBe(400);
    expect((await agent.post(`/api/invoicing/issues/${f.id}/quick-fix`).send({ decision: 'NOT_BILLABLE' })).status).toBe(200);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'FLIGHT_NO_TRIP')).toHaveLength(0);
  });

  test('online session while working in the region, client with no address: no item, metro rate; once the address is in, the client zone (3 Dec 2026)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(agent, 'j7', planManaged('Jo Remote', 7));
    await profile(agent, 'u1', { ...planManaged('Una Unknown', 1), serviceAddress: null });
    // Day 0: in Kununurra in person (working in the region), plus Una online.
    await session_(pr, { clientId: 'j7', clientName: 'Jo Remote', date: day(0), start: '09:00', location: '9 Coolibah Dr, Kununurra WA 6743' });
    const ol = await session_(pr, { clientId: 'u1', clientName: 'Una Unknown', date: day(0), start: '13:00', location: '', booking: online('u1', 'Una Unknown') });
    // Day 1: from Perth, Una online again — MM1, no address needed.
    await session_(pr, { clientId: 'u1', clientName: 'Una Unknown', date: day(1), start: '13:00', location: '', booking: online('u1', 'Una Unknown') });
    await run(agent, day(0), day(4));
    // Online never needs the client's address (owner, 3 Dec 2026): billed at MM1, nothing queued.
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
    const { rows: before } = await db.pool.query(
      `SELECT mmm_zone FROM invoice_lines WHERE client_id = 'u1' AND component = 'SESSION' AND line_status = 'ACTIVE'`);
    expect(before.map(r => Number(r.mmm_zone))).toEqual([1, 1]);
    // With the address in, the run prices the in-region day at the client's zone.
    await profile(agent, 'u1', { serviceAddress: 'Una home, Zone MM7' });
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
    const { rows } = await db.pool.query(
      `SELECT to_char(service_date,'YYYY-MM-DD') AS d, mmm_zone FROM invoice_lines WHERE client_id = 'u1' AND component = 'SESSION' AND line_status = 'ACTIVE' ORDER BY service_date`);
    expect(rows.map(r => [r.d, Number(r.mmm_zone)])).toEqual([[day(0), 7], [day(1), 1]]);
    const { rows: tr } = await db.pool.query(`SELECT 1 FROM invoice_lines WHERE calendar_event_id = $1 AND component LIKE 'TRAVEL%' AND line_status = 'ACTIVE'`, [ol]);
    expect(tr).toHaveLength(0);
  });
});

describe('non-face-to-face blocks', () => {
  test('untimed → NF2F_UNTIMED (blocking); allocating the time by hand resolves it on the next run and bills the block', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'a1', planManaged('Ann One', 7));
    const b = await block(pr, { date: day(0), minutes: 60, booking: caseNote('a1', 'Ann One'), eventType: 'admin' });
    await run(agent, day(0), day(4));
    const [u] = await openIssues(agent, 'NF2F_UNTIMED');
    expect(u).toMatchObject({ severity: 'BLOCKING', calendar_event_id: b });
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
    await db.pool.query(
      `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, limit_seconds, allocation, non_billable_percent)
       VALUES ($1,$2,$3,3600,$4::jsonb,0)`, [b, org.id, pr.id, JSON.stringify([{ clientId: 'a1', clientName: 'Ann One', percent: 100 }])]);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'NF2F_UNTIMED')).toHaveLength(0);
    expect((await issueRow(u.id)).status).toBe('RESOLVED');
    const { rows: [l] } = await db.pool.query(`SELECT quantity, mmm_zone FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'NF2F' AND line_status = 'ACTIVE'`, [b]);
    expect(Number(l.quantity)).toBeCloseTo(1, 4);
    // Every activity is the lower of the therapist's day work location and the client's zone
    // (owner, 6 Dec 2026 — replaces "case noting at the client's own zone"): working from
    // the Perth base, an MM7 client's case noting is MM1.
    expect(Number(l.mmm_zone)).toBe(1);
  });

  test('an untimed block is flagged on the client\'s open draft in the list and on the invoice, with its calendar source (3 Dec 2026)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'r1', planManaged('Ray One', 1));
    await session_(pr, { clientId: 'r1', clientName: 'Ray One', date: day(0), start: '09:00', minutes: 45, booking: online('r1', 'Ray One') });
    const b = await block(pr, { date: day(0), start: '10:00', minutes: 30, booking: caseNote('r1', 'Ray One'), eventType: 'admin' });
    await run(agent, day(0), day(0));
    const [u] = await openIssues(agent, 'NF2F_UNTIMED');
    expect(u).toMatchObject({ calendar_event_id: b, event_id: b, event_title: 'case-noting', event_deleted: false });
    expect(u.event_start).toBeTruthy();
    const [inv] = await invoices(agent);
    expect(inv.open_issues).toBeGreaterThanOrEqual(1);              // the list flags it
    const d = await detail(agent, inv.id);
    expect(d.issues.find(i => i.id === u.id)).toMatchObject({ issue_type: 'NF2F_UNTIMED', event_id: b });
    // The card's number is what its filter lists (4 Dec 2026): the draft is held up by the item.
    const filtered = (await agent.get('/api/invoicing/invoices?status=NEEDS_ATTENTION')).body.invoices;
    expect(filtered.map(i => i.id)).toEqual([inv.id]);
    const counts = (await agent.get('/api/invoicing/overview')).body.counts;
    expect(counts.needs_attention).toBe(filtered.length);
    expect((await agent.get('/api/invoicing/invoices?status=DRAFT')).body.invoices.map(i => i.id)).toContain(inv.id);   // still a draft
  });

  test('timer still running → NF2F_TIMER_RUNNING (warning); stopping it bills the time and the item resolves', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'r1', planManaged('Rex One', 1));
    const b = await block(pr, { date: day(0), minutes: 60, booking: caseNote('r1', 'Rex One'), eventType: 'admin' });
    await db.pool.query(
      `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, accumulated_seconds, limit_seconds, run_started_at)
       VALUES ($1,$2,$3,'RUNNING',600,3600,NOW() - INTERVAL '1 minute')`, [b, org.id, pr.id]);
    await run(agent, day(0), day(4));
    const [tr] = await openIssues(agent, 'NF2F_TIMER_RUNNING');
    expect(tr).toMatchObject({ severity: 'WARNING', calendar_event_id: b });
    await db.pool.query(`UPDATE event_billing_timers SET status = 'STOPPED', run_started_at = NULL, accumulated_seconds = 900 WHERE event_id = $1`, [b]);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'NF2F_TIMER_RUNNING')).toHaveLength(0);
    const { rows } = await db.pool.query(`SELECT 1 FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'NF2F' AND line_status = 'ACTIVE'`, [b]);
    expect(rows).toHaveLength(1);
  });
});

describe('scope of auto-resolve (known defects)', () => {
  // resolveStale scopes dated issues by date (and practitioner) only — never by client. A
  // client-scoped run (quick-fix re-runs, Reprocess, the 3-minute stale-draft pass in
  // run-jobs.liveDraftsTick) therefore marks OTHER clients' open items RESOLVED.
  test('a run scoped to one client leaves another client\'s open items alone', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent, user } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'c1', planManaged('Cal One', 1));
    await profile(agent, 'c2', planManaged('Cy Two', 1));
    await session_(pr, { clientId: 'c1', clientName: 'Cal One', date: day(0), start: '09:00' });
    await session_(pr, { clientId: 'c2', clientName: 'Cy Two', date: day(0), start: '11:00' });
    await run(agent, day(0), day(4));
    const before = await openIssues(agent, 'CASE_NOTE_MISSING');
    expect(before.map(i => i.client_id).sort()).toEqual(['c1', 'c2']);
    await Gen.runInvoicing({ pool: db.pool, orgId: org.id, userId: user.id, from: day(0), to: day(4), clientIds: ['c1'], kind: 'NORMAL' });
    const after = await openIssues(agent, 'CASE_NOTE_MISSING');
    expect(after.map(i => i.client_id).sort()).toEqual(['c1', 'c2']);
  });
});

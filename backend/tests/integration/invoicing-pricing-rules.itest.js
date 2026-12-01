'use strict';

/**
 * Pricing rules (Antony, 30 Nov 2026):
 *   - non-face-to-face work (reports, resource prep, case noting…) is always the MM1 rate, no travel;
 *   - a direct service is never priced above the client's own zone (a metro client is always MM1);
 *   - in person: the zone where it happens, capped at the client's zone;
 *   - online: MM1 unless the clinician is working in the client's region that day;
 *   - a rate chosen at booking ("Charge at") always stands;
 *   - a block whose time was allocated by hand (never timed) is billed, not asked about.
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
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });

const PASSWORD = 'PrPass1!';
const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-PR'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-PR', 'synthetic test squares', TRUE) RETURNING id`);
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

async function practitioner(orgId, dates) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name: 'Pat Practitioner' });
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
    [user.id, clientName, s, e, location ?? `${clientName} home, Zone MM1`, clientId, clientName, user.organisation_id,
      JSON.stringify(booking ? { booking } : {})]);
  return r.id;
}
async function block(user, { date, start = '14:00', minutes = 60, booking, eventType = 'report' }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, organisation_id, custom_metadata)
     VALUES ($1,$2,$3,$4,'',$5,'confirmed',$6,$7) RETURNING id`,
    [user.id, booking.kind, s, e, eventType, user.organisation_id, JSON.stringify({ booking })]);
  return r.id;
}
const nf2f = (kind, clientId, clientName) => ({ kind, group: 'nf2f', clientId, clientName, clients: [{ clientId, clientName }] });
const online = (clientId, clientName) => ({ kind: 'telehealth', group: 'direct', clientId, clientName });
const planManaged = (name, zone) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM${zone}` });

async function profile(agent, clientId, body) { const r = await agent.put(`/api/invoicing/clients/${clientId}`).send(body); expect(r.status).toBe(200); return r.body; }
async function run(agent, from, to) { const r = await agent.post('/api/invoicing/runs').send({ from, to }); expect(r.status).toBe(201); return r.body.summary; }
async function linesFor(agent, clientId) {
  const inv = (await agent.get('/api/invoicing/invoices')).body.invoices.find(i => i.client_id === clientId);
  if (!inv) return [];
  return (await agent.get(`/api/invoicing/invoices/${inv.id}`)).body.lines.filter(l => l.line_status === 'ACTIVE');
}
async function openIssues(agent, type) { const r = await agent.get('/api/invoicing/issues'); return r.body.issues.filter(i => i.issue_type === type && i.status === 'OPEN'); }
const zoneOf = (lines, component, date) => lines.filter(l => l.component === component && (!date || l.service_date === date)).map(l => Number(l.mmm_zone));

beforeAll(async () => { await seedMmmDataset(); });
beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(async () => {
  for (let i = 0; i < 50 && [...RJ._jobs.values()].some(j => j.state === 'RUNNING'); i++) await new Promise(r => setTimeout(r, 100));
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-PR'`);
  await closePool();
});

describe('non-face-to-face work is always the MM1 rate', () => {
  test('a report and resource prep for a very remote client are MM1 and carry no travel', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'r7', planManaged('Remy Seven', 7));
    const rp = await block(pr, { date: day(0), start: '10:00', booking: { kind: 'fca', group: 'report', clientId: 'r7', clientName: 'Remy Seven' } });
    await db.pool.query(`INSERT INTO billing_event_decisions (event_id, organisation_id, decision) VALUES ($1,$2,'BILL')`, [rp, org.id]);
    await block(pr, { date: day(0), start: '13:00', booking: nf2f('resource-prep', 'r7', 'Remy Seven'), eventType: 'admin' });
    await db.pool.query(`INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, accumulated_seconds, limit_seconds)
                         SELECT id, $1, $2, 'STOPPED', 3600, 3600 FROM events WHERE custom_metadata->'booking'->>'kind' = 'resource-prep'`, [org.id, pr.id]);
    await run(agent, day(0), day(4));
    const lines = await linesFor(agent, 'r7');
    expect(zoneOf(lines, 'NF2F').sort()).toEqual([1, 1]);
    expect(lines.filter(l => /^TRAVEL/.test(l.component))).toHaveLength(0);
    expect(await openIssues(agent, 'MMM_UNRESOLVED')).toHaveLength(0);
  });

  test('non-face-to-face work needs no client address or zone', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'nz', { ...planManaged('No Zone', 1), serviceAddress: null });
    await block(pr, { date: day(0), booking: nf2f('case-management', 'nz', 'No Zone'), eventType: 'admin' });
    await db.pool.query(`INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, accumulated_seconds, limit_seconds)
                         SELECT id, $1, $2, 'STOPPED', 1800, 3600 FROM events WHERE user_id = $2`, [org.id, pr.id]);
    await run(agent, day(0), day(4));
    expect(zoneOf(await linesFor(agent, 'nz'), 'NF2F')).toEqual([1]);
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
  });
});

describe('NDIA-requested reports (migration 099)', () => {
  test('a ticked report bills _RR, an unticked one _NF; only report blocks can be ticked; therapists get 403', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'q1', planManaged('Quinn One', 1));
    const ndia = await block(pr, { date: day(0), start: '09:00', booking: { kind: 'fca', group: 'report', clientId: 'q1', clientName: 'Quinn One' } });
    const plain = await block(pr, { date: day(0), start: '11:00', booking: { kind: 'progress-report', group: 'report', clientId: 'q1', clientName: 'Quinn One' } });
    const prep = await block(pr, { date: day(0), start: '13:00', booking: nf2f('resource-prep', 'q1', 'Quinn One'), eventType: 'admin' });
    for (const id of [ndia, plain]) await db.pool.query(`INSERT INTO billing_event_decisions (event_id, organisation_id, decision) VALUES ($1,$2,'BILL')`, [id, org.id]);

    expect((await agent.put(`/api/invoicing/events/${ndia}/ndia-requested`).send({ requested: 'yes' })).status).toBe(400);
    expect((await agent.put(`/api/invoicing/events/${prep}/ndia-requested`).send({ requested: true })).status).toBe(400);
    expect((await agent.put(`/api/invoicing/events/${ndia}/ndia-requested`).send({ requested: true })).body).toEqual({ ok: true, requested: true });
    const links = (await agent.post('/api/invoicing/events/links').send({ eventIds: [ndia] })).body.links;
    expect(links[ndia].ndiaRequested).toBe(true);
    const { agent: th } = await login(app, 'therapist', org.id);
    expect((await th.put(`/api/invoicing/events/${ndia}/ndia-requested`).send({ requested: false })).status).toBe(403);

    await run(agent, day(0), day(4));
    const nf = (await linesFor(agent, 'q1')).filter(l => l.component === 'NF2F');
    const byEvent = Object.fromEntries(nf.map(l => [l.calendar_event_id, l]));
    expect(byEvent[ndia].item_code).toBe('15_617_0128_1_3_RR');
    expect(byEvent[ndia].description).toMatch(/, \d+ minutes?, NDIA Requested Report – FCA report \(Occupational Therapy\)$/);
    expect(byEvent[plain].item_code).toBe('15_617_0128_1_3_NF');
    const { rows } = await db.pool.query(`SELECT action FROM billing_audit_events WHERE entity_id = $1`, [ndia]);
    expect(rows.map(r => r.action)).toContain('event.ndia_requested_marked');
  });
});

describe('direct services follow the client and where the clinician is working', () => {
  test('a metro client seen in a remote town is MM1; a very remote client seen there is MM7', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '09:00', location: '1 Konkerberry Dr, Kununurra WA 6743' });
    await session_(pr, { clientId: 'k7', clientName: 'Kai Kununurra', date: day(0), start: '11:00', location: '5 Ivanhoe Rd, Kununurra WA 6743' });
    await run(agent, day(0), day(4));
    expect(zoneOf(await linesFor(agent, 'm1'), 'SESSION')).toEqual([1]);
    expect(zoneOf(await linesFor(agent, 'k7'), 'SESSION')).toEqual([7]);
  });

  test('online for a very remote client: MM1 from Perth, MM7 while working in the region that day; never travel', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    await profile(agent, 'j7', planManaged('Jo Remote', 7));
    // Day 0: working from Perth, an online MDT for Kai.
    await session_(pr, { clientId: 'k7', clientName: 'Kai Kununurra', date: day(0), start: '10:00', location: '', booking: online('k7', 'Kai Kununurra') });
    // Day 1: in Kununurra (an in-person session there), and the online MDT for Kai.
    await session_(pr, { clientId: 'j7', clientName: 'Jo Remote', date: day(1), start: '09:00', location: '9 Coolibah Dr, Kununurra WA 6743' });
    await session_(pr, { clientId: 'k7', clientName: 'Kai Kununurra', date: day(1), start: '13:00', location: '', booking: online('k7', 'Kai Kununurra') });
    await run(agent, day(0), day(4));
    const lines = await linesFor(agent, 'k7');
    expect(zoneOf(lines, 'SESSION', day(0))).toEqual([1]);
    expect(zoneOf(lines, 'SESSION', day(1))).toEqual([7]);
    expect(lines.filter(l => /^TRAVEL/.test(l.component))).toHaveLength(0);
  });

  test('a rate chosen at booking ("Charge at") always stands', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    const ev = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), location: '1 Konkerberry Dr, Kununurra WA 6743' });
    const SessionMmm = require('../../billing/session-mmm-store');
    // Same zone as the address, but chosen on purpose: kept.
    expect(await SessionMmm.recordBookingZone(db.pool, { eventId: ev, zone: 7, address: '1 Konkerberry Dr, Kununurra WA 6743', userId: pr.id, explicit: true })).toBe(7);
    await run(agent, day(0), day(4));
    expect(zoneOf(await linesFor(agent, 'm1'), 'SESSION')).toEqual([7]);
  });
});

describe('time allocated by hand is the answer', () => {
  test('a block never timed but allocated in "Allocate billing" is billed for its length less the non-billable share — not asked about', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'a1', planManaged('Ann One', 1));
    const b = await block(pr, { date: day(0), minutes: 60, booking: nf2f('case-noting', 'a1', 'Ann One'), eventType: 'admin' });
    await db.pool.query(
      `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, limit_seconds, allocation, non_billable_percent)
       VALUES ($1,$2,$3,3600,$4::jsonb,25)`, [b, org.id, pr.id, JSON.stringify([{ clientId: 'a1', clientName: 'Ann One', percent: 75 }])]);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'NF2F_UNTIMED')).toHaveLength(0);
    const [line] = (await linesFor(agent, 'a1')).filter(l => l.component === 'NF2F');
    expect(Number(line.quantity)).toBeCloseTo(0.75, 4);
  });
});

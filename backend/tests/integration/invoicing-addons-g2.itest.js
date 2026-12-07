'use strict';

/**
 * Invoicing add-ons, group 2 (owner, 6–7 Dec 2026):
 *   1. MDT meetings are never telehealth; session lines name the booked type.
 * Same harness as invoicing-pricing-rules.itest.js: real Postgres, synthetic
 * MMM squares, a deterministic maps provider, Splose disconnected.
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

const PASSWORD = 'G2Pass1!x';
const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-G2'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-G2', 'synthetic test squares', TRUE) RETURNING id`);
  for (let k = 1; k <= 7; k++) {
    const x0 = 100 + 2 * k, x1 = x0 + 1;
    const coords = Float64Array.from([x0, -20, x0, -19, x1, -19, x1, -20, x0, -20]);
    await db.pool.query(
      `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords)
       VALUES ($1,$2,0,$3,-20,$4,-19,$5)`, [ds.id, k, x0, x1, Buffer.from(coords.buffer)]);
  }
}
const ROUTES = new Map();
function route(o, d, minutes, km) { ROUTES.set(`${o}>${d}`, { minutes, km }); }
setMapsProvider({
  async geocode(address) { const m = /Zone MM(\d)/.exec(address); return m ? { ...zonePoint(Number(m[1])), precise: true, provider: 'test' } : null; },
  async route(o, d) { const hit = ROUTES.get(`${o}>${d}`); return hit ? { ...hit, provider: 'test_routes' } : { minutes: 10, km: 8, provider: 'test_routes' }; },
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

const PERTH_BASE = 'Base, Perth WA 6000';
const KUNUNURRA_BASE = '2 Messmate Way, Kununurra WA 6743';
async function practitioner(orgId, dates, { baseAddr = PERTH_BASE, perDay = {} } = {}) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name: 'Pat Practitioner' });
  const schedule = {};
  for (const d of dates) { const wk = DR.weekKeyForDate(d); schedule[wk] = schedule[wk] || {}; schedule[wk][DR.dayKeyForDate(d)] = perDay[d] || 'home-1'; }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [
      { id: 'home-1', label: 'Home', kind: 'local', addr: baseAddr },
      { id: 'kun', label: 'Kununurra', kind: 'local', addr: KUNUNURRA_BASE },
    ] }), JSON.stringify(schedule)]);
  return u;
}
async function session_(user, { clientId, clientName, date, start = '09:00', minutes = 60, location, booking = null, teams = false, travel = null }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const meta = {};
  if (booking) meta.booking = booking;
  if (travel) meta.travel = travel;
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata, is_teams_meeting)
     VALUES ($1,$2,$3,$4,$5,'therapy','confirmed',$6,$7,$8,$9,$10) RETURNING id`,
    [user.id, clientName, s, e, location ?? `${clientName} home, Zone MM1`, clientId, clientName, user.organisation_id, JSON.stringify(meta), teams]);
  return r.id;
}
const planManaged = (name, zone) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM${zone}` });

async function profile(agent, clientId, body) { const r = await agent.put(`/api/invoicing/clients/${clientId}`).send(body); expect(r.status).toBe(200); return r.body; }
async function run(agent, from, to) { const r = await agent.post('/api/invoicing/runs').send({ from, to }); expect(r.status).toBe(201); return r.body.summary; }
async function invoiceFor(agent, clientId) { return (await agent.get('/api/invoicing/invoices')).body.invoices.find(i => i.client_id === clientId) || null; }
async function linesFor(agent, clientId) {
  const inv = await invoiceFor(agent, clientId);
  if (!inv) return [];
  return (await agent.get(`/api/invoicing/invoices/${inv.id}`)).body.lines.filter(l => l.line_status === 'ACTIVE');
}
async function openIssues(agent, type) { const r = await agent.get('/api/invoicing/issues'); return r.body.issues.filter(i => i.issue_type === type && i.status === 'OPEN'); }

beforeAll(async () => { await seedMmmDataset(); });
beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); ROUTES.clear(); });
afterAll(async () => {
  for (let i = 0; i < 50 && [...RJ._jobs.values()].some(j => j.state === 'RUNNING'); i++) await new Promise(r => setTimeout(r, 100));
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-G2'`);
  await closePool();
});

describe('1. MDT meetings are never telehealth; lines name the booked type', () => {
  test('an online MDT bills as a direct service named "MDT Meeting", with no travel', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '09:00', booking: { kind: 'initial', clientId: 'm1' } });
    const mdt = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '13:00', location: 'Microsoft Teams Meeting',
      teams: true, booking: { kind: 'mdt', clientId: 'm1' } });
    await run(agent, day(0), day(4));
    const lines = await linesFor(agent, 'm1');
    const sessions = lines.filter(l => l.component === 'SESSION');
    const mdtLine = sessions.find(l => l.calendar_event_id === mdt);
    expect(mdtLine.item_code).toBe('15_617_0128_1_3');
    expect(mdtLine.description).toMatch(/, 60 minutes, MDT Meeting \(Occupational Therapy\)$/);
    expect(mdtLine.description).not.toMatch(/Telehealth/);
    expect(sessions.find(l => l.calendar_event_id !== mdt).description).toMatch(/Initial Assessment \/ Consultation \(Occupational Therapy\)$/);
    // Travel only for the in-person session; none attached to the online MDT.
    expect(lines.filter(l => /^TRAVEL/.test(l.component) && l.calendar_event_id === mdt)).toHaveLength(0);
  });

  test('a draft billed _TH corrects itself on the next run; a SENT one is never changed and raises "no longer matches"', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    await profile(agent, 's1', planManaged('Sam Sent', 1));
    const draftMdt = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '10:00', location: '', teams: true, booking: { kind: 'mdt' } });
    const sentMdt = await session_(pr, { clientId: 's1', clientName: 'Sam Sent', date: day(1), start: '10:00', location: '', teams: true, booking: { kind: 'mdt' } });
    await run(agent, day(0), day(4));
    // Pretend both were billed under the old rule (_TH, "Telehealth"); one invoice has gone out.
    await db.pool.query(`UPDATE invoice_lines SET item_code = '15_617_0128_1_3_TH', description = 'Telehealth (Occupational Therapy)' WHERE calendar_event_id = ANY($1::uuid[])`, [[draftMdt, sentMdt]]);
    const sent = await invoiceFor(agent, 's1');
    await db.pool.query(`UPDATE invoices SET status = 'SENT', sent_status = 'SENT' WHERE id = $1`, [sent.id]);
    await run(agent, day(0), day(4));
    const [d] = (await linesFor(agent, 'm1')).filter(l => l.component === 'SESSION');
    expect(d.item_code).toBe('15_617_0128_1_3');
    expect(d.description).toMatch(/MDT Meeting \(Occupational Therapy\)$/);
    const { rows: [s] } = await db.pool.query(`SELECT item_code, description FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'SESSION'`, [sentMdt]);
    expect(s).toEqual({ item_code: '15_617_0128_1_3_TH', description: 'Telehealth (Occupational Therapy)' });
    const differs = await openIssues(agent, 'INVOICED_LINE_DIFFERS');
    expect(differs).toHaveLength(1);
    expect(differs[0].message).toMatch(/item code 15_617_0128_1_3_TH → 15_617_0128_1_3/);
  });

  test('a telehealth booking stays a _TH telehealth claim', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), location: '', booking: { kind: 'telehealth' } });
    await run(agent, day(0), day(4));
    const [l] = (await linesFor(agent, 'm1')).filter(x => x.component === 'SESSION');
    expect(l.item_code).toBe('15_617_0128_1_3_TH');
    expect(l.description).toMatch(/Telehealth \(Occupational Therapy\)$/);
  });
});

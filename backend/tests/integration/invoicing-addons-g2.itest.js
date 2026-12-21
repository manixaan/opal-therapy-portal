'use strict';

/**
 * Invoicing add-ons, group 2 (owner, 6–7 Dec 2026):
 *   1. MDT meetings are never telehealth; session lines name the booked type.
 *   2. MMM zone = the lower of the therapist's work-location zone that day and
 *      the client's zone, for every activity ("Charge at" still wins).
 *   3. Online = no travel: an online session with an address is not a stop.
 *   4. Travel frozen once its day has passed (migration 116).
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
const MAPS = { down: false };   // fix12 G2-3: the route lookup finds nothing
function route(o, d, minutes, km) { ROUTES.set(`${o}>${d}`, { minutes, km }); }
setMapsProvider({
  async geocode(address) { const m = /Zone MM(\d)/.exec(address); return m ? { ...zonePoint(Number(m[1])), precise: true, provider: 'test' } : null; },
  async route(o, d) { if (MAPS.down) return null; const hit = ROUTES.get(`${o}>${d}`); return hit ? { ...hit, provider: 'test_routes' } : { minutes: 10, km: 8, provider: 'test_routes' }; },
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
const ADULT_DOB = '1980-01-01';
const planManaged = (name, zone) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM${zone}`,
  dateOfBirth: ADULT_DOB });   // early intervention by age (7 Dec 2026): an adult bills the standard codes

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
beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); ROUTES.clear(); MAPS.down = false; });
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

async function block(user, { date, start = '14:00', minutes = 60, booking, eventType = 'admin', seconds = 3600 }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, organisation_id, custom_metadata)
     VALUES ($1,$2,$3,$4,'',$5,'confirmed',$6,$7) RETURNING id`,
    [user.id, booking.kind, s, e, eventType, user.organisation_id, JSON.stringify({ booking })]);
  if (booking.group === 'nf2f') {
    await db.pool.query(`INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, accumulated_seconds, limit_seconds)
                         VALUES ($1,$2,$3,'STOPPED',$4,$4)`, [r.id, user.organisation_id, user.id, seconds]);
  }
  return r.id;
}
const nf2f = (kind, clientId, clientName) => ({ kind, group: 'nf2f', clientId, clientName, clients: [{ clientId, clientName }] });
const report = (kind, clientId, clientName) => ({ kind, group: 'report', clientId, clientName });
const nfLine = (lines, eventId) => lines.find(l => l.component === 'NF2F' && l.calendar_event_id === eventId);

describe('2. MMM zone = the lower of the therapist\'s day work location and the client, for every activity', () => {
  test('therapist working in Kununurra: a Perth client is MM1, a Kununurra client is MM7 (case noting, case management, emails, reports)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)], { perDay: { [day(0)]: 'kun' } });
    await profile(agent, 'p1', planManaged('Perth Pat', 1));
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    const cnP = await block(pr, { date: day(0), start: '09:00', booking: nf2f('case-noting', 'p1', 'Perth Pat') });
    const cnK = await block(pr, { date: day(0), start: '10:00', booking: nf2f('case-noting', 'k7', 'Kai Kununurra') });
    const cmK = await block(pr, { date: day(0), start: '11:00', booking: nf2f('case-management', 'k7', 'Kai Kununurra') });
    const emK = await block(pr, { date: day(0), start: '12:00', booking: nf2f('emails', 'k7', 'Kai Kununurra') });
    const rpK = await block(pr, { date: day(0), start: '13:00', booking: report('progress-report', 'k7', 'Kai Kununurra'), eventType: 'report' });
    await run(agent, day(0), day(4));
    const p = await linesFor(agent, 'p1'), k = await linesFor(agent, 'k7');
    expect(Number(nfLine(p, cnP).mmm_zone)).toBe(1);
    for (const id of [cnK, cmK, emK, rpK]) expect(Number(nfLine(k, id).mmm_zone)).toBe(7);
    // The zone's source is on the line's calculation snapshot.
    const calc = nfLine(k, cnK).calculation;
    expect(calc.mmmSource).toMatchObject({ zone: 7, clientZone: 7, workingFromZone: 7, workingFromSource: "the day's work location" });
    expect(nfLine(p, cnP).calculation.mmmSource).toMatchObject({ zone: 1, clientZone: 1, workingFromZone: 7 });
    expect(nfLine(k, rpK).item_code).toBe('15_617_0128_1_3_RR');
  });

  test('therapist in Perth with a Kununurra client: MM1, and no client address is needed', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    await profile(agent, 'nz', { ...planManaged('No Zone', 1), serviceAddress: null });
    const a = await block(pr, { date: day(0), start: '09:00', booking: nf2f('case-management', 'k7', 'Kai Kununurra') });
    const b = await block(pr, { date: day(0), start: '10:00', booking: nf2f('case-noting', 'nz', 'No Zone') });
    await run(agent, day(0), day(4));
    expect(Number(nfLine(await linesFor(agent, 'k7'), a).mmm_zone)).toBe(1);
    expect(Number(nfLine(await linesFor(agent, 'nz'), b).mmm_zone)).toBe(1);
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
  });

  test('working remotely with a client of unknown zone: held and asked, never guessed', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)], { perDay: { [day(0)]: 'kun' } });
    await profile(agent, 'nz', { ...planManaged('No Zone', 1), serviceAddress: null });
    await block(pr, { date: day(0), booking: nf2f('emails', 'nz', 'No Zone') });
    await run(agent, day(0), day(4));
    expect((await linesFor(agent, 'nz')).filter(l => l.component === 'NF2F')).toHaveLength(0);
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(1);
  });

  test('in-person sessions in a remote town raise the day: case noting that day for a remote client is priced there', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);   // dropdown still says Perth
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    await session_(pr, { clientId: 'k7', clientName: 'Kai Kununurra', date: day(0), start: '09:00', location: '5 Ivanhoe Rd, Kununurra WA 6743' });
    const cn = await block(pr, { date: day(0), start: '13:00', booking: nf2f('case-noting', 'k7', 'Kai Kununurra') });
    await run(agent, day(0), day(4));
    const l = nfLine(await linesFor(agent, 'k7'), cn);
    expect(Number(l.mmm_zone)).toBe(7);
    expect(l.calculation.mmmSource.workingFromSource).toBe('in-person sessions that day');
  });

  test('"Charge at" set on a block still wins', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    const cn = await block(pr, { date: day(0), booking: nf2f('case-noting', 'k7', 'Kai Kununurra') });
    await db.pool.query(`INSERT INTO calendar_event_mmm (event_id, organisation_id, mmm_zone, source) VALUES ($1, $2, 6, 'OWNER')`, [cn, org.id]);
    await run(agent, day(0), day(4));
    const l = nfLine(await linesFor(agent, 'k7'), cn);
    expect(Number(l.mmm_zone)).toBe(6);
    expect(l.calculation.mmmSource).toMatchObject({ zone: 6, source: 'set by owner' });
  });
});

const CTM = require('../../billing/calendar-travel-minutes');
const W1 = '12 Smith St, Willetton WA 6155', W2 = '5 Main St, Joondalup WA 6027', W3 = '9 Beach Rd, Scarborough WA 6019';
const BASE_PERTH = '1 Hay St, Perth WA 6000';
async function perthPractitioner(orgId, dates) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name: 'Fran Frozen' });
  const schedule = {};
  for (const d of dates) { const wk = DR.weekKeyForDate(d); schedule[wk] = schedule[wk] || {}; schedule[wk][DR.dayKeyForDate(d)] = 'home-1'; }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: BASE_PERTH }] }), JSON.stringify(schedule)]);
  return u;
}
const travelMinutesOn = lines => lines.filter(l => l.component === 'TRAVEL_LABOUR').reduce((a, l) => a + Number(l.duration_minutes || 0), 0);
async function storedLegs(userId, date) {
  const { rows } = await db.pool.query(
    `SELECT origin, destination, minutes, source FROM calendar_travel_legs WHERE user_id = $1 AND local_date = $2 ORDER BY origin, destination`, [userId, date]);
  return rows.map(r => ({ ...r, minutes: Number(r.minutes) }));
}

describe('3. online = no travel: an online session that keeps an address is not a stop in billing', () => {
  test('the day route runs straight from the visit before to the visit after', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await perthPractitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    await profile(agent, 'o1', planManaged('Olly Online', 1));
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '09:00', location: W1 });
    const on = await session_(pr, { clientId: 'o1', clientName: 'Olly Online', date: day(0), start: '10:30', location: W3, travel: { online: true } });
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '13:00', location: W2 });
    await run(agent, day(0), day(4));
    expect((await linesFor(agent, 'o1')).filter(l => /^TRAVEL/.test(l.component))).toHaveLength(0);
    const [alloc] = (await linesFor(agent, 'm1')).filter(l => l.component === 'TRAVEL_LABOUR');
    const legs = alloc.calculation.legs.map(l => l.id);
    expect(legs.some(id => id.includes(on))).toBe(false);
    expect(legs.filter(id => id.startsWith('between:'))).toHaveLength(1);
  });
});

describe('4. travel frozen once its day has passed', () => {
  test('a past day priced from the route lookup is frozen: a later lookup change never re-prices it, and the calendar reads the same minutes', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent, user: owner } = await login(app, 'owner', org.id);
    const pr = await perthPractitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '09:00', location: W1 });
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '11:00', location: W2 });
    route(BASE_PERTH, W1, 20, 15); route(W1, W2, 35, 30); route(W2, BASE_PERTH, 30, 28);
    await run(agent, day(0), day(4));
    const before = travelMinutesOn(await linesFor(agent, 'm1'));
    expect(before).toBeGreaterThan(0);
    const frozen = await storedLegs(pr.id, day(0));
    expect(frozen.map(l => [l.minutes, l.source])).toEqual(expect.arrayContaining([[20, 'invoicing'], [35, 'invoicing'], [30, 'invoicing']]));
    const { rows: audit } = await db.pool.query(`SELECT actor_user_id FROM billing_audit_events WHERE action = 'travel.day_frozen' AND entity_id = $1`, [`${pr.id}|${day(0)}`]);
    expect(audit).toHaveLength(1);
    expect(audit[0].actor_user_id).toBe(owner.id);
    // Google now says otherwise and the cached lookup is refreshed: nothing changes.
    route(BASE_PERTH, W1, 50, 15); route(W1, W2, 80, 30); route(W2, BASE_PERTH, 70, 28);
    await db.pool.query(`DELETE FROM travel_route_facts`);
    await run(agent, day(0), day(4));
    expect(travelMinutesOn(await linesFor(agent, 'm1'))).toBe(before);
    expect(await storedLegs(pr.id, day(0))).toEqual(frozen);
    // A redraw sending live minutes for the past day is kept out.
    const evs = (await db.pool.query(`SELECT id FROM events WHERE user_id = $1 ORDER BY start_time`, [pr.id])).rows.map(r => r.id);
    const r = await CTM.recordDays(db.pool, pr.id, [{ date: day(0), legs: [
      { origin: BASE_PERTH, destination: W1, minutes: 50, ownerEventId: evs[0], side: 'before' }] }]);
    // Kept — with the server's frozen legs, which the calendar adopts (fix12 G2-2).
    expect(r.body.results[0].body).toMatchObject({ kept: true, reason: 'past' });
    expect(r.body.results[0].body.legs.map(l => l.minutes).sort()).toEqual(frozen.map(l => l.minutes).sort());
    // What the calendar reads for the past day is exactly the frozen set.
    const shown = await CTM.loadFrozen(db.pool, pr.id, day(0), day(0));
    expect(shown[day(0)].map(l => l.minutes).sort()).toEqual(frozen.map(l => l.minutes).sort());
  });

  test('an edit to a past day recomputes it once: legs that still apply keep their minutes, only the changed stop is new — audited', async () => {
    const org = await seedOrganisation();
    const pr = await perthPractitioner(org.id, [day(1)]);
    const a = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(1), start: '09:00', location: W1 });
    const b = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(1), start: '11:00', location: W2 });
    const leg = (o, d, m, owner, side) => ({ origin: o, destination: d, minutes: m, ownerEventId: owner, side });
    await CTM.recordDays(db.pool, pr.id, [{ date: day(1), legs: [leg(BASE_PERTH, W1, 21, a, 'before'), leg(W1, W2, 36, b, 'before'), leg(W2, BASE_PERTH, 31, b, 'after')] }]);
    // Later, the second visit moves to Scarborough; the calendar redraws with different traffic.
    await new Promise(r => setTimeout(r, 20));
    await db.pool.query(`UPDATE events SET location = $2, updated_at = NOW() WHERE id = $1`, [b, W3]);
    const r = await CTM.recordDays(db.pool, pr.id, [{ date: day(1), legs: [leg(BASE_PERTH, W1, 44, a, 'before'), leg(W1, W3, 27, b, 'before'), leg(W3, BASE_PERTH, 33, b, 'after')] }]);
    expect(r.body.results[0].body).toEqual({ recorded: 3 });
    const now = await storedLegs(pr.id, day(1));
    const m = Object.fromEntries(now.map(l => [`${l.origin}>${l.destination}`, l.minutes]));
    expect(m[`${BASE_PERTH}>${W1}`]).toBe(21);          // still applies: frozen minutes kept
    expect(m[`${W1}>${W3}`]).toBe(27);                  // changed stop: new
    expect(m[`${W3}>${BASE_PERTH}`]).toBe(33);
    expect(m[`${W1}>${W2}`]).toBeUndefined();
    const { rows: [au] } = await db.pool.query(`SELECT before_state, after_state FROM billing_audit_events WHERE action = 'travel.frozen_day_recomputed'`);
    expect(au.after_state).toMatchObject({ keptLegs: 1, newLegs: 2 });
    expect(au.before_state.legs).toHaveLength(3);
    // Sent again with no further edit: kept, no second recompute.
    const again = await CTM.recordDays(db.pool, pr.id, [{ date: day(1), legs: [leg(BASE_PERTH, W1, 60, a, 'before'), leg(W1, W3, 60, b, 'before'), leg(W3, BASE_PERTH, 60, b, 'after')] }]);
    expect(again.body.results[0].body).toMatchObject({ kept: true, reason: 'past' });
    expect(again.body.results[0].body.legs.map(l => l.minutes).sort()).toEqual([21, 27, 33]);
    expect((await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'travel.frozen_day_recomputed'`)).rows).toHaveLength(1);
  });

  test('fix12 G2-3: kilometres are frozen with the minutes — a changed or missing route lookup never moves a past day', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await perthPractitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    const a = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '09:00', location: W1 });
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(0), start: '10:15', location: W2 });
    // The calendar recorded the first leg (minutes only) while the day was live.
    await db.pool.query(
      `INSERT INTO calendar_travel_legs (user_id, local_date, origin_canon, destination_canon, origin, destination, minutes, owner_event_id, side)
       VALUES ($1, $2, $3, $4, $5, $6, 22, $7, 'before')`, [pr.id, day(0), require('../../billing/route-facts').canonAddr(BASE_PERTH), require('../../billing/route-facts').canonAddr(W1), BASE_PERTH, W1, a]);
    route(BASE_PERTH, W1, 20, 15); route(W1, W2, 35, 30); route(W2, BASE_PERTH, 30, 28);
    await run(agent, day(0), day(4));
    const km = async () => (await db.pool.query(
      `SELECT origin, km::float AS km, minutes FROM calendar_travel_legs WHERE user_id = $1 AND local_date = $2 ORDER BY origin`, [pr.id, day(0)])).rows;
    const stored = await km();
    expect(Object.fromEntries(stored.map(r => [r.origin, [r.minutes, r.km]]))).toEqual({
      [BASE_PERTH]: [22, 15], [W1]: [35, 30], [W2]: [30, 28] });   // the calendar's leg kept its minutes and took its km
    const legKm = lines => lines.filter(l => l.component === 'TRAVEL_LABOUR').flatMap(l => (l.calculation.legs || []).map(x => Number(x.km))).sort();
    const linesBefore = await linesFor(agent, 'm1');
    const kmBefore = legKm(linesBefore), minBefore = travelMinutesOn(linesBefore);
    expect(kmBefore).toEqual([15, 28, 30]);
    // Google now gives other distances: the past day keeps its km.
    route(BASE_PERTH, W1, 20, 40); route(W1, W2, 35, 70); route(W2, BASE_PERTH, 30, 60);
    await db.pool.query(`DELETE FROM travel_route_facts`);
    await run(agent, day(0), day(4));
    expect(legKm(await linesFor(agent, 'm1'))).toEqual(kmBefore);
    expect(await km()).toEqual(stored);
    // The route lookup finds nothing at all now: the frozen legs are billed, never "no travel".
    MAPS.down = true;
    await db.pool.query(`DELETE FROM travel_route_facts`);
    await run(agent, day(0), day(4));
    const linesDown = await linesFor(agent, 'm1');
    expect(travelMinutesOn(linesDown)).toBe(minBefore);
    expect(legKm(linesDown)).toEqual(kmBefore);
    expect(await openIssues(agent, 'TRAVEL_DAY_UNPRICED')).toHaveLength(0);
  });

  test('fix12 G2-3: a past day with no route and no frozen travel is held and asked, never priced as no travel', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await perthPractitioner(org.id, [day(2)]);
    await profile(agent, 'm1', planManaged('Mia Metro', 1));
    await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: day(2), start: '09:00', location: W1 });
    MAPS.down = true;
    await run(agent, day(0), day(4));
    const items = await openIssues(agent, 'TRAVEL_DAY_UNPRICED');
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]).toMatchObject({ severity: 'BLOCKING' });
    expect(items[0].fix_target).toMatchObject({ kind: 'route' });
    const inv = await invoiceFor(agent, 'm1');
    expect(inv.display_status).toBe('NEEDS_ATTENTION');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);
    // Once the route is found the day is priced and the item closes.
    MAPS.down = false;
    await db.pool.query(`DELETE FROM travel_route_facts`);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'TRAVEL_DAY_UNPRICED')).toHaveLength(0);
    expect(travelMinutesOn(await linesFor(agent, 'm1'))).toBeGreaterThan(0);
  });

  test('today stays live: each redraw replaces the day\'s minutes, and invoicing freezes nothing for it', async () => {
    const org = await seedOrganisation();
    const today = CTM.perthDate(new Date());
    const pr = await perthPractitioner(org.id, [today]);
    const a = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: today, start: '09:00', location: W1 });
    const leg = m => ({ origin: BASE_PERTH, destination: W1, minutes: m, ownerEventId: a, side: 'before' });
    // Before the drive arrives (12 Dec 2026: a leg freezes on arrival, not at midnight).
    const early = new Date(`${today}T00:30:00+08:00`);
    await CTM.recordDays(db.pool, pr.id, [{ date: today, legs: [leg(20)] }], early);
    await CTM.recordDays(db.pool, pr.id, [{ date: today, legs: [leg(26)] }], early);
    expect((await storedLegs(pr.id, today)).map(l => l.minutes)).toEqual([26]);
    expect(await CTM.freezeLegs(db.pool, pr.id, today, [leg(40)], early)).toBe(0);
    expect(await CTM.loadFrozen(db.pool, pr.id, today, today, early)).toEqual({});
  });

  test('today: a drive already arrived keeps its minutes; drives still ahead stay live (owner, 12 Dec 2026)', async () => {
    const org = await seedOrganisation();
    const today = CTM.perthDate(new Date());
    const pr = await perthPractitioner(org.id, [today]);
    const a = await session_(pr, { clientId: 'm1', clientName: 'Mia Metro', date: today, start: '09:00', location: W1 });
    const b = await session_(pr, { clientId: 'm2', clientName: 'Max Metro', date: today, start: '15:00', location: W2 });
    const legs = (m1, m2, m3) => [
      { origin: BASE_PERTH, destination: W1, minutes: m1, ownerEventId: a, side: 'before' },   // arrives 09:00
      { origin: W1, destination: W2, minutes: m2, ownerEventId: b, side: 'before' },           // arrives 15:00
      { origin: W2, destination: BASE_PERTH, minutes: m3, ownerEventId: b, side: 'after' },    // arrives 16:00 + drive
    ];
    const noon = new Date(`${today}T12:00:00+08:00`);
    await CTM.recordDays(db.pool, pr.id, [{ date: today, legs: legs(20, 30, 40) }], noon);
    const r = await CTM.recordDays(db.pool, pr.id, [{ date: today, legs: legs(26, 36, 46) }], noon);
    expect(r.body.results[0]).toMatchObject({ status: 200, body: { recorded: 3, arrived: 1 } });
    const byDest = Object.fromEntries((await storedLegs(pr.id, today)).map(l => [l.destination, l.minutes]));
    expect(byDest).toEqual({ [W1]: 20, [W2]: 36, [BASE_PERTH]: 46 });
    // The calendar is told only the arrived drive.
    expect(await CTM.loadFrozen(db.pool, pr.id, today, today, noon)).toEqual({
      [today]: [expect.objectContaining({ origin: BASE_PERTH, destination: W1, minutes: 20 })] });
    // Late in the evening every drive has arrived: all hold.
    const late = new Date(`${today}T23:00:00+08:00`);
    await CTM.recordDays(db.pool, pr.id, [{ date: today, legs: legs(50, 50, 50) }], late);
    expect((await storedLegs(pr.id, today)).map(l => l.minutes).sort()).toEqual([20, 36, 46]);
    // The stop moved into the evening: its drive has not arrived any more, so it is live again.
    await db.pool.query(`UPDATE events SET start_time = start_time + INTERVAL '6 hours', end_time = end_time + INTERVAL '6 hours' WHERE id = $1`, [b]);
    await CTM.recordDays(db.pool, pr.id, [{ date: today, legs: legs(50, 41, 42) }], new Date(`${today}T19:00:00+08:00`));
    const after = Object.fromEntries((await storedLegs(pr.id, today)).map(l => [l.destination, l.minutes]));
    expect(after).toEqual({ [W1]: 20, [W2]: 41, [BASE_PERTH]: 42 });
  });
});

describe('master — zone rule follow-ups (G2-1, G2-2, G2-4, G2-7)', () => {
  const HOSPITAL = 'Kununurra Hospital';   // a real place, not a WA suburb or postcode the MMM lookup knows
  async function withBases(orgId, perDay) {
    const u = await seedUser({ role: 'therapist', organisation_id: orgId, name: 'Pat Practitioner' });
    const schedule = {};
    for (const [d, key] of Object.entries(perDay)) { const wk = DR.weekKeyForDate(d); schedule[wk] = schedule[wk] || {}; schedule[wk][DR.dayKeyForDate(d)] = key; }
    await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
      [u.id, JSON.stringify({ homes: [
        { id: 'home-1', label: 'Home', kind: 'local', addr: PERTH_BASE },
        { id: 'kun', label: 'Kununurra', kind: 'local', addr: KUNUNURRA_BASE },
        { id: 'hosp', label: 'Hospital', kind: 'local', addr: HOSPITAL },
      ] }), JSON.stringify(schedule)]);
    return u;
  }
  const waitFor = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t > ms) return v; await new Promise(r => setTimeout(r, 150)); } };

  test('G2-1: a work location not in the MMM data holds remote work and asks its zone — never priced as metro; the answer prices it', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await withBases(org.id, { [day(0)]: 'hosp' });
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    await profile(agent, 'p1', planManaged('Perth Pat', 1));
    const cm = await block(pr, { date: day(0), start: '09:00', booking: nf2f('case-management', 'k7', 'Kai Kununurra') });
    const tele = await session_(pr, { clientId: 'k7', clientName: 'Kai Kununurra', date: day(0), start: '11:00', booking: { kind: 'telehealth', clientId: 'k7' }, teams: true });
    const cmP = await block(pr, { date: day(0), start: '13:00', booking: nf2f('case-management', 'p1', 'Perth Pat') });
    await run(agent, day(0), day(4));
    const k = await linesFor(agent, 'k7');
    expect(nfLine(k, cm)).toBeUndefined();
    expect(k.find(l => l.calendar_event_id === tele && l.component === 'SESSION')).toBeUndefined();
    // A Perth (MM1) client is MM1 whatever the day's zone is: nothing to ask.
    expect(Number(nfLine(await linesFor(agent, 'p1'), cmP).mmm_zone)).toBe(1);
    const items = await openIssues(agent, 'WORK_LOCATION_MMM_UNKNOWN');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ client_id: 'k7', severity: 'BLOCKING' });
    expect(items[0].fix_target).toMatchObject({ kind: 'work_location', address: HOSPITAL });
    // The owner says the zone: remembered for the address, audited, the day priced again.
    const fix = await agent.post(`/api/invoicing/issues/${items[0].id}/quick-fix`).send({ zone: 7 });
    expect(fix.status).toBe(202);
    const priced = await waitFor(async () => nfLine(await linesFor(agent, 'k7'), cm));
    expect(Number(priced.mmm_zone)).toBe(7);
    expect(priced.calculation.mmmSource).toMatchObject({ workingFromZone: 7, workingFromSource: "the day's work location" });
    expect(await openIssues(agent, 'WORK_LOCATION_MMM_UNKNOWN')).toHaveLength(0);
    const { rows: [a] } = await db.pool.query(`SELECT after_state FROM billing_audit_events WHERE action = 'billing.work_location_zone_set'`);
    expect(a.after_state).toMatchObject({ address: HOSPITAL, zone: 7 });
    expect((await agent.post(`/api/invoicing/issues/${items[0].id}/quick-fix`).send({ zone: 9 })).status).toBe(400);
  });

  test('G2-2: the client-zone question of a remote day is that day\'s — a run of a metro day never closes it, and it holds the share priced before', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await withBases(org.id, { [day(0)]: 'home-1', [day(1)]: 'home-1' });
    await profile(agent, 'nz', { ...planManaged('No Zone', 1), serviceAddress: null });
    const d0 = await block(pr, { date: day(0), start: '09:00', booking: nf2f('emails', 'nz', 'No Zone') });
    const d1 = await block(pr, { date: day(1), start: '09:00', booking: nf2f('resource-prep', 'nz', 'No Zone') });
    await run(agent, day(0), day(4));
    expect(Number(nfLine(await linesFor(agent, 'nz'), d0).mmm_zone)).toBe(1);   // drafted while day 0 was metro
    // Day 0 turns out to have been worked from Kununurra.
    const sched = (await db.pool.query(`SELECT work_location_schedule AS s FROM users WHERE id = $1`, [pr.id])).rows[0].s;
    sched[DR.weekKeyForDate(day(0))][DR.dayKeyForDate(day(0))] = 'kun';
    await db.pool.query(`UPDATE users SET work_location_schedule = $2 WHERE id = $1`, [pr.id, JSON.stringify(sched)]);
    await run(agent, day(0), day(0));
    let items = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(items.map(i => [i.client_id, String(i.service_date).slice(0, 10) === day(0) || i.service_date === day(0)])).toEqual([['nz', true]]);
    // A run of the metro day (where no zone is needed) leaves it open.
    await run(agent, day(1), day(1));
    items = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(items).toHaveLength(1);
    expect(Number(nfLine(await linesFor(agent, 'nz'), d1).mmm_zone)).toBe(1);
    // The share priced before is held: the draft cannot be finalised with the stale MM1 line.
    const inv = await invoiceFor(agent, 'nz');
    const d = (await agent.get(`/api/invoicing/invoices/${inv.id}`)).body;
    expect(d.invoice.display_status).toBe('NEEDS_ATTENTION');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);
  });

  test('G2-4: a charged cancellation in a remote town does not raise where the therapist worked', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);   // Perth base
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    await profile(agent, 'b6', planManaged('Bo Broome', 6));
    const cx = await session_(pr, { clientId: 'k7', clientName: 'Kai Kununurra', date: day(0), start: '09:00', location: '5 Ivanhoe Rd, Kununurra WA 6743' });
    await db.pool.query(`UPDATE events SET status = 'cancelled', custom_metadata = custom_metadata || '{"cancellation":{"charge":true}}'::jsonb WHERE id = $1`, [cx]);
    const em = await block(pr, { date: day(0), start: '13:00', minutes: 30, seconds: 1800, booking: nf2f('emails', 'b6', 'Bo Broome') });
    await run(agent, day(0), day(4));
    expect((await linesFor(agent, 'k7')).find(l => l.calendar_event_id === cx).item_code).toMatch(/_CA$/);
    const l = nfLine(await linesFor(agent, 'b6'), em);
    expect(Number(l.mmm_zone)).toBe(1);
    expect(l.calculation.mmmSource.workingFromSource).not.toBe('in-person sessions that day');
  });

  test('G2-7: an online session for a metro client while working remotely says the client\'s zone is the lower', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)], { perDay: { [day(0)]: 'kun' } });
    await profile(agent, 'p1', planManaged('Perth Pat', 1));
    await profile(agent, 'k7', planManaged('Kai Kununurra', 7));
    const t1 = await session_(pr, { clientId: 'p1', clientName: 'Perth Pat', date: day(0), start: '09:00', booking: { kind: 'telehealth', clientId: 'p1' }, teams: true });
    const t7 = await session_(pr, { clientId: 'k7', clientName: 'Kai Kununurra', date: day(0), start: '11:00', booking: { kind: 'telehealth', clientId: 'k7' }, teams: true });
    await run(agent, day(0), day(4));
    const s1 = (await linesFor(agent, 'p1')).find(l => l.calendar_event_id === t1 && l.component === 'SESSION');
    expect(s1.calculation.mmmSource).toMatchObject({ zone: 1, clientZone: 1, workingFromZone: 7 });
    expect(s1.calculation.mmmSource.source).toMatch(/the client's zone \(MM1\), the lower of the two/);
    const s7 = (await linesFor(agent, 'k7')).find(l => l.calendar_event_id === t7 && l.component === 'SESSION');
    expect(s7.calculation.mmmSource.source).toBe("online while working in the client's region");
  });
});

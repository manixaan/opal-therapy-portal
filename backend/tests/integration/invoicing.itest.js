'use strict';

/**
 * Invoicing — end to end over real Postgres (migration 071).
 *
 * Calendar events → eligibility → billing profile / MMM (synthetic official-
 * shaped dataset) → rate card → session + travel lines → grouped drafts →
 * finalise / PDF / pay / void & reissue, plus trips. Google is replaced by a
 * deterministic maps provider; nothing leaves the process.
 *
 * Acceptance scenarios A–L from the specification are labelled in the tests.
 */

// Email: a fake transport so sending is observable and nothing leaves the process.
const MAIL = { sent: [], fail: false, configured: true };
jest.mock('../../email', () => {
  const actual = jest.requireActual('../../email');
  return { ...actual,
    isEmailConfigured: () => MAIL.configured,
    sendTemplated: async (m) => { if (MAIL.fail) { const e = new Error('boom'); e.status = 503; throw e; } MAIL.sent.push(m); return { messageId: 'm' + MAIL.sent.length }; },
  };
});
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const { setMapsProvider } = require('../../billing/maps-adapter');
const DR = require('../../billing/day-route');
// Splose is not part of these scenarios (invoicing-splose.itest.js covers it): disconnected, so nothing leaves the process.
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });

const PASSWORD = 'InvPass1!';

// ── Synthetic MMM dataset: zone k is the square lng [100+2k, 101+2k], lat [-20, -19]. ──
const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH', 'synthetic test squares', TRUE) RETURNING id`);
  for (let k = 1; k <= 7; k++) {
    const x0 = 100 + 2 * k, x1 = x0 + 1;
    const coords = Float64Array.from([x0, -20, x0, -19, x1, -19, x1, -20, x0, -20]);
    await db.pool.query(
      `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords)
       VALUES ($1,$2,0,$3,-20,$4,-19,$5)`, [ds.id, k, x0, x1, Buffer.from(coords.buffer)]);
  }
}

// ── Deterministic maps provider ──
const ROUTES = new Map();
function route(o, d, minutes, km) { ROUTES.set(`${o}>${d}`, { minutes, km }); }
const geocodeCalls = [];
const routeCalls = [];
setMapsProvider({
  async geocode(address) {
    geocodeCalls.push(address);
    const m = /Zone MM(\d)/.exec(address);
    if (!m) return null;
    return { ...zonePoint(Number(m[1])), precise: true, provider: 'test' };
  },
  async route(origin, destination) {
    routeCalls.push(`${origin}>${destination}`);
    if (/NOWHERE/.test(origin + destination)) return null;
    const hit = ROUTES.get(`${origin}>${destination}`);
    return hit ? { ...hit, provider: 'test_routes' } : { minutes: 10, km: 8, provider: 'test_routes' };
  },
});

function buildApp() {
  const app = express();
  app.use(bodyParser.json({ limit: '12mb' }));
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../invoicing-routes'));
  return app;
}

async function login(app, role, orgId, extra = {}) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role, organisation_id: orgId, name: extra.name || `${role} user` });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}

// Dates: a Monday–Friday week that finished well before "now".
function perthYmd(d) { return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); }
const now = new Date();
const anchor = new Date(now.getTime() - 21 * 86400000);
const dow = new Date(perthYmd(anchor) + 'T00:00:00Z').getUTCDay();
const MON = new Date(Date.parse(perthYmd(anchor) + 'T00:00:00Z') - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
const day = n => new Date(Date.parse(MON + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();

async function practitioner(orgId, name, baseAddr, dates, { remote = false } = {}) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name });
  const schedule = {};
  for (const d of dates) {
    const wk = DR.weekKeyForDate(d);
    schedule[wk] = schedule[wk] || {};
    schedule[wk][DR.dayKeyForDate(d)] = 'home-1';
  }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: remote ? 'remote' : 'local', addr: baseAddr }] }), JSON.stringify(schedule)]);
  return u;
}

async function event(user, { clientId, clientName, date, start = '09:00', minutes = 60, location, extra = {} }) {
  const startIso = utc(date, start);
  const endIso = new Date(Date.parse(startIso) + minutes * 60000).toISOString();
  const { rows: [e] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, is_teams_meeting)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [user.id, `${clientName || 'Session'}`, startIso, endIso, location ?? `${clientName} home, Perth WA 6000`, extra.eventType || 'therapy',
      extra.status || 'confirmed', clientId, clientName, user.organisation_id, !!extra.teams]);
  return e.id;
}

async function profile(agent, clientId, body) {
  const res = await agent.put(`/api/invoicing/clients/${clientId}`).send(body);
  expect(res.status).toBe(200);
  return res.body;
}
const ADULT_DOB = '1980-01-01';
const planManaged = (name, zone, pm = 'MARS Plan Manager') => ({
  participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: pm, payerEmail: `${pm.split(' ')[0].toLowerCase()}@pm.test`, serviceAddress: `${name} home, Zone MM${zone}`,
  dateOfBirth: ADULT_DOB,   // early intervention by age (7 Dec 2026): an adult bills the standard codes
});

async function invoices(agent, q = '') {
  const res = await agent.get(`/api/invoicing/invoices${q}`);
  expect(res.status).toBe(200);
  return res.body.invoices;
}
async function detail(agent, id) {
  const res = await agent.get(`/api/invoicing/invoices/${id}`);
  // Diagnostic for a rare, unreproduced 404 (seen 3 times, 21 Nov 2026): logs only when it happens.
  if (res.status !== 200) { const { rows } = await db.pool.query('SELECT id, status, organisation_id FROM invoices WHERE id::text = $1', [String(id)]); console.log('DBG404', res.status, JSON.stringify(res.body), id, JSON.stringify(rows)); }
  expect(res.status).toBe(200);
  return res.body;
}
async function run(agent, from, to, practitionerId) {
  const res = await agent.post('/api/invoicing/runs').send({ from, to, practitionerId });
  expect(res.status).toBe(201);
  return res.body.summary;
}
const active = lines => lines.filter(l => l.line_status === 'ACTIVE');
const byComp = (lines, c) => active(lines).filter(l => l.component === c);

beforeAll(async () => { await seedMmmDataset(); });
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  ROUTES.clear(); geocodeCalls.length = 0; routeCalls.length = 0;
});
afterAll(async () => {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH'`);
  await closePool();
});

describe('guards and tenancy', () => {
  test('a practitioner (therapist) is refused even for their own events; unauthenticated is 401', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'therapist', org.id);
    expect((await agent.get('/api/invoicing/invoices')).status).toBe(403);
    expect((await agent.post('/api/invoicing/runs').send({ from: day(0), to: day(4) })).status).toBe(403);
    expect((await request(app).get('/api/invoicing/overview')).status).toBe(401);
    const admin = await login(app, 'admin', org.id);
    expect((await admin.agent.get('/api/invoicing/overview')).status).toBe(403);
  });

  test('an owner of another organisation cannot see or act on an invoice', async () => {
    const app = buildApp();
    const orgA = await seedOrganisation('A'), orgB = await seedOrganisation('B');
    const a = await login(app, 'owner', orgA.id);
    const b = await login(app, 'owner', orgB.id);
    const pr = await practitioner(orgA.id, 'Ann Mary', 'Base St, Zone MM1', [day(0)]);
    await profile(a.agent, 'c1', planManaged('Trevor Sampi', 1));
    await event(pr, { clientId: 'c1', clientName: 'Trevor Sampi', date: day(0) });
    await run(a.agent, day(0), day(4));
    const [inv] = await invoices(a.agent);
    expect((await b.agent.get(`/api/invoicing/invoices/${inv.id}`)).status).toBe(404);
    expect((await b.agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(404);
    expect(await invoices(b.agent)).toHaveLength(0);
    // Org B's run does not see org A's events.
    const s = await run(b.agent, day(0), day(4));
    expect(s.eventsExamined).toBe(0);
  });
});

describe('normal invoicing', () => {
  test('A — Perth MMM1 day: 114 min, 3 clients at different addresses → 30/30/54 (rule book), no km line', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const d = day(0);
    const pr = await practitioner(org.id, 'Ann Mary Mathew', 'Base Rd, Canning Vale', [d]);
    for (const [id, name] of [['c1', 'Trevor Sampi'], ['c2', 'Rosemary Carey'], ['c3', 'Dorothy Cox']]) await profile(agent, id, planManaged(name, 1));
    route('Base Rd, Canning Vale', 'A home, Perth WA 6000', 30, 20);
    route('A home, Perth WA 6000', 'B home, Perth WA 6000', 20, 12);
    route('B home, Perth WA 6000', 'C home, Perth WA 6000', 24, 9.2);
    route('C home, Perth WA 6000', 'Base Rd, Canning Vale', 40, 30);
    // Base is 30 min from each client: a 60-minute gap is too short to go home (30 + 30 + 30), so the day chains.
    route('A home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22); route('Base Rd, Canning Vale', 'B home, Perth WA 6000', 30, 22);
    route('B home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22); route('Base Rd, Canning Vale', 'C home, Perth WA 6000', 30, 22);
    await event(pr, { clientId: 'c1', clientName: 'Trevor Sampi', date: d, start: '09:00', location: 'A home, Perth WA 6000' });
    await event(pr, { clientId: 'c2', clientName: 'Rosemary Carey', date: d, start: '11:00', location: 'B home, Perth WA 6000' });
    await event(pr, { clientId: 'c3', clientName: 'Dorothy Cox', date: d, start: '13:00', location: 'C home, Perth WA 6000' });

    const s = await run(agent, day(0), day(4));
    expect(s).toMatchObject({ invoicesCreated: 3, sessionsIncluded: 3, travelAllocations: 3, itemsNeedAttention: 0 });
    const list = await invoices(agent);
    expect(list).toHaveLength(3);
    const want = { c1: ['30', '48.50', '242.49'], c2: ['30', '48.50', '242.49'], c3: ['54', '87.30', '281.29'] };
    for (const inv of list) {
      expect(inv.invoice_number).toMatch(/^INV-\d+$/);
      const { lines, invoice } = await detail(agent, inv.id);
      const [sess] = byComp(lines, 'SESSION');
      expect(sess).toMatchObject({ unit_price: '193.99', quantity: '1.0000', amount: '193.99', mmm_zone: 1 });
      const [lab] = byComp(lines, 'TRAVEL_LABOUR');
      const [mins, amount, total] = want[inv.client_id];
      expect(lab).toMatchObject({ unit_price: '97.00', amount });
      expect(lab.calculation).toMatchObject({ method: 'ndis_rule_book_2026_11', dayTotalMinutes: 114, clientsInDay: 3, capMinutes: 30,
        claimableMinutes: Number(mins), dayReport: { totalMinutes: 114, billedMinutes: 114, unbilledMinutes: 0 } });
      expect(lab.calculation.legs.find(l => l.kind === 'RETURN')).toMatchObject({ included: true, reason: 'trip_home' });
      // 5 Dec 2026: the travel line's source is the drive itself, timed — the session
      // id stays as the claim key, but no drive is shown at the session's start time.
      expect(lab.calendar_event_id).toBe(sess.calendar_event_id);
      expect(lab.travel_source.legs).toHaveLength(lab.calculation.legs.length);
      expect(lab.travel_source.own.length).toBeGreaterThan(0);
      for (const g of lab.travel_source.own) {
        expect(g.departAt).toBeTruthy(); expect(g.arriveAt).toBeTruthy();
        expect([g.fromEventId, g.toEventId]).toContain(sess.calendar_event_id);
        expect(new Date(g.departAt).getTime()).not.toBe(new Date(sess.event_start).getTime());
        if (g.toEventId === sess.calendar_event_id) expect(new Date(g.arriveAt).getTime()).toBeLessThanOrEqual(new Date(sess.event_start).getTime());
      }
      expect(sess.travel_source).toBeUndefined();
      expect(byComp(lines, 'TRAVEL_KM')).toHaveLength(0);            // rule 13: no km line in any zone
      expect(invoice.total).toBe(total);
      expect(invoice.payer_name).toBe('MARS Plan Manager');
      expect(invoice.status).toBe('DRAFT');
    }
  });

  test('Adjust travel: the day\'s 114 min re-split by hand within the pool and each cap; a re-sync keeps it; outdated → flagged; rule book again on request (4 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const d = day(0);
    const pr = await practitioner(org.id, 'Ann Mary Mathew', 'Base Rd, Canning Vale', [d]);
    for (const [id, name] of [['c1', 'Trevor Sampi'], ['c2', 'Rosemary Carey'], ['c3', 'Dorothy Cox']]) await profile(agent, id, planManaged(name, 1));
    route('Base Rd, Canning Vale', 'A home, Perth WA 6000', 30, 20);
    route('A home, Perth WA 6000', 'B home, Perth WA 6000', 20, 12);
    route('B home, Perth WA 6000', 'C home, Perth WA 6000', 24, 9.2);
    route('C home, Perth WA 6000', 'Base Rd, Canning Vale', 40, 30);
    route('A home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22); route('Base Rd, Canning Vale', 'B home, Perth WA 6000', 30, 22);
    route('B home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22); route('Base Rd, Canning Vale', 'C home, Perth WA 6000', 30, 22);
    await event(pr, { clientId: 'c1', clientName: 'Trevor Sampi', date: d, start: '09:00', location: 'A home, Perth WA 6000' });
    await event(pr, { clientId: 'c2', clientName: 'Rosemary Carey', date: d, start: '11:00', location: 'B home, Perth WA 6000' });
    const e3 = await event(pr, { clientId: 'c3', clientName: 'Dorothy Cox', date: d, start: '13:00', location: 'C home, Perth WA 6000' });
    await run(agent, d, d);
    const travelOf = async () => {
      const out = {};
      for (const inv of await invoices(agent)) for (const l of byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')) out[l.client_id] = [Number(l.duration_minutes), l.amount];
      return out;
    };

    // The day as Adjust travel shows it: 114 min travelled, 114 billable, rule book 30/30/54, each at most 60 (30 each way).
    let day0 = (await agent.get(`/api/invoicing/travel-day?date=${d}`)).body;
    const p = day0.practitioners.find(x => x.userId === pr.id);
    expect(p.events).toHaveLength(3);
    expect(p.travel).toMatchObject({ totalMinutes: 114, poolMinutes: 114, cap: 30 });
    expect(p.travel.clients.map(c => [c.clientId, c.ruleBookMinutes, c.minutes, c.maxMinutes])).toEqual([['c1', 30, 30, 60], ['c2', 30, 30, 60], ['c3', 54, 54, 60]]);
    expect(p.invoices).toHaveLength(3);
    expect(p.invoices.every(i => i.lines.some(l => l.travel))).toBe(true);

    // Limits: more than the day, or more than a client's cap, is refused.
    let r = await agent.put('/api/invoicing/travel-day').send({ date: d, practitionerId: pr.id, clientMinutes: { c1: 60, c2: 60, c3: 0 } });
    expect(r.status).toBe(400); expect(r.body.code).toBe('OVER_DAY_POOL');
    r = await agent.put('/api/invoicing/travel-day').send({ date: d, practitionerId: pr.id, clientMinutes: { c1: 0, c2: 53, c3: 61 } });
    expect(r.status).toBe(400); expect(r.body.code).toBe('OVER_CLIENT_CAP');

    // Rosemary's funding is low: move her travel to Trevor. Applied at once, priced from exact minutes.
    r = await agent.put('/api/invoicing/travel-day').send({ date: d, practitionerId: pr.id, clientMinutes: { c1: 60, c2: 0, c3: 54 }, reason: 'Rosemary is low on funding' });
    expect(r.status).toBe(200);
    expect(r.body.practitioners[0].adjustment).toMatchObject({ clientMinutes: { c1: 60, c2: 0, c3: 54 }, reason: 'Rosemary is low on funding' });
    expect(await travelOf()).toEqual({ c1: [60, '97.00'], c3: [54, '87.30'] });   // no travel line for Rosemary
    // A re-sync never puts the rule book's split back.
    await run(agent, d, d);
    expect(await travelOf()).toEqual({ c1: [60, '97.00'], c3: [54, '87.30'] });
    const { rows: [aud] } = await db.pool.query(`SELECT reason FROM billing_audit_events WHERE action = 'invoice.travel_adjusted'`);
    expect(aud.reason).toBe('Rosemary is low on funding');
    // Guarded like the rest of invoicing.
    const ther = await login(app, 'therapist', org.id);
    expect((await ther.agent.get(`/api/invoicing/travel-day?date=${d}`)).status).toBe(403);

    // The day changes (Dorothy's visit is deleted): the split no longer fits → rule book, flagged.
    await db.pool.query(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [e3]);
    await run(agent, d, d);
    const issues = (await agent.get('/api/invoicing/issues')).body.issues.filter(i => i.issue_type === 'TRAVEL_SPLIT_OUTDATED');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/clients seen that day have changed/);
    // Back to the rule book on request: the saved split is gone and the item clears on that run.
    await db.pool.query(`UPDATE events SET is_deleted = FALSE WHERE id = $1`, [e3]);
    r = await agent.delete(`/api/invoicing/travel-day?date=${d}&practitionerId=${pr.id}`);
    expect(r.status).toBe(200);
    expect(r.body.practitioners[0].adjustment).toBeNull();
    expect(await travelOf()).toEqual({ c1: [30, '48.50'], c2: [30, '48.50'], c3: [54, '87.30'] });
    expect((await agent.get('/api/invoicing/issues')).body.issues.filter(i => i.issue_type === 'TRAVEL_SPLIT_OUTDATED')).toHaveLength(0);
  });

  // 19 Nov 2026: a trip home in between is billed only when chosen (travel.next 'home'), as the calendar draws it.
  test('travel bills the minutes the calendar recorded, not the route lookup; a past day stays as first recorded', async () => {
    const CTM = require('../../billing/calendar-travel-minutes');
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const d = day(1);
    const pr = await practitioner(org.id, 'Cal Minutes', 'Cal Base Rd, Perth WA 6000', [d]);
    await profile(agent, 'cm1', planManaged('Calendar Client', 1));
    route('Cal Base Rd, Perth WA 6000', 'CM home, Perth WA 6000', 18, 11);
    const ev = await event(pr, { clientId: 'cm1', clientName: 'Calendar Client', date: d, start: '10:00', location: 'CM home, Perth WA 6000' });

    // The calendar recorded 25 min (traffic) for the day. The invoice bills it.
    // (A past day priced before the calendar recorded it is frozen at the lookup
    // instead — owner, 6 Dec 2026; invoicing-addons-g2.itest.js covers that.)
    const leg = { origin: 'Cal Base Rd, Perth WA 6000', destination: 'CM home, Perth WA 6000', minutes: 25, ownerEventId: ev, side: 'before' };
    const rec = await CTM.recordDays(db.pool, pr.id, [{ date: d, legs: [leg] }]);
    expect(rec.body.results[0]).toMatchObject({ status: 200, body: { recorded: 1 } });
    await run(agent, d, d);
    const iss = (await agent.get('/api/invoicing/issues')).body.issues || [];
    expect(iss.some((i) => i.issue_type === 'TRAVEL_MINUTES_NOT_FROM_CALENDAR')).toBe(false);
    let [inv] = await invoices(agent);
    let lab = byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')[0];
    expect(lab.quantity).toBe('0.5833');                                 // 25 + 10 = 35 > 30: 30 + return 5
    expect(lab.amount).toBe('56.58');   // 35/60 × $97.00 = 56.5833, exact time

    // A later redraw of the past day with other minutes is not taken.
    const again = await CTM.recordDays(db.pool, pr.id, [{ date: d, legs: [{ ...leg, minutes: 40 }] }]);
    expect(again.body.results[0].body).toMatchObject({ kept: true, reason: 'past' });
    // Someone else's event is refused.
    const other = await practitioner(org.id, 'Other', 'X Rd, Perth WA 6000', [d]);
    const bad = await CTM.recordDays(db.pool, other.id, [{ date: day(2), legs: [{ ...leg, ownerEventId: ev }] }]);
    expect(bad.body.results[0].status).toBe(409);
  });

  test('a long gap with Via home chosen is billed as the direct drive (rule book: client-to-client only)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ returnTravelPayable: true });
    const d = day(1);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [d]);
    await profile(agent, 'm1', planManaged('Morning Client', 1));
    await profile(agent, 'a1', planManaged('Afternoon Client', 1));
    route('Base, Perth WA 6000', 'M home, Perth WA 6000', 15, 10); route('M home, Perth WA 6000', 'Base, Perth WA 6000', 15, 10);
    route('Base, Perth WA 6000', 'A home, Perth WA 6000', 20, 14); route('A home, Perth WA 6000', 'Base, Perth WA 6000', 20, 14); route('M home, Perth WA 6000', 'A home, Perth WA 6000', 25, 18);
    const m = await event(pr, { clientId: 'm1', clientName: 'Morning Client', date: d, start: '09:00', location: 'M home, Perth WA 6000' });
    await event(pr, { clientId: 'a1', clientName: 'Afternoon Client', date: d, start: '14:00', location: 'A home, Perth WA 6000' }); // 4 h gap
    await db.pool.query(`UPDATE events SET custom_metadata = '{"travel":{"next":"home"}}'::jsonb WHERE id = $1`, [m]);
    await run(agent, d, d);
    for (const inv of await invoices(agent)) {
      const lab = byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')[0];
      expect(lab.calculation.legs.filter(l => l.included).map(l => l.kind)).toEqual(['OUTBOUND', 'BETWEEN', 'RETURN']);
      expect(lab.calculation.dayTotalMinutes).toBe(15 + 25 + 20);       // 60 = 2 × 30: 30 each
      expect(lab.calculation.claimableMinutes).toBe(30);
    }
  });

  test('E + H — one client three days → one invoice; re-running never duplicates', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0), day(2), day(4)]);
    await profile(agent, 'cA', planManaged('Client A', 1));
    for (const n of [0, 2, 4]) await event(pr, { clientId: 'cA', clientName: 'Client A', date: day(n), location: 'A home, Perth WA 6000' });

    const first = await run(agent, day(0), day(4));
    expect(first).toMatchObject({ invoicesCreated: 1, sessionsIncluded: 3 });
    const [inv] = await invoices(agent);
    let d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')).toHaveLength(3);
    expect(byComp(d.lines, 'TRAVEL_LABOUR')).toHaveLength(3);
    const total = d.invoice.total;

    const second = await run(agent, day(0), day(4));
    expect(second).toMatchObject({ invoicesCreated: 0, invoicesUpdated: 1, linesAdded: 0 });
    expect(await invoices(agent)).toHaveLength(1);
    d = await detail(agent, inv.id);
    expect(active(d.lines)).toHaveLength(6);
    expect(d.invoice.total).toBe(total);
    const { rows: [{ n }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM invoice_lines WHERE line_status IN ('ACTIVE','REMOVED')`);
    expect(n).toBe(6);
    // Google is asked once per distinct route, then the persisted facts are reused.
    const callsAfterFirstTwoRuns = routeCalls.length;
    await run(agent, day(0), day(4));
    expect(routeCalls.length).toBe(callsAfterFirstTwoRuns);

    // After finalisation the events are skipped and reported, not re-billed.
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    const third = await run(agent, day(0), day(4));
    // Finalised but not sent: it still follows the calendar (owner, 5 Dec 2026) — never a second invoice.
    expect(third).toMatchObject({ invoicesCreated: 0, alreadyInvoiced: 0, linesAdded: 0 });
    expect(await invoices(agent)).toHaveLength(1);
  });

  test('two therapists see one client in the same week → ONE invoice listing both therapists\' sessions (contractor spec §7, 3 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const ann = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0)]);
    const hui = await practitioner(org.id, 'Hui Hui Lim', 'Base, Perth WA 6000', [day(2)]);
    await profile(agent, 'cShared', planManaged('Shared Client', 1));
    const e1 = await event(ann, { clientId: 'cShared', clientName: 'Shared Client', date: day(0), location: 'S home, Perth WA 6000' });
    const e2 = await event(hui, { clientId: 'cShared', clientName: 'Shared Client', date: day(2), location: 'S home, Perth WA 6000' });

    const first = await run(agent, day(0), day(6));
    expect(first).toMatchObject({ invoicesCreated: 1, sessionsIncluded: 2 });
    const list = await invoices(agent);
    expect(list).toHaveLength(1);
    const d = await detail(agent, list[0].id);
    const sessions = byComp(d.lines, 'SESSION');
    expect(sessions.map(l => l.calendar_event_id).sort()).toEqual([e1, e2].sort());
    expect(sessions.map(l => l.practitioner_user_id).sort()).toEqual([ann.id, hui.id].sort());

    // Running again (or for one therapist at a time) never adds a second invoice for the client and week.
    await run(agent, day(0), day(6), hui.id);
    await run(agent, day(0), day(6));
    expect(await invoices(agent)).toHaveLength(1);
  });

  test('B/C/D — MM4 base rates with 60-min cap; MM6 and MM7 remote rates, uncapped', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr4 = await practitioner(org.id, 'P4', 'Base4', [day(1)]);
    const pr6 = await practitioner(org.id, 'P6', 'Base6', [day(1)]);
    const pr7 = await practitioner(org.id, 'P7', 'Base7', [day(1)]);
    await profile(agent, 'z4', planManaged('Zone Four', 4));
    await profile(agent, 'z6', planManaged('Zone Six', 6));
    await profile(agent, 'z7', planManaged('Zone Seven', 7));
    route('Base4', 'z4 home, Collie WA 6225', 75, 90); route('Base6', 'z6 home, Ajana WA 6532', 150, 180); route('Base7', 'z7 home, Babbage Island WA 6701', 200, 240);
    await event(pr4, { clientId: 'z4', clientName: 'Zone Four', date: day(1), location: 'z4 home, Collie WA 6225' });
    await event(pr6, { clientId: 'z6', clientName: 'Zone Six', date: day(1), location: 'z6 home, Ajana WA 6532' });
    await event(pr7, { clientId: 'z7', clientName: 'Zone Seven', date: day(1), location: 'z7 home, Babbage Island WA 6701' });
    await run(agent, day(0), day(4));
    const got = {};
    for (const inv of await invoices(agent)) {
      const d = await detail(agent, inv.id);
      got[inv.client_id] = { s: byComp(d.lines, 'SESSION')[0], t: byComp(d.lines, 'TRAVEL_LABOUR')[0] };
    }
    expect(got.z4.s.unit_price).toBe('193.99');
    // MMM4: T = 75 + 10 home = 85 > 60 → 60 + return 25 = 85 min.
    expect(got.z4.t).toMatchObject({ unit_price: '97.00', amount: '137.42' });   // 85/60 × 97.00 = 137.4167, exact time
    expect(got.z4.t.calculation).toMatchObject({ capMinutes: 60, capApplied: true, cappedMinutes: 60, returnMinutes: 25, claimableMinutes: 85 });
    // MMM6–7: no cap (rule 11) — 160 and 210 min, remote travel rates.
    expect(got.z6.s.unit_price).toBe('271.59');
    expect(got.z6.t).toMatchObject({ unit_price: '135.80', amount: '362.13' });   // 160/60 × 135.80 = 362.1333, exact time
    expect(got.z6.t.calculation.capMinutes).toBeNull();
    expect(got.z7.s.unit_price).toBe('290.99');
    expect(got.z7.t).toMatchObject({ unit_price: '145.50', amount: '509.25' });
  });

  test('rule book: a mixed-zone day is drafted and flagged for review; "Not driving this" is never billed', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const d = day(2);
    const pr = await practitioner(org.id, 'Mix', 'Mix Base, Perth WA 6000', [d]);
    await profile(agent, 'mx1', planManaged('Metro Client', 1));
    await profile(agent, 'mx4', planManaged('Wheatbelt Client', 4));
    route('Mix Base, Perth WA 6000', 'Metro home, Perth WA 6000', 20, 10);
    route('Metro home, Perth WA 6000', 'Wheat home, Collie WA 6225', 50, 60);
    route('Wheat home, Collie WA 6225', 'Mix Base, Perth WA 6000', 60, 70);
    const e1 = await event(pr, { clientId: 'mx1', clientName: 'Metro Client', date: d, start: '09:00', location: 'Metro home, Perth WA 6000' });
    await event(pr, { clientId: 'mx4', clientName: 'Wheatbelt Client', date: d, start: '12:00', location: 'Wheat home, Collie WA 6225' });
    const s1 = await run(agent, d, d);
    expect(s1.invoicesCreated).toBe(2);
    const iss = ((await agent.get('/api/invoicing/issues')).body.issues || []).filter((i) => i.issue_type === 'TRAVEL_MIXED_ZONE_DAY');
    expect(iss.map((i) => i.client_id).sort()).toEqual(['mx1', 'mx4']);
    // T = 130. Metro: lesser of 20 in and 20 commute = 20. Wheatbelt pool 110 > 60: 60 + return 50 = 110.
    const labs = {};
    for (const inv of await invoices(agent)) labs[inv.client_id] = byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')[0];
    expect(labs.mx1.calculation).toMatchObject({ claimableMinutes: 20, dayReport: { mixedZones: true, unbilledMinutes: 0 } });
    expect(labs.mx4.calculation.claimableMinutes).toBe(110);
    expect(labs.mx1.calculation.reviewNotes.join(' ')).toMatch(/normal commute from base 20 min; billed the lesser/);
    // Reviewer notes never reach the invoice face.
    const pdf = await agent.get(`/api/invoicing/invoices/${(await invoices(agent)).find((i) => i.client_id === 'mx1').id}/pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.toString('latin1')).not.toMatch(/normal commute/);

    // The first drive marked "Not driving this": it leaves T (rule 2).
    await db.pool.query(`UPDATE events SET custom_metadata = '{"travel":{"noDriveBefore":true}}'::jsonb WHERE id = $1`, [e1]);
    await run(agent, d, d);
    for (const inv of await invoices(agent)) labs[inv.client_id] = byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')[0];
    expect(labs.mx4.calculation.dayTotalMinutes).toBe(110);
    expect(labs.mx4.calculation.legs.some((l) => l.kind === 'OUTBOUND')).toBe(false);
  });

  test('a mid-day detour bills the lesser of the direct drive and the detour, with a reviewer note', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const d = day(3), d2 = day(4);
    const pr = await practitioner(org.id, 'Det', 'Det Base, Perth WA 6000', [d, d2]);
    await profile(agent, 'da', planManaged('Det A', 1));
    await profile(agent, 'db', planManaged('Det B', 1));
    route('Det Base, Perth WA 6000', 'A Place, Perth WA 6000', 30, 20); route('A Place, Perth WA 6000', 'Det Base, Perth WA 6000', 30, 20);
    route('A Place, Perth WA 6000', 'B Place, Perth WA 6000', 40, 30);
    route('Det Base, Perth WA 6000', 'B Place, Perth WA 6000', 15, 10); route('B Place, Perth WA 6000', 'Det Base, Perth WA 6000', 15, 10);
    const a = await event(pr, { clientId: 'da', clientName: 'Det A', date: d, start: '09:00', location: 'A Place, Perth WA 6000' });
    await event(pr, { clientId: 'db', clientName: 'Det B', date: d, start: '14:00', location: 'B Place, Perth WA 6000' });
    // Therapist went home in between: home detour 30 + 15 = 45, direct 40 → billed 40.
    await db.pool.query(`UPDATE events SET custom_metadata = '{"travel":{"next":"home"}}'::jsonb WHERE id = $1`, [a]);
    await run(agent, d, d);
    let lab = byComp((await detail(agent, (await invoices(agent))[0].id)).lines, 'TRAVEL_LABOUR')[0];
    let between = lab.calculation.legs.find((l) => l.kind === 'BETWEEN');
    expect(between).toMatchObject({ minutes: 40, directMinutes: 40, detourMinutes: 45, billedAs: 'direct' });
    expect(lab.calculation.reviewNotes.join(' ')).toMatch(/→ home → .* = 45 min; direct 40 min; billed the lesser \(40 min, direct\)/);
    expect(lab.calculation.dayTotalMinutes).toBe(30 + 40 + 15);

    // A detour shorter than the direct drive (heavy traffic on the direct road) is billed instead —
    // on another day: the first day's travel is frozen now it has passed (owner, 6 Dec 2026).
    route('A Place, Perth WA 6000', 'B Place, Perth WA 6000', 60, 30);
    await db.pool.query(`DELETE FROM travel_route_facts`);
    const a2 = await event(pr, { clientId: 'da', clientName: 'Det A', date: d2, start: '09:00', location: 'A Place, Perth WA 6000' });
    await event(pr, { clientId: 'db', clientName: 'Det B', date: d2, start: '14:00', location: 'B Place, Perth WA 6000' });
    await db.pool.query(`UPDATE events SET custom_metadata = '{"travel":{"next":"home"}}'::jsonb WHERE id = $1`, [a2]);
    await run(agent, d, d2);
    const labs2 = [];
    for (const inv of await invoices(agent)) labs2.push(...byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR'));
    between = labs2.find(l => l.service_date === d2).calculation.legs.find((l) => l.kind === 'BETWEEN');
    expect(between).toMatchObject({ minutes: 45, directMinutes: 60, detourMinutes: 45, billedAs: 'detour' });
    // The first day did not move with the new lookup: frozen at 40.
    expect(labs2.find(l => l.service_date === d).calculation.legs.find((l) => l.kind === 'BETWEEN')).toMatchObject({ minutes: 40, directMinutes: 40, billedAs: 'direct' });
  });

  test('G — the trip home is always part of the day (rule book); the old setting changes nothing', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'c', planManaged('Client', 1));
    route('Base, Perth WA 6000', 'c home, Perth WA 6000', 10, 5); route('c home, Perth WA 6000', 'Base, Perth WA 6000', 12, 6);
    await event(pr, { clientId: 'c', clientName: 'Client', date: day(0), location: 'c home, Perth WA 6000' });
    await run(agent, day(0), day(0));
    let [inv] = await invoices(agent);
    let lab = byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')[0];
    expect(lab.calculation).toMatchObject({ dayTotalMinutes: 22, claimableMinutes: 22, directions: 1 });

    await agent.put('/api/invoicing/settings').send({ returnTravelPayable: false });
    await run(agent, day(0), day(0));
    [inv] = await invoices(agent);
    lab = byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')[0];
    expect(lab.calculation).toMatchObject({ dayTotalMinutes: 22, claimableMinutes: 22, directions: 1 });
  });

  test('I — missing payer: attention issue, draft left unaddressed, finalise refused', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'np', { participantName: 'No Payer', ndisNumber: '430000000', managementType: 'PLAN_MANAGED', serviceAddress: 'x, Zone MM1' });
    await event(pr, { clientId: 'np', clientName: 'No Payer', date: day(0) });
    const s = await run(agent, day(0), day(0));
    expect(s.itemsNeedAttention).toBeGreaterThanOrEqual(1);
    const issues = (await agent.get('/api/invoicing/issues')).body.issues;
    expect(issues.map(i => i.issue_type)).toContain('CLIENT_MISSING_PAYER');
    const [inv] = await invoices(agent);
    expect(inv.status).toBe('NEEDS_ATTENTION');
    expect(inv.payer_name).toBeNull();
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const fin = await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    expect(fin.status).toBe(409);

    // Fix the record → Reprocess resolves the issue and addresses the draft.
    await profile(agent, 'np', { payerType: 'PLAN_MANAGER', payerName: '24 Seven Plan Management', payerEmail: 'inv@24seven.test' });
    const issue = issues.find(i => i.issue_type === 'CLIENT_MISSING_PAYER');
    const rep = await agent.post(`/api/invoicing/issues/${issue.id}/reprocess`);
    expect(rep.status).toBe(200);
    expect(rep.body.issueStatus).toBe('RESOLVED');
    const [after] = await invoices(agent);
    expect(after.id).toBe(inv.id);
    expect(after).toMatchObject({ status: 'DRAFT', payer_name: '24 Seven Plan Management' });
  });

  test('Early Intervention bills under the Early Childhood codes; time is exact; item code is picked from the list (3 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0), day(1)]);
    // Early intervention is decided by age on the session date now (owner, 7 Dec 2026): a five-year-old.
    await profile(agent, 'ei', { ...planManaged('Early', 1), dateOfBirth: `${Number(day(0).slice(0, 4)) - 5}-01-01` });
    await profile(agent, 'std', planManaged('Plain', 1));
    await event(pr, { clientId: 'ei', clientName: 'Early', date: day(0) });
    await event(pr, { clientId: 'std', clientName: 'Plain', date: day(1), minutes: 40 });
    await run(agent, day(0), day(1));
    const issues = (await agent.get('/api/invoicing/issues')).body.issues;
    expect(issues.find(i => i.issue_type === 'EARLY_INTERVENTION_CODE_PENDING')).toBeUndefined();
    const list = await invoices(agent);
    const eiInv = list.find(i => i.client_id === 'ei'), stdInv = list.find(i => i.client_id === 'std');
    expect(eiInv && stdInv).toBeTruthy();

    // EI: same rate, Early Childhood (0118) codes on every line, travel included.
    const eiD = await detail(agent, eiInv.id);
    const [eiLine] = byComp(eiD.lines, 'SESSION');
    expect(eiLine.item_code).toBe('15_617_0118_1_3');
    expect(Number(eiLine.unit_price)).toBe(193.99);
    for (const l of eiD.lines.filter(l => l.item_code)) expect(l.item_code).toMatch(/_0118_/);

    // Standard: 0128, priced from exact minutes (4 Dec 2026).
    const d = await detail(agent, stdInv.id);
    const [line] = byComp(d.lines, 'SESSION');
    expect(line.item_code).toBe('15_617_0128_1_3');
    expect(line.quantity).toBe('0.6667');                       // 40 min, 4 dp for reference
    expect(line.amount).toBe('129.33');                         // 40/60 × 193.99 = 129.3267 (0.67 h would be 129.97)

    // The editor's list: both groups, every claim type.
    const codes = await agent.get('/api/invoicing/item-codes');
    expect(codes.status).toBe(200);
    const all = codes.body.groups.flatMap(g => g.items.map(i => i.code));
    for (const c of ['15_617_0128_1_3_TH', '15_617_0128_1_3_RR', '15_617_0118_1_3_NF', '15_617_0118_1_3_PT', '15_617_0118_1_3_CA']) expect(all).toContain(c);

    // A code off the list is refused; one on it is saved, audited and kept as an override.
    const bad = await agent.patch(`/api/invoicing/invoices/${stdInv.id}/lines/${line.id}`).send({ itemCode: '99_999_9999_9_9', reason: 'Edited on the invoice' });
    expect(bad.status).toBe(400);
    const ok = await agent.patch(`/api/invoicing/invoices/${stdInv.id}/lines/${line.id}`).send({ itemCode: '15_617_0128_1_3_TH', reason: 'Edited on the invoice' });
    expect(ok.status).toBe(200);
    const [edited] = byComp((await detail(agent, stdInv.id)).lines, 'SESSION');
    expect(edited.item_code).toBe('15_617_0128_1_3_TH');
    expect(edited.is_overridden).toBe(true);
    expect(Number(edited.amount)).toBe(Number(line.amount));
    const { rows: audit } = await db.pool.query(`SELECT action FROM billing_audit_events WHERE entity_id = $1`, [line.id]);
    expect(audit.map(a => a.action)).toContain('invoice.line_overridden');
  });

  test('unresolvable inputs are queued, not billed: no MMM, no location, failed route', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'nomm', { ...planManaged('Nowhere', 1), serviceAddress: 'an address the geocoder cannot place' });
    await profile(agent, 'ok', planManaged('Fine', 1));
    await event(pr, { clientId: 'nomm', clientName: 'Nowhere', date: day(0), location: 'somewhere unrecognisable' });
    await event(pr, { clientId: 'ok', clientName: 'Fine', date: day(1), location: 'NOWHERE street, Perth WA 6000' });
    await run(agent, day(0), day(1));
    const types = (await agent.get('/api/invoicing/issues')).body.issues.map(i => i.issue_type);
    // Text that names no place is held as "cannot be found on the map", whatever the client's zone (audit B302).
    expect(types).toContain('EVENT_NO_LOCATION');
    expect(types).not.toContain('SESSION_MMM_UNRESOLVED');
    // An address that looks real but cannot be routed asks for the address again (owner, 6 Dec 2026) [ATTENTION-5].
    const routeItems = (await agent.get('/api/invoicing/issues')).body.issues.filter(i => i.issue_type === 'TRAVEL_ROUTE_FAILED');
    expect(routeItems.map(i => i.client_id)).toEqual(['ok']);
    const list = await invoices(agent);
    expect(list.map(i => i.client_id)).toEqual(['ok']);
    const d = await detail(agent, list[0].id);
    expect(byComp(d.lines, 'SESSION')).toHaveLength(1);
    expect(byComp(d.lines, 'TRAVEL_LABOUR')).toHaveLength(0); // travel held back, never estimated
  });

  test('K — rate card B from date X; history stays on A; a used card is frozen', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0), day(3)]);
    await profile(agent, 'k', planManaged('Kay', 1));
    await event(pr, { clientId: 'k', clientName: 'Kay', date: day(0), location: 'Base, Perth WA 6000' });
    await event(pr, { clientId: 'k', clientName: 'Kay', date: day(3), location: 'Base, Perth WA 6000' });
    const cards = (await agent.get('/api/invoicing/rate-cards')).body.rateCards;
    const A = cards[0];
    const B = { ...A, name: 'Price rise', effectiveFrom: day(2), rules: A.rules.map(r => ({ ...r, sessionHourlyRate: r.mmmMin === 1 ? '200.00' : r.sessionHourlyRate })) };
    expect((await agent.put(`/api/invoicing/rate-cards/${A.id}`).send({ effectiveTo: day(1) })).status).toBe(200);
    expect((await agent.post('/api/invoicing/rate-cards').send(B)).status).toBe(201);
    await run(agent, day(0), day(4));
    const [inv] = await invoices(agent);
    const sessions = byComp((await detail(agent, inv.id)).lines, 'SESSION').sort((a, b) => a.service_date.localeCompare(b.service_date));
    expect(sessions.map(s => [s.unit_price, s.rate_card_version])).toEqual([['193.99', 1], ['200.00', 2]]);

    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    // Editing a card that priced a finalised invoice is refused; the invoice is unchanged either way.
    const edit = await agent.put(`/api/invoicing/rate-cards/${A.id}`).send({ rules: A.rules.map(r => ({ ...r, sessionHourlyRate: '1.00' })) });
    expect(edit.status).toBe(409);
    const after = byComp((await detail(agent, inv.id)).lines, 'SESSION');
    expect(after.map(s => s.unit_price).sort()).toEqual(['193.99', '200.00']);
  });

  test('L — event change: draft goes stale and regenerates; a finalised, unsent invoice follows the calendar with a new final PDF', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'd', planManaged('Draft Client', 1));
    await profile(agent, 'f', planManaged('Final Client', 1));
    const eDraft = await event(pr, { clientId: 'd', clientName: 'Draft Client', date: day(0), location: 'Base, Perth WA 6000', minutes: 60 });
    const eFinal = await event(pr, { clientId: 'f', clientName: 'Final Client', date: day(1), location: 'Base, Perth WA 6000', minutes: 60 });
    await run(agent, day(0), day(1));
    const list = await invoices(agent);
    const draft = list.find(i => i.client_id === 'd');
    const fin = list.find(i => i.client_id === 'f');
    expect((await agent.post(`/api/invoicing/invoices/${fin.id}/finalise`)).status).toBe(200);
    const finalBefore = await detail(agent, fin.id);

    await db.pool.query(`UPDATE events SET end_time = end_time - INTERVAL '15 minutes' WHERE id = ANY($1::uuid[])`, [[eDraft, eFinal]]);

    let d = await detail(agent, draft.id);
    expect(d.invoice.is_stale).toBe(true);
    expect((await agent.post(`/api/invoicing/invoices/${draft.id}/finalise`)).body.code).toBe('STALE');
    const regen = await agent.post(`/api/invoicing/invoices/${draft.id}/regenerate`);
    expect(regen.status).toBe(200);
    d = await detail(agent, draft.id);
    expect(d.invoice.is_stale).toBe(false);
    expect(byComp(d.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.7500', amount: '145.49' });

    // Finalised, not sent (owner, 5 Dec 2026): no "changed after finalisation" alarm; the next run updates it.
    let f = await detail(agent, fin.id);
    expect(f.invoice.source_changed_after_finalise).toBe(false);
    expect(f.issues.map(i => i.issue_type)).not.toContain('SOURCE_CHANGED_AFTER_FINALISE');
    expect(finalBefore.documents.filter(x => x.is_final)).toHaveLength(1);
    await run(agent, day(0), day(1));
    f = await detail(agent, fin.id);
    expect(f.invoice).toMatchObject({ status: 'READY', invoice_number: finalBefore.invoice.invoice_number, total: '145.49' });
    expect(byComp(f.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.7500', amount: '145.49' });
    const finals = f.documents.filter(x => x.is_final);
    expect(finals).toHaveLength(1);                                       // a new final PDF …
    expect(finals[0].version).toBeGreaterThan(finalBefore.documents[0].version);
    expect(f.documents.length).toBe(finalBefore.documents.length + 1);   // … the old one kept as history
    const { rows: audit } = await db.pool.query(`SELECT action FROM billing_audit_events WHERE entity_id = $1 AND action IN ('invoice.followed_calendar','invoice.final_pdf_remade')`, [fin.id]);
    expect(audit.map(a => a.action).sort()).toEqual(['invoice.final_pdf_remade', 'invoice.followed_calendar']);
    // A run that changes nothing does not make another PDF.
    await run(agent, day(0), day(1));
    expect((await detail(agent, fin.id)).documents.length).toBe(f.documents.length);

    // Sent: the change is flagged and the invoice is never rewritten.
    expect((await agent.post(`/api/invoicing/invoices/${fin.id}/mark-sent`).send({ sentTo: 'pm@example.test' })).status).toBe(200);
    await db.pool.query(`UPDATE events SET end_time = end_time - INTERVAL '15 minutes' WHERE id = $1`, [eFinal]);
    f = await detail(agent, fin.id);
    expect(f.invoice.source_changed_after_finalise).toBe(true);
    expect(f.issues.map(i => i.issue_type)).toContain('SOURCE_CHANGED_AFTER_FINALISE');
    await run(agent, day(0), day(1));
    f = await detail(agent, fin.id);
    expect(f.invoice.total).toBe('145.49');
  });
});

describe('calendar → invoicing at once (migration 105, 4 Dec 2026)', () => {
  const RJ = require('../../billing/run-jobs');
  const later = () => new Date(Date.now() + 10000);              // past the settle time
  const queued = async () => (await db.pool.query(`SELECT event_id::text, attempts FROM invoicing_dirty_events ORDER BY event_id`)).rows;

  test('every calendar write is queued; the tick drafts / re-prices that week, tells the screens, and a finalised invoice is flagged, never changed', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'k', planManaged('Kai Calendar', 1, 'NDSP'));
    const told = [];
    RJ.setNotifier(p => { told.push(p); });
    try {
      // Insert → queued → the tick drafts it, with no run pressed.
      const ev = await event(pr, { clientId: 'k', clientName: 'Kai Calendar', date: day(0), location: 'Base, Perth WA 6000', minutes: 45 });
      expect((await queued()).map(r => r.event_id)).toEqual([ev]);
      const seq0 = RJ.livePushes(org.id, -1).seq;
      let out = await RJ.dirtyTick({ pool: db.pool, now: later() });
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ ok: true, weeks: [day(0)] });
      expect(await queued()).toEqual([]);
      let [inv] = await invoices(agent);
      expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0]).toMatchObject({ amount: '145.49' });   // 45 min
      expect(told[0].invoices.map(i => i.invoice_number)).toEqual([inv.invoice_number]);
      // The page's poll sees it, behind the invoicing guard.
      const live = await agent.get(`/api/invoicing/live?after=${seq0}`);
      expect(live.status).toBe(200);
      expect(live.body.pushes.map(p => p.invoices[0].id)).toEqual([inv.id]);
      const ther = await login(app, 'therapist', org.id);
      expect((await ther.agent.get('/api/invoicing/live')).status).toBe(403);
      // The split screen's calendar click: which invoice carries this event (guarded the same way).
      expect((await agent.get(`/api/invoicing/invoices?eventId=${ev}`)).body.invoices.map(i => i.id)).toEqual([inv.id]);
      expect((await agent.get('/api/invoicing/invoices?eventId=not-a-uuid')).body.invoices).toEqual([]);
      expect((await ther.agent.get(`/api/invoicing/invoices?eventId=${ev}`)).status).toBe(403);

      // Lengthen it to 60 min → re-priced at once.
      await db.pool.query(`UPDATE events SET end_time = start_time + interval '60 minutes' WHERE id = $1`, [ev]);
      await RJ.dirtyTick({ pool: db.pool, now: later() });
      expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0]).toMatchObject({ amount: '193.99' });
      // A save that changes nothing queues nothing.
      await db.pool.query(`UPDATE events SET end_time = end_time WHERE id = $1`, [ev]);
      expect(await queued()).toEqual([]);
      // Sync bookkeeping is not a change either (migration 107): Outlook delta sync,
      // the push sweep and Splose stamp these on every pass, and re-pricing for each
      // stamp loaded production (4 Dec 2026).
      await db.pool.query(
        `UPDATE events SET updated_at = NOW(), synced_at = NOW(), last_synced_to_outlook = NOW(), last_synced_to_splose = NOW(),
                sync_status = 'synced', outlook_change_key = 'ck-2', outlook_push_attempts = 3, write_error = NULL WHERE id = $1`, [ev]);
      expect(await queued()).toEqual([]);
      // …but a billing change made in the same write still is.
      await db.pool.query(`UPDATE events SET updated_at = NOW(), location = 'Elsewhere, Perth WA 6000' WHERE id = $1`, [ev]);
      expect((await queued()).map(r => r.event_id)).toEqual([ev]);
      await db.pool.query(`UPDATE events SET location = 'Base, Perth WA 6000' WHERE id = $1`, [ev]);
      await RJ.dirtyTick({ pool: db.pool, now: later() });

      // Finalised but not sent, then changed: it follows the calendar at once (owner, 5 Dec 2026).
      await agent.put('/api/invoicing/settings').send({ abn: '49 699 791 958' });
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
      await db.pool.query(`UPDATE events SET end_time = start_time + interval '30 minutes' WHERE id = $1`, [ev]);
      out = await RJ.dirtyTick({ pool: db.pool, now: later() });
      inv = (await detail(agent, inv.id)).invoice;
      expect(inv).toMatchObject({ status: 'READY', total: '97.00' });
      expect(out[0].flagged).toEqual([]);
      // Sent, then changed: not touched; the change is flagged and the screens told.
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-sent`).send({ sentTo: 'pm@example.test' })).status).toBe(200);
      await db.pool.query(`UPDATE events SET end_time = start_time + interval '45 minutes' WHERE id = $1`, [ev]);
      out = await RJ.dirtyTick({ pool: db.pool, now: later() });
      inv = (await detail(agent, inv.id)).invoice;
      expect(inv).toMatchObject({ status: 'SENT', total: '97.00' });
      expect(out[0].flagged.map(f => f.issue_type)).toEqual(['INVOICED_LINE_DIFFERS']);
      expect(told[told.length - 1].flagged[0].invoice_number).toBe(inv.invoice_number);

      // Not over yet: nothing to price — dropped from the queue without a run.
      const fut = new Date(Date.now() + 3 * 86400000);
      await db.pool.query(
        `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id)
         VALUES ($1,'Later',$2,$3,'Base, Perth WA 6000','therapy','confirmed','k','Kai Calendar',$4)`,
        [pr.id, fut.toISOString(), new Date(fut.getTime() + 3600000).toISOString(), org.id]);
      expect(await queued()).toHaveLength(1);
      expect(await RJ.dirtyTick({ pool: db.pool, now: later() })).toEqual([]);
      expect(await queued()).toEqual([]);

      // Auto drafts off: changes are not acted on (the owner's run covers them).
      await agent.put('/api/invoicing/settings').send({ autoDraftsEnabled: false });
      await event(pr, { clientId: 'k', clientName: 'Kai Calendar', date: day(1), location: 'Base, Perth WA 6000', minutes: 30 });
      expect(await RJ.dirtyTick({ pool: db.pool, now: later() })).toEqual([]);
      expect(await queued()).toEqual([]);
    } finally { RJ.setNotifier(null); }
  });

  test('migration 109: open alarms on finalised, unsent invoices close and their events are queued once; sent ones are untouched', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'u', planManaged('Unsent Client', 1));
    await profile(agent, 's', planManaged('Sent Client', 1));
    const eU = await event(pr, { clientId: 'u', clientName: 'Unsent Client', date: day(0), location: 'Base, Perth WA 6000', minutes: 50 });
    const eS = await event(pr, { clientId: 's', clientName: 'Sent Client', date: day(0), start: '13:00', location: 'Base, Perth WA 6000', minutes: 50 });
    await run(agent, day(0), day(0));
    const list = await invoices(agent);
    const unsent = list.find(i => i.client_id === 'u'), sent = list.find(i => i.client_id === 's');
    for (const i of [unsent, sent]) expect((await agent.post(`/api/invoicing/invoices/${i.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${sent.id}/mark-sent`).send({ sentTo: 'pm@example.test' })).status).toBe(200);
    // The 2–3 Dec state: both carry an old alarm and the "changed after finalisation" flag.
    for (const [i, ev] of [[unsent, eU], [sent, eS]]) {
      await db.pool.query(`UPDATE invoices SET source_changed_after_finalise = TRUE WHERE id = $1`, [i.id]);
      await db.pool.query(
        `INSERT INTO billing_issues (organisation_id, issue_type, severity, status, message, dedupe_key, calendar_event_id, invoice_id, service_date)
         VALUES ($1,'INVOICED_LINE_DIFFERS','BLOCKING','OPEN','old rounding',$2,$3,$4,$5)`, [org.id, `k-${i.id}`, ev, i.id, day(0)]);
    }
    await db.pool.query(`DELETE FROM invoicing_dirty_events`);
    await db.pool.query(require('fs').readFileSync(require('path').join(__dirname, '../../migrations/109_invoicing_follow_calendar_until_sent.sql'), 'utf8'));
    const { rows: iss } = await db.pool.query(`SELECT invoice_id, status FROM billing_issues WHERE dedupe_key LIKE 'k-%'`);
    expect(Object.fromEntries(iss.map(r => [r.invoice_id, r.status]))).toEqual({ [unsent.id]: 'RESOLVED', [sent.id]: 'OPEN' });
    const { rows: flags } = await db.pool.query(`SELECT id, source_changed_after_finalise AS f FROM invoices WHERE id = ANY($1::uuid[])`, [[unsent.id, sent.id]]);
    expect(Object.fromEntries(flags.map(r => [r.id, r.f]))).toEqual({ [unsent.id]: false, [sent.id]: true });
    expect((await queued()).map(r => r.event_id)).toEqual([eU]);
    // Re-runnable.
    await db.pool.query(require('fs').readFileSync(require('path').join(__dirname, '../../migrations/109_invoicing_follow_calendar_until_sent.sql'), 'utf8'));
    // 109 redefines trigger functions that migration 114 replaced: put the current ones back so later tests see today's schema.
    await db.pool.query(require('fs').readFileSync(require('path').join(__dirname, '../../migrations/114_invoicing_wording_and_xero_hold.sql'), 'utf8'));
  });

  test('a fix made outside the events table (a case-noting timer, attendance) queues its event too (migration 106)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0)]);
    const ev = await event(pr, { clientId: 't', clientName: 'Tim Timer', date: day(0), location: 'Base, Perth WA 6000', minutes: 30 });
    await db.pool.query(`DELETE FROM invoicing_dirty_events`);
    await db.pool.query(
      `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, limit_seconds, allocation, non_billable_percent)
       VALUES ($1,$2,$3,1800,'[]'::jsonb,0)`, [ev, org.id, pr.id]);
    expect((await queued()).map(r => r.event_id)).toEqual([ev]);
  });

  test('the split screen re-prices a moved event at once, both weeks, and clears its queue row (4 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0), day(7)]);
    await profile(agent, 'm', planManaged('Mia Move', 1, 'NDSP'));
    const ev = await event(pr, { clientId: 'm', clientName: 'Mia Move', date: day(0), location: 'Base, Perth WA 6000', minutes: 45 });
    await run(agent, day(0), day(0));
    let [inv] = await invoices(agent);
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].amount).toBe('145.49');
    // Lengthened and moved a week on (both weeks are re-priced): no waiting for the worker.
    await db.pool.query(`UPDATE events SET start_time = start_time + interval '7 days', end_time = start_time + interval '7 days 60 minutes' WHERE id = $1`, [ev]);
    expect((await queued()).map(r => r.event_id)).toEqual([ev]);
    const r = await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev, 'not-a-uuid'] });
    expect(r.status).toBe(200);
    expect(r.body.invoices.map(i => i.id)).toEqual([inv.id]);
    const lines = byComp((await detail(agent, inv.id)).lines, 'SESSION');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ amount: '193.99', service_date: day(7) });
    expect(await queued()).toEqual([]);
    const ther = await login(app, 'therapist', org.id);
    expect((await ther.agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev] })).status).toBe(403);
  });

  test('every calendar save re-prices at once (source calendar): past work now; future work and auto-drafts-off are skipped (7 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'c', planManaged('Cal Save', 1, 'NDSP'));
    const ev = await event(pr, { clientId: 'c', clientName: 'Cal Save', date: day(0), location: 'Base, Perth WA 6000', minutes: 45 });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    await db.pool.query(`UPDATE events SET end_time = start_time + interval '60 minutes' WHERE id = $1`, [ev]);
    let r = await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev], source: 'calendar' });
    expect(r.status).toBe(200);
    expect(r.body.invoices.map(i => i.id)).toEqual([inv.id]);
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].amount).toBe('193.99');
    expect(await queued()).toEqual([]);
    // Work that has not happened yet bills nothing: no run, its queue row is left to the worker.
    const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const ev2 = await event(pr, { clientId: 'c', clientName: 'Cal Save', date: future, location: 'Base, Perth WA 6000', minutes: 45 });
    r = await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev2], source: 'calendar' });
    expect(r.body).toMatchObject({ invoices: [] });
    expect((await queued()).map(x => x.event_id)).toEqual([ev2]);
    // Auto drafts off: a calendar save changes no invoice (the owner's own run covers it).
    await agent.put('/api/invoicing/settings').send({ autoDraftsEnabled: false });
    await db.pool.query(`UPDATE events SET end_time = start_time + interval '45 minutes' WHERE id = $1`, [ev]);
    r = await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev], source: 'calendar' });
    expect(r.body).toMatchObject({ invoices: [], skipped: 'auto_drafts_off' });
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].amount).toBe('193.99');
  });

  test('a run that fails keeps the change queued and counts the attempt', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0)]);
    const ev = await event(pr, { clientId: 'f', clientName: 'Fay Fail', date: day(0), location: 'Base, Perth WA 6000', minutes: 30 });
    const out = await RJ.dirtyTick({ pool: db.pool, now: later(), run: async () => { throw new Error('boom'); } });
    expect(out[0].ok).toBe(false);
    expect(await queued()).toEqual([{ event_id: ev, attempts: 1 }]);
  });
});

describe('one open draft per client and payer (3 Dec 2026)', () => {
  test('runs over dates that do not overlap add to the same draft', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0), day(8)]);
    await profile(agent, 'o', planManaged('Olive One', 1, 'NDSP'));
    await event(pr, { clientId: 'o', clientName: 'Olive One', date: day(0), location: 'Base, Perth WA 6000', minutes: 60 });
    await run(agent, day(0), day(0));
    await event(pr, { clientId: 'o', clientName: 'Olive One', date: day(8), location: 'Base, Perth WA 6000', minutes: 30 });
    await run(agent, day(8), day(8));
    const list = await invoices(agent);
    expect(list).toHaveLength(1);
    const d = await detail(agent, list[0].id);
    expect(byComp(d.lines, 'SESSION')).toHaveLength(2);
    expect(d.invoice).toMatchObject({ period_start: expect.stringContaining(day(0).slice(0, 7)) });
  });

  test('a client already split across two drafts is merged into the older one on the next run, audited', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0), day(8)]);
    await profile(agent, 's', planManaged('Sam Split', 1, 'NDSP'));
    await event(pr, { clientId: 's', clientName: 'Sam Split', date: day(0), location: 'Base, Perth WA 6000', minutes: 60 });
    await run(agent, day(0), day(0));
    const [a] = await invoices(agent);
    // As before 3 Dec: a second draft for the same client and payer.
    await db.pool.query(`UPDATE invoices SET client_id = 'hide' WHERE id = $1`, [a.id]);
    await event(pr, { clientId: 's', clientName: 'Sam Split', date: day(8), location: 'Base, Perth WA 6000', minutes: 30 });
    await run(agent, day(8), day(8));
    await db.pool.query(`UPDATE invoices SET client_id = 's' WHERE id = $1`, [a.id]);
    expect(await invoices(agent)).toHaveLength(2);
    const b = (await invoices(agent)).find(i => i.id !== a.id);

    await run(agent, day(8), day(8));                            // touches the newer draft
    const list = await invoices(agent);
    expect(list.map(i => i.id)).toEqual([a.id]);
    const d = await detail(agent, a.id);
    expect(byComp(d.lines, 'SESSION')).toHaveLength(2);
    expect(Number(d.invoice.total)).toBeCloseTo(Number(a.total) + Number(b.total), 2);
    const audit = (await agent.get(`/api/invoicing/invoices/${a.id}/audit`)).body.events;
    expect(audit.find(e => e.action === 'invoice.draft_merged')).toBeTruthy();
    // A finalised invoice is never merged into.
    expect((await agent.put('/api/invoicing/settings').send({ abn: '49 699 791 958' })).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${a.id}/finalise`)).status).toBe(200);
    await event(pr, { clientId: 's', clientName: 'Sam Split', date: day(9), location: 'Base, Perth WA 6000', minutes: 30 });
    await run(agent, day(9), day(9));
    const after = await invoices(agent);
    expect(after).toHaveLength(2);
    expect(after.find(i => i.id === a.id).status).toBe('READY');
  });
});

describe('lifecycle: edit, PDF, finalise, pay, void & reissue, calendar link', () => {
  test('a voided invoice leaves the list, is kept under Voided, and restores as a draft unless its work was re-billed (3 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'v', planManaged('Vera Void', 1, '24 Seven Plan Management'));
    await event(pr, { clientId: 'v', clientName: 'Vera Void', date: day(0), location: 'Base, Perth WA 6000', minutes: 30 });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    await agent.put('/api/invoicing/settings').send({ abn: '49 699 791 958' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    const total = (await detail(agent, inv.id)).invoice.total;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong client' })).status).toBe(200);

    // Gone from the list; kept under Voided with who/when/why.
    expect((await invoices(agent)).map(i => i.id)).not.toContain(inv.id);
    const [v] = await invoices(agent, '?status=VOID');
    expect(v).toMatchObject({ id: inv.id, void_reason: 'Wrong client' });
    expect(v.voided_at).toBeTruthy();

    // A run re-bills the freed session on a new draft → restore is refused, naming it.
    await run(agent, day(0), day(0));
    const fresh = (await invoices(agent)).find(i => i.id !== inv.id);
    expect(fresh).toBeTruthy();
    const refused = await agent.post(`/api/invoicing/invoices/${inv.id}/restore`);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('RESTORE_CLAIMED');
    expect(refused.body.error).toContain(fresh.invoice_number);

    // Delete that draft → restore works: a draft again, same lines and total, audited.
    expect((await agent.delete(`/api/invoicing/invoices/${fresh.id}`).send({ reason: 'Restoring the original' })).status).toBeLessThan(300);
    const ok = await agent.post(`/api/invoicing/invoices/${inv.id}/restore`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'DRAFT', invoiceNumber: inv.invoice_number });
    const d = await detail(agent, inv.id);
    expect(d.invoice).toMatchObject({ status: 'DRAFT', void_reason: null, total });
    expect(byComp(d.lines, 'SESSION')[0].line_status).toBe('ACTIVE');
    expect((await invoices(agent)).map(i => i.id)).toContain(inv.id);
    const audit = (await agent.get(`/api/invoicing/invoices/${inv.id}/audit`)).body.events;
    expect(audit.find(a => a.action === 'invoice.restored')).toBeTruthy();
    // It finalises again with exactly one final PDF.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    const { rows: docs } = await db.pool.query(`SELECT 1 FROM invoice_documents WHERE invoice_id = $1 AND is_final`, [inv.id]);
    expect(docs).toHaveLength(1);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/restore`)).status).toBe(409);   // not void
  });

  test('exact time: 50 min = $161.66; only a typed quantity or price re-prices; undo restores exactly; migration 103 re-prices open drafts only (4 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'q', planManaged('Quinn Qty', 1, '24 Seven Plan Management'));
    await event(pr, { clientId: 'q', clientName: 'Quinn Qty', date: day(0), location: 'Base, Perth WA 6000', minutes: 50 });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    const line = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    // 50/60 × $193.99 = $161.658 → $161.66 (not 0.83 h = $161.01).
    expect(line).toMatchObject({ quantity: '0.8333', unit_price: '193.99', amount: '161.66', duration_minutes: '50.00' });

    // A description-only edit keeps the exact amount (0.8333 × 193.99 would be $161.65).
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ description: 'Therapy Session' })).status).toBe(200);
    let d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.8333', amount: '161.66' });
    // A typed quantity re-prices: 0.5 × $193.99 = $97.00 (96.995 half-up).
    await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '0.5', reason: 'Edited on the invoice' });
    d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.5000', amount: '97.00' });
    expect(d.invoice.total).toBe('97.00');
    // Undo is exact: back to 0.8333 and $161.66.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).status).toBe(200);
    d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.8333', amount: '161.66' });
    expect(d.invoice.total).toBe('161.66');

    // Migration 103: lines priced under the 2 dp rule (2–3 Dec) on an open draft are re-priced by
    // the next run; a finalised invoice keeps what it was issued with.
    const legacy = async (invoiceId, lineId) => {
      // An engine line priced under the 2 dp rule (not a hand edit).
      await db.pool.query(`UPDATE invoice_lines SET quantity = 0.83, amount = 161.01, is_overridden = FALSE WHERE id = $1`, [lineId]);
      await db.pool.query(`UPDATE invoices SET subtotal = 161.01, total = 161.01 WHERE id = $1`, [invoiceId]);
    };
    await legacy(inv.id, line.id);
    await profile(agent, 'q2', planManaged('Quinn Two', 1, '24 Seven Plan Management'));
    await event(pr, { clientId: 'q2', clientName: 'Quinn Two', date: day(1), location: 'Base, Perth WA 6000', minutes: 50 });
    await run(agent, day(1), day(1));
    const other = (await invoices(agent)).find(i => i.id !== inv.id);
    const finLine = byComp((await detail(agent, other.id)).lines, 'SESSION')[0];
    await legacy(other.id, finLine.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49 699 791 958' });
    expect((await agent.post(`/api/invoicing/invoices/${other.id}/finalise`)).status).toBe(200);
    const sql = require('fs').readFileSync(require('path').join(__dirname, '../../migrations/103_reprice_open_drafts_exact_time.sql'), 'utf8');
    await db.pool.query(sql);
    await db.pool.query(sql);                                    // re-runnable
    const { rows: st } = await db.pool.query(`SELECT id, is_stale FROM invoices WHERE id = ANY($1::uuid[])`, [[inv.id, other.id]]);
    expect(Object.fromEntries(st.map(r => [r.id, r.is_stale]))).toEqual({ [inv.id]: true, [other.id]: false });
    await run(agent, day(0), day(0));                            // what the live pass does for a stale draft
    d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.8333', amount: '161.66' });
    expect(d.invoice).toMatchObject({ total: '161.66', is_stale: false });
    const f = await detail(agent, other.id);
    expect(f.invoice.status).toBe('READY');
    expect(byComp(f.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.8300', amount: '161.01' });
  });

  test('Undo walks back hand edits one at a time; a failed finalise names its step and leaves a draft (3 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'u', planManaged('Una Undo', 1, '24 Seven Plan Management'));
    await event(pr, { clientId: 'u', clientName: 'Una Undo', date: day(0), location: 'Base, Perth WA 6000', minutes: 30 });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    let d = await detail(agent, inv.id);
    expect(d.undo).toBeNull();                                   // nothing edited yet
    const line = byComp(d.lines, 'SESSION')[0];
    const orig = { quantity: line.quantity, amount: line.amount, item_code: line.item_code, description: line.description };

    await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '0.25', reason: 'Edited on the invoice' });
    await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ itemCode: '15_617_0128_1_3_TH', reason: 'Edited on the invoice' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/lines/${line.id}/remove`).send({ reason: 'Not needed' })).status).toBe(200);
    d = await detail(agent, inv.id);
    expect(d.undo.label).toBe('Bring back the removed line');

    // 1: the removal.
    let u = await agent.post(`/api/invoicing/invoices/${inv.id}/undo`);
    expect(u.status).toBe(200);
    expect(u.body.next).toBe('Undo the line edit');
    let l = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect(l).toMatchObject({ line_status: 'ACTIVE', item_code: '15_617_0128_1_3_TH', quantity: '0.2500' });
    // 2: the item code.
    await agent.post(`/api/invoicing/invoices/${inv.id}/undo`);
    l = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect(l).toMatchObject({ item_code: orig.item_code, quantity: '0.2500' });
    // 3: the quantity — back to the original, totals follow.
    await agent.post(`/api/invoicing/invoices/${inv.id}/undo`);
    d = await detail(agent, inv.id);
    l = byComp(d.lines, 'SESSION')[0];
    expect(l).toMatchObject({ quantity: orig.quantity, amount: orig.amount, item_code: orig.item_code, description: orig.description });
    expect(d.undo).toBeNull();
    const none = await agent.post(`/api/invoicing/invoices/${inv.id}/undo`);
    expect(none.status).toBe(409);
    expect(none.body.code).toBe('NOTHING_TO_UNDO');
    const audit = (await agent.get(`/api/invoicing/invoices/${inv.id}/audit`)).body.events;
    expect(audit.filter(a => a.action === 'invoice.edit_undone')).toHaveLength(3);

    // Finalise whose PDF cannot be saved: a readable step, still a draft, nothing stored.
    await agent.put('/api/invoicing/settings').send({ abn: '49 699 791 958' });
    const storage = require('../../storage');
    const spy = jest.spyOn(storage, 'getBackend').mockReturnValue({ put: async () => { throw new Error('blob down'); } });
    let fin;
    try { fin = await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`); } finally { spy.mockRestore(); }
    expect(fin.status).toBe(502);
    expect(fin.body.code).toBe('FINALISE_FAILED');
    expect(fin.body.error).toMatch(/saving the final PDF/);
    expect(fin.body.error).not.toMatch(/blob down/);
    expect((await detail(agent, inv.id)).invoice.status).toBe('DRAFT');
    // And then it finalises normally; Undo is gone on a finalised invoice.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect((await detail(agent, inv.id)).undo).toBeNull();
  });

  test('audited override, immutable final PDF, payments to PAID, void frees claims for reissue', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Ann Mary', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 't', planManaged('Trevor Sampi', 1, '24 Seven Plan Management'));
    const ev = await event(pr, { clientId: 't', clientName: 'Trevor Sampi', date: day(0), location: 'Base, Perth WA 6000', minutes: 30 });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    let d = await detail(agent, inv.id);
    const line = byComp(d.lines, 'SESSION')[0];

    // Financial override without a reason is refused; with one it is audited.
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '0.25' })).status).toBe(400);
    const ov = await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '0.25', reason: 'Session ended early' });
    expect(ov.status).toBe(200);
    d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.2500', amount: '48.50', is_overridden: true });
    const audit = (await agent.get(`/api/invoicing/invoices/${inv.id}/audit`)).body.events;
    expect(audit.find(a => a.action === 'invoice.line_overridden')).toMatchObject({ reason: 'Session ended early' });
    expect(audit.find(a => a.action === 'invoice.line_overridden').before_state.quantity).toBe('0.5000');
    // Re-running keeps the owner's override.
    await run(agent, day(0), day(0));
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].quantity).toBe('0.2500');

    // Draft PDF renders; finalise (with the practice ABN built in) writes one immutable final PDF.
    const draftPdf = await agent.get(`/api/invoicing/invoices/${inv.id}/pdf?disposition=inline`);
    expect(draftPdf.status).toBe(200);
    expect(draftPdf.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(draftPdf.body).slice(0, 4).toString()).toBe('%PDF');
    await agent.put('/api/invoicing/settings').send({ abn: '49 699 791 958' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    const p1 = await agent.get(`/api/invoicing/invoices/${inv.id}/pdf`).buffer(true);
    const p2 = await agent.get(`/api/invoicing/invoices/${inv.id}/pdf`).buffer(true);
    expect(Buffer.compare(Buffer.from(p1.body), Buffer.from(p2.body))).toBe(0);
    const { rows: docs } = await db.pool.query(`SELECT is_final FROM invoice_documents WHERE invoice_id = $1 AND is_final`, [inv.id]);
    expect(docs).toHaveLength(1);
    // Locked: no edits after finalisation.
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ description: 'x' })).status).toBe(409);

    // Calendar shows the invoice number.
    const links = (await agent.post('/api/invoicing/events/links').send({ eventIds: [ev] })).body.links;
    expect(links[ev].invoices[0].invoiceNumber).toBe(inv.invoice_number);

    // Payments: part then full.
    d = await detail(agent, inv.id);
    const total = d.invoice.total;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/payments`).send({ amount: '999999', paidOn: day(5) })).status).toBe(400);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/payments`).send({ amount: '10.00', paidOn: day(5) })).body.status).toBe('PART_PAID');
    const rest = (Math.round(Number(total) * 100) - 1000) / 100;
    const paid = await agent.post(`/api/invoicing/invoices/${inv.id}/payments`).send({ amount: rest.toFixed(2), paidOn: day(6), method: 'EFT' });
    expect(paid.body).toMatchObject({ status: 'PAID', outstanding: '0.00' });

    // A paid invoice cannot be voided until payments are reversed.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'wrong client' })).status).toBe(409);
  });

  test('void & reissue produces a fresh draft for the same events', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'r', planManaged('Reissue Client', 1));
    await event(pr, { clientId: 'r', clientName: 'Reissue Client', date: day(0), location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/reissue`).send({})).status).toBe(400);
    const re = await agent.post(`/api/invoicing/invoices/${inv.id}/reissue`).send({ reason: 'Plan manager changed' });
    expect(re.status).toBe(200);
    expect(re.body.reissued.invoice_number).not.toBe(inv.invoice_number);
    // Voided invoices leave the list (3 Dec 2026); they are listed under status=VOID.
    expect((await invoices(agent)).find(i => i.id === inv.id)).toBeUndefined();
    expect((await invoices(agent, '?status=VOID')).find(i => i.id === inv.id).status).toBe('VOID');
    const fresh = await detail(agent, re.body.reissued.id);
    expect(fresh.invoice.reissue_of_invoice_id).toBe(inv.id);
    expect(byComp(fresh.lines, 'SESSION')).toHaveLength(1);
  });

  test('attendance mark removes a session from its draft and is audited', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'm', planManaged('Marked', 1));
    const e1 = await event(pr, { clientId: 'm', clientName: 'Marked', date: day(0), location: 'Base, Perth WA 6000' });
    await event(pr, { clientId: 'm', clientName: 'Marked', date: day(1), location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(1));
    expect((await agent.put(`/api/invoicing/events/${e1}/attendance`).send({ attendance: 'NOT_BILLABLE', reason: 'Goodwill' })).status).toBe(200);
    const [inv] = await invoices(agent);
    expect((await detail(agent, inv.id)).invoice.is_stale).toBe(true);
    await run(agent, day(0), day(1));
    const d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')).toHaveLength(1);
  });
});

describe('Resync to calendar (31 Dec 2026)', () => {
  async function setup() {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'Pat', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'r', planManaged('Rae', 1));
    const ev = await event(pr, { clientId: 'r', clientName: 'Rae', date: day(0), location: 'R home, Perth WA 6000' });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    return { app, org, agent, ev, inv, url: `/api/invoicing/invoices/${inv.id}` };
  }
  const active = d => d.lines.filter(l => l.line_status === 'ACTIVE');

  test('edited, removed and added lines are all replaced by the calendar as it is now, and later changes are followed again', async () => {
    const { agent, ev, inv, url } = await setup();
    let d = await detail(agent, inv.id);
    const orig = active(d).map(l => [l.component, l.quantity, l.amount, l.item_code, l.description]).sort();
    expect(d.invoice.hand_changes).toEqual({ edited: 0, removed: 0, added: 0 });
    expect((await agent.post(url + '/resync')).body.code).toBe('NOTHING_TO_RESYNC');

    const s = byComp(d.lines, 'SESSION')[0];
    const t = byComp(d.lines, 'TRAVEL_LABOUR')[0];
    await agent.patch(url).send({ notes: 'Keep me' });
    await agent.patch(`${url}/lines/${s.id}`).send({ description: 'My own words' });
    await agent.patch(`${url}/lines/${s.id}`).send({ quantity: '3', unitPrice: '10', reason: 'By mistake' });
    await agent.post(`${url}/lines/${t.id}/remove`).send({ reason: 'By mistake' });
    await agent.post(`${url}/lines`).send({ description: 'Extra', quantity: 1, unitPrice: '50', reason: 'By mistake' });
    await run(agent, day(0), day(0));      // a run alone keeps them
    d = await detail(agent, inv.id);
    expect(d.invoice.hand_changes).toEqual({ edited: 1, removed: 1, added: 1 });
    expect(byComp(d.lines, 'SESSION')[0].amount).toBe('30.00');

    const r = await agent.post(url + '/resync');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ repriced: true, replaced: { edited: 1, removed: 1, added: 1 } });
    d = await detail(agent, inv.id);
    expect(active(d).map(l => [l.component, l.quantity, l.amount, l.item_code, l.description]).sort()).toEqual(orig);
    expect(d.invoice).toMatchObject({ total: inv.total, is_stale: false, notes: 'Keep me', hand_changes: { edited: 0, removed: 0, added: 0 } });
    // Undo no longer offers the line changes that were thrown away; the note is still its own step.
    expect(d.undo.label).toBe('Undo the invoice detail edit');

    await db.pool.query(`UPDATE events SET end_time = start_time + interval '90 minutes' WHERE id = $1`, [ev]);
    await run(agent, day(0), day(0));
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].quantity).toBe('1.5000');
  });

  test('a session changed since the edit comes back at its new length and day', async () => {
    const { agent, ev, inv, url } = await setup();
    const s = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    await agent.patch(`${url}/lines/${s.id}`).send({ quantity: '3', reason: 'By mistake' });
    await db.pool.query(`UPDATE events SET start_time = start_time + interval '1 day', end_time = end_time + interval '1 day 30 minutes' WHERE id = $1`, [ev]);
    expect((await agent.post(url + '/resync')).body.repriced).toBe(true);
    const l = byComp((await detail(agent, inv.id)).lines, 'SESSION').filter(x => x.line_status === 'ACTIVE');
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ quantity: '1.5000', service_date: day(1), is_overridden: false });
  });

  test('if the calendar cannot be read, nothing typed stays and the draft cannot be finalised until it is updated', async () => {
    const { agent, inv, url } = await setup();
    const s = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    await agent.patch(`${url}/lines/${s.id}`).send({ unitPrice: '1', reason: 'By mistake' });
    const Gen = require('../../billing/invoice-generation');
    const spy = jest.spyOn(Gen, 'runInvoicing').mockRejectedValueOnce(new Error('down'));
    const r = await agent.post(url + '/resync');
    spy.mockRestore();
    expect(r.body.repriced).toBe(false);
    const d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0].amount).toBe(s.amount);
    expect(d.invoice.is_stale).toBe(true);
    expect((await agent.post(url + '/finalise')).status).toBe(409);
  });

  test('refused on a finalised invoice, for another organisation, and for a therapist', async () => {
    const { app, org, agent, inv, url } = await setup();
    const s = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    await agent.patch(`${url}/lines/${s.id}`).send({ quantity: '2', reason: 'On purpose' });
    const other = await login(app, 'owner', (await seedOrganisation()).id);
    expect((await other.agent.post(url + '/resync')).status).toBe(404);
    const th = await login(app, 'therapist', org.id);
    expect((await th.agent.post(url + '/resync')).status).toBe(403);
    expect((await agent.post(url + '/finalise')).status).toBe(200);
    expect((await agent.post(url + '/resync')).body.code).toBe('INVOICE_LOCKED');
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].quantity).toBe('2.0000');
  });
});

describe('charges an owner approves (31 Dec 2026)', () => {
  const HOME = 'Base, Perth WA 6000';
  async function setup({ role = 'therapist' } = {}) {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent, user } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = role === 'owner' ? user : await practitioner(org.id, 'Pat', HOME, [day(0)]);
    await profile(agent, 'n', planManaged('Nora', 1));
    const ev = await event({ id: pr.id, organisation_id: org.id }, { clientId: 'n', clientName: 'Nora', date: day(0), location: 'N home, Perth WA 6000' });
    return { app, org, agent, ev };
  }
  const mark = (agent, ev, attendance = 'DID_NOT_ATTEND') => agent.put(`/api/invoicing/events/${ev}/attendance`).send({ attendance });
  const openItems = async agent => (await agent.get('/api/invoicing/issues')).body.issues.filter(i => /NO_SHOW|CANCELLED_TRAVEL/.test(i.issue_type));
  const fix = (agent, i, decision) => agent.post(`/api/invoicing/issues/${i.id}/quick-fix`).send({ decision });
  const cancelCharged = ev => db.pool.query(
    `UPDATE events SET status = 'cancelled', custom_metadata = COALESCE(custom_metadata, '{}'::jsonb) || '{"cancellation":{"charge":true,"travelStarted":false}}'::jsonb WHERE id = $1`, [ev]);

  test("another practitioner's no-show is billed with its travel, held, and goes out only once an owner approves", async () => {
    const { app, org, agent, ev } = await setup();
    await mark(agent, ev);
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    const d = await detail(agent, inv.id);
    const [s] = byComp(d.lines, 'SESSION');
    expect(s).toMatchObject({ amount: '193.99' });
    expect(s.item_code).toMatch(/_CA$/);
    expect(s.description).toMatch(/client did not attend/);
    expect(s.held_by_issue).toMatchObject({ type: 'NO_SHOW_CHARGED' });
    expect(byComp(d.lines, 'TRAVEL_LABOUR')).toHaveLength(1);
    expect(d.invoice.display_status).toBe('NEEDS_ATTENTION');
    const fin = await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    expect(fin.status).toBe(409); expect(fin.body.code).toBe('NEEDS_ATTENTION');

    const [it] = await openItems(agent);
    expect(it).toMatchObject({ issue_type: 'NO_SHOW_CHARGED', severity: 'BLOCKING', invoice_id: inv.id });
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`)).body.code).toBe('NEEDS_APPROVAL');
    // Someone who can invoice but is not an owner cannot approve.
    const hash = await bcrypt.hash(PASSWORD, 4);
    const clerk = await seedUser({ password_hash: hash, role: 'admin', organisation_id: org.id });
    await db.pool.query(`UPDATE users SET permissions = '["manage_billing"]' WHERE id = $1`, [clerk.id]).catch(() => {});
    const ca = request.agent(app);
    await ca.post('/api/auth/login').send({ email: clerk.email, password: PASSWORD });
    expect((await ca.get('/api/invoicing/issues')).status).toBe(200);
    const no = await fix(ca, it, 'APPROVE');
    expect(no.status).toBe(403); expect(no.body.code).toBe('OWNER_ONLY');
    expect((await ca.post(`/api/invoicing/issues/${it.id}/dismiss`)).status).toBe(409);

    expect((await fix(agent, it, 'APPROVE')).body).toMatchObject({ approved: true });
    expect((await fix(agent, it, 'APPROVE')).status).toBe(409);
    await run(agent, day(0), day(0));            // a later run does not ask again
    expect(await openItems(agent)).toHaveLength(0);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    const { rows } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'billing.charge_approved'`);
    expect(rows).toHaveLength(1);
  });

  test('a finalised invoice is stopped the moment its session is marked, before any run: mark sent, email and Xero', async () => {
    const { org, agent, ev } = await setup();
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    await mark(agent, ev);
    MAIL.sent.length = 0;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-sent`).send({})).body.code).toBe('NEEDS_ATTENTION');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ to: 'a@b.test' })).body.code).toBe('NEEDS_ATTENTION');
    expect(MAIL.sent).toHaveLength(0);
    const { rows: [row] } = await db.pool.query(`SELECT * FROM invoices WHERE id = $1`, [inv.id]);
    await expect(require('../../billing/invoice-lifecycle').assertNotHeld(db.pool, row)).rejects.toMatchObject({ code: 'NEEDS_ATTENTION' });   // what the Xero copy asks
    expect(org.id).toBeTruthy();
  });

  test('Resync to calendar does not bring back travel an owner took off a charged cancellation', async () => {
    const { agent, ev } = await setup();
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    await cancelCharged(ev);
    await run(agent, day(0), day(0));
    const [it] = await openItems(agent);
    expect((await fix(agent, it, 'DO_NOT_CHARGE')).status).toBe(200);
    const s = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${s.id}`).send({ quantity: '3', reason: 'By mistake' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/resync`)).body.replaced).toEqual({ edited: 1, removed: 0, added: 0 });
    const d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'TRAVEL_LABOUR').filter(l => l.line_status === 'ACTIVE')).toHaveLength(0);
    expect(byComp(d.lines, 'SESSION')[0].quantity).toBe('1.0000');
  });

  test("an owner's own no-show is flagged but not held", async () => {
    const { agent, ev } = await setup({ role: 'owner' });
    await mark(agent, ev);
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    expect(await openItems(agent)).toMatchObject([{ issue_type: 'NO_SHOW_CHARGED', severity: 'WARNING' }]);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
  });

  test('"Do not charge" takes a no-show off; an approval covers only the amount approved', async () => {
    const { agent, ev } = await setup();
    await mark(agent, ev);
    await run(agent, day(0), day(0));
    let [it] = await openItems(agent);
    await fix(agent, it, 'APPROVE');
    await db.pool.query(`UPDATE events SET end_time = end_time + INTERVAL '30 minutes' WHERE id = $1`, [ev]);
    await run(agent, day(0), day(0));
    [it] = await openItems(agent);
    expect(it).toMatchObject({ issue_type: 'NO_SHOW_CHARGED', severity: 'BLOCKING' });
    const r = await fix(agent, it, 'DO_NOT_CHARGE');
    expect(r.status).toBe(202);
    await run(agent, day(0), day(0));
    expect(await openItems(agent)).toHaveLength(0);
    const left = await invoices(agent);
    for (const i of left) expect(byComp((await detail(agent, i.id)).lines, 'SESSION')).toHaveLength(0);
  });

  test('travel left on a charged cancellation always holds the invoice: approve it, or take it off', async () => {
    const { agent, ev } = await setup();
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    expect(byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')).toHaveLength(1);
    await cancelCharged(ev);
    await run(agent, day(0), day(0));
    let d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0].item_code).toMatch(/_CA$/);
    expect(byComp(d.lines, 'TRAVEL_LABOUR')).toHaveLength(1);       // stays, as before
    expect(byComp(d.lines, 'TRAVEL_LABOUR')[0].held_by_issue).toMatchObject({ type: 'CANCELLED_TRAVEL_CHARGED' });
    expect(byComp(d.lines, 'SESSION')[0].held_by_issue).toBeNull();
    const [it] = await openItems(agent);
    expect(it).toMatchObject({ issue_type: 'CANCELLED_TRAVEL_CHARGED', severity: 'BLOCKING' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);

    // Approve, then a hand edit to another amount asks again; undo returns to the approved amount.
    await fix(agent, it, 'APPROVE');
    expect(await openItems(agent)).toHaveLength(0);
    const line = byComp(d.lines, 'TRAVEL_LABOUR')[0];
    await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '2', reason: 'Longer drive' });
    const [again] = await openItems(agent);
    expect(again.severity).toBe('BLOCKING');
    expect((await fix(agent, again, 'DO_NOT_CHARGE')).body).toMatchObject({ ok: true, removed: 1 });
    d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'TRAVEL_LABOUR')).toHaveLength(0);
    expect(d.invoice.total).toBe('193.99');
    expect(await openItems(agent)).toHaveLength(0);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
  });
});

describe('J — rural trip', () => {
  test('rule 11: a trip\'s total travel hours ÷ clients seen on the trip (migration 093); a weekly run leaves it to the trip', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const dates = [day(0), day(1), day(2)];
    const pr = await practitioner(org.id, 'Remote P', 'Kununurra motel, Kununurra WA 6743', dates);
    for (const [i, id] of ['r1', 'r2', 'r3'].entries()) {
      await profile(agent, id, planManaged(`Remote ${i}`, 7));
      await event(pr, { clientId: id, clientName: `Remote ${i}`, date: day(i), start: '10:00', location: `${id} community, Kununurra WA 6743` });
    }
    await event(pr, { clientId: 'r1', clientName: 'Remote 0', date: day(2), start: '14:00', location: 'r1 community, Kununurra WA 6743' });

    // A weekly run before the trip is generated: sessions bill, travel waits for the trip.
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const t = await agent.post('/api/invoicing/trips').send({ name: 'Kimberley run', startDate: day(0), endDate: day(2), practitionerIds: [pr.id], travelHours: '3' });
    expect(t.status).toBe(201);
    expect(t.body.trip.travel_hours).toBe('3.00');
    expect((await agent.post('/api/invoicing/trips').send({ name: 'Bad', startDate: day(0), endDate: day(2), travelHours: '-1' })).status).toBe(400);
    await run(agent, day(0), day(2));
    for (const inv of await invoices(agent)) expect(byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR')).toHaveLength(0);

    // Generate the trip: 3 h = 180 min ÷ 3 clients (r1 seen twice counts once) = 60 min each at the MMM7 travel rate.
    const gen = await agent.post(`/api/invoicing/trips/${t.body.trip.id}/generate`);
    expect(gen.status).toBe(201);
    const labs = [];
    for (const inv of await invoices(agent)) labs.push(...byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR'));
    expect(labs).toHaveLength(3);
    for (const l of labs) {
      expect(l).toMatchObject({ unit_price: '145.50', quantity: '1.0000', amount: '145.50' });
      expect(l.calculation.reviewNotes[0]).toMatch(/3\.00 h of travel \(flying \+ driving\) ÷ 3 clients/);
    }
    // Running the week again does not touch the trip's travel.
    await run(agent, day(0), day(2));
    const again = [];
    for (const inv of await invoices(agent)) again.push(...byComp((await detail(agent, inv.id)).lines, 'TRAVEL_LABOUR'));
    expect(again.map((l) => l.amount)).toEqual(['145.50', '145.50', '145.50']);
  });

  test('15 clients, $6,000 eligible → $400 each, grouped per client, reconciles, no duplicates', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const start = day(0), end = day(13);
    const dates = Array.from({ length: 14 }, (_, i) => day(i));
    const pr = await practitioner(org.id, 'Ann Mary', 'Kununurra motel', dates, { remote: true });
    for (let i = 0; i < 15; i++) {
      const id = `k${String(i).padStart(2, '0')}`;
      await profile(agent, id, planManaged(`Kimberley Client ${i}`, 7));
      await event(pr, { clientId: id, clientName: `Kimberley Client ${i}`, date: day(i % 10), start: `${String(8 + (i % 3) * 2).padStart(2, '0')}:00`, location: `${id} community, Kununurra WA 6743` });
    }
    // Client 0 is seen twice — still one invoice and one share.
    await event(pr, { clientId: 'k00', clientName: 'Kimberley Client 0', date: day(11), location: 'k00 community, Kununurra WA 6743' });

    const t = await agent.post('/api/invoicing/trips').send({ name: 'East Kimberley – October 2026', destination: 'Kununurra', startDate: start, endDate: end, practitionerIds: [pr.id] });
    expect(t.status).toBe(201);
    const tripId = t.body.trip.id;
    const cost = async (category, amount, billableMode) => {
      const r = await agent.post(`/api/invoicing/trips/${tripId}/costs`).send({ category, amount, billableMode, description: category, supplier: 'Test' });
      expect(r.status).toBe(201); return r.body.id;
    };
    await cost('FLIGHTS', '3200.00', 'SHARED_BILLABLE');
    await cost('ACCOMMODATION', '2100.00', 'SHARED_BILLABLE');
    await cost('CAR_HIRE', '700.00', 'SHARED_BILLABLE');
    const unclassified = await cost('OTHER', '180.00');

    // Unclassified cost blocks the allocation (sessions still invoice).
    let gen = await agent.post(`/api/invoicing/trips/${tripId}/generate`);
    expect(gen.status).toBe(201);
    let issues = (await agent.get('/api/invoicing/issues')).body.issues;
    expect(issues.map(i => i.issue_type)).toContain('TRIP_COST_INCOMPLETE');
    expect((await db.pool.query(`SELECT COUNT(*)::int AS n FROM invoice_lines WHERE component = 'TRIP_COST'`)).rows[0].n).toBe(0);

    await agent.put(`/api/invoicing/trips/${tripId}/costs/${unclassified}`).send({ billableMode: 'NON_BILLABLE' });
    gen = await agent.post(`/api/invoicing/trips/${tripId}/generate`);
    expect(gen.status).toBe(201);
    expect(gen.body.summary.trip).toMatchObject({ totalCosts: '6180.00', nonBillableCosts: '180.00', eligibleSharedCosts: '6000.00', clientCount: 15, allocated: '6000.00', unallocated: '0.00' });

    const list = await invoices(agent, `?tripId=${tripId}`);
    expect(list).toHaveLength(15);
    let sum = 0;
    for (const inv of list) {
      const d = await detail(agent, inv.id);
      const tc = byComp(d.lines, 'TRIP_COST');
      expect(tc).toHaveLength(1);
      expect(tc[0]).toMatchObject({ amount: '400.00', unit_price: '1.00', quantity: '400.0000', item_code: '15_799_0128_1_3' });
      expect(tc[0].description).toBe('Provider Travel - Non-Labour Costs (East Kimberley – October 2026)');
      expect(tc[0].calculation).toMatchObject({ method: 'EQUAL_PER_CLIENT', eligiblePool: '6000.00', clientCount: 15 });
      expect(byComp(d.lines, 'SESSION').every(s => s.unit_price === '290.99')).toBe(true);
      sum += Math.round(Number(tc[0].amount) * 100);
    }
    expect(sum).toBe(600000);
    expect(byComp((await detail(agent, list.find(i => i.client_id === 'k00').id)).lines, 'SESSION')).toHaveLength(2);

    // Regenerating does not duplicate anything.
    const again = await agent.post(`/api/invoicing/trips/${tripId}/generate`);
    expect(again.body.summary.invoicesCreated).toBe(0);
    const { rows: [{ n }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM invoice_lines WHERE component = 'TRIP_COST' AND line_status = 'ACTIVE'`);
    expect(n).toBe(15);
    const { rows: [{ total }] } = await db.pool.query(`SELECT SUM(amount) AS total FROM trip_allocations WHERE trip_id = $1 AND is_current`, [tripId]);
    expect(total).toBe('6000.00');

    const detailRes = await agent.get(`/api/invoicing/trips/${tripId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.allocationPreview.totals.allocated).toBe('6000.00');
    expect(detailRes.body.sessions).toHaveLength(16);
  });
});

describe('client billing profile + MMM', () => {
  test('MMM is geocoded once, reused, and a manual override needs a reason and is audited', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const p = await profile(agent, 'x', planManaged('Ex', 3));
    expect(p.profile).toMatchObject({ mmm_zone: 3, mmm_source: 'dataset', mmm_dataset_version: 'TEST-SYNTH', mmm_confidence: 'CONFIDENT' });
    expect(p.effectiveMmm).toBe(3);
    const calls = geocodeCalls.length;
    await profile(agent, 'x', { billingNotes: 'n' });
    expect(geocodeCalls.length).toBe(calls);
    expect((await agent.put('/api/invoicing/clients/x/mmm-override').send({ zone: 6 })).status).toBe(400);
    const ov = await agent.put('/api/invoicing/clients/x/mmm-override').send({ zone: 6, reason: 'Service delivered at remote community clinic' });
    expect(ov.body.effectiveMmm).toBe(6);
    const audit = (await agent.get('/api/invoicing/audit?entityType=billing_profile&entityId=x')).body.events;
    expect(audit.map(a => a.action)).toContain('billing_profile.mmm_override');
    // The audit trail is append-only at the database level.
    await expect(db.pool.query(`UPDATE billing_audit_events SET action = 'x'`)).rejects.toThrow(/append-only/);
  });
});

describe('session MMM zone — where the session is delivered (migration 074)', () => {
  test('never above the client\'s own zone: a Perth client seen in Kununurra bills MM1 (30 Nov 2026 rule)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'kx', planManaged('Kim Away', 1)); // home is MM1
    await event(pr, { clientId: 'kx', clientName: 'Kim Away', date: day(0), location: 'Community Hall, Kununurra WA 6743' });
    const summary = await run(agent, day(0), day(0));
    expect(summary.sessionsIncluded).toBe(1);
    const [inv] = await invoices(agent);
    const [sess] = byComp((await detail(agent, inv.id)).lines, 'SESSION');
    expect(sess).toMatchObject({ unit_price: '193.99', mmm_zone: 1 });
    expect(sess.calculation.mmmSource).toMatchObject({ zone: 1, deliveredZone: 7, source: "capped at the client's own zone (MM1)", locality: 'Kununurra', postcode: '6743' });
  });

  test('a suburb straddling a zone boundary is queued, then billed at the zone the owner sets (reason required, audited)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'bd', planManaged('Bal Divis', 2));   // an MM1 client would simply be MM1
    const ev = await event(pr, { clientId: 'bd', clientName: 'Bal Divis', date: day(0), location: '1 Main St, Baldivis WA 6171' });
    const first = await run(agent, day(0), day(0));
    expect(first.sessionsIncluded).toBe(0);
    const issue = (await agent.get('/api/invoicing/issues')).body.issues.find(i => i.issue_type === 'SESSION_MMM_REVIEW');
    expect(issue).toBeTruthy();
    expect(issue.message).toMatch(/Baldivis 6171.*MM1 or MM2/);
    expect(await invoices(agent)).toHaveLength(0);

    // The calendar box describes it: no automatic zone, two candidates.
    const links = (await agent.post('/api/invoicing/events/links').send({ eventIds: [ev] })).body.links[ev];
    expect(links.mmm).toMatchObject({ setZone: null, effectiveZone: null, lookup: { confident: false, zones: [1, 2], suggestedZone: 1 } });

    expect((await agent.put(`/api/invoicing/events/${ev}/mmm`).send({ zone: 1 })).status).toBe(400);
    expect((await agent.put(`/api/invoicing/events/${ev}/mmm`).send({ zone: 9, reason: 'nope' })).status).toBe(400);
    const set = await agent.put(`/api/invoicing/events/${ev}/mmm`).send({ zone: 1, reason: 'Session at the MM1 end of Baldivis' });
    expect(set.status).toBe(200);
    expect(set.body.mmm).toMatchObject({ setZone: 1, setSource: 'OWNER', effectiveZone: 1 });

    const second = await run(agent, day(0), day(0));
    expect(second.sessionsIncluded).toBe(1);
    const [inv] = await invoices(agent);
    const [sess] = byComp((await detail(agent, inv.id)).lines, 'SESSION');
    expect(sess).toMatchObject({ mmm_zone: 1, unit_price: '193.99' });
    expect(sess.calculation.mmmSource).toMatchObject({ zone: 1, source: 'set by owner' });
    const open = (await agent.get('/api/invoicing/issues')).body.issues.filter(i => i.issue_type === 'SESSION_MMM_REVIEW');
    expect(open).toHaveLength(0);
    const audit = (await agent.get(`/api/invoicing/audit?entityType=calendar_event&entityId=${ev}`)).body.events;
    expect(audit.map(a => a.action)).toContain('event.mmm_set');

    // Clearing goes back to the lookup (and so back to the queue).
    await agent.put(`/api/invoicing/events/${ev}/mmm`).send({ zone: null });
    expect((await db.pool.query(`SELECT 1 FROM calendar_event_mmm WHERE event_id = $1`, [ev])).rows).toHaveLength(0);
  });

  test('the client address is needed only in person above metro; online without it bills MM1 (3 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'na', { ...planManaged('No Address', 1), serviceAddress: null });
    await event(pr, { clientId: 'na', clientName: 'No Address', date: day(0), location: 'Microsoft Teams Meeting', extra: { teams: true } });
    await event(pr, { clientId: 'na', clientName: 'No Address', date: day(1), location: 'Community Hall, Kununurra WA 6743' });
    await run(agent, day(0), day(1));
    const issues = (await agent.get('/api/invoicing/issues')).body.issues;
    const addr = issues.filter(i => i.issue_type === 'CLIENT_ADDRESS_MISSING');
    expect(addr).toHaveLength(1);                                    // the in-person remote session only
    const [inv] = await invoices(agent);
    const sessions = byComp((await detail(agent, inv.id)).lines, 'SESSION');
    expect(sessions).toHaveLength(1);                                // the online one, at metro
    expect(sessions[0]).toMatchObject({ mmm_zone: 1, unit_price: '193.99' });
  });

  test('online from the metro base is MM1, even for a remote client (30 Nov 2026 rule)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'th', planManaged('Tele Health', 6));
    await event(pr, { clientId: 'th', clientName: 'Tele Health', date: day(0), location: 'Microsoft Teams Meeting', extra: { teams: true } });
    expect((await run(agent, day(0), day(0))).sessionsIncluded).toBe(1);
    const [inv] = await invoices(agent);
    const [sess] = byComp((await detail(agent, inv.id)).lines, 'SESSION');
    expect(sess).toMatchObject({ mmm_zone: 1, unit_price: '193.99' });
    expect(sess.calculation.mmmSource).toMatchObject({ zone: 1, clientZone: 6, workingFromZone: 1 });
  });

  test('setting a session zone needs manage_billing; the address lookup needs only a sign-in', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { user: owner } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    const ev = await event(pr, { clientId: 'g', clientName: 'Guard', date: day(0), location: 'Perth WA 6000' });
    const { agent: therapist } = await login(app, 'therapist', org.id);
    expect((await therapist.put(`/api/invoicing/events/${ev}/mmm`).send({ zone: 7, reason: 'want more' })).status).toBe(403);
    expect((await request(app).post('/api/mmm-zone/lookup').send({ address: 'Broome WA 6725' })).status).toBe(401);
    const lk = await therapist.post('/api/mmm-zone/lookup').send({ address: '2 Short St, Broome WA 6725' });
    expect(lk.status).toBe(200);
    expect(lk.body).toMatchObject({ zone: 6, confident: true, locality: 'Broome', postcode: '6725' });
    expect(owner.id).toBeTruthy();
  });

  test('a zone picked at booking is kept only when it differs from the address, and leaves with an address change', async () => {
    const SessionMmm = require('../../billing/session-mmm-store');
    const org = await seedOrganisation();
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    const ev = await event(pr, { clientId: 'b', clientName: 'Booked', date: day(0), location: '13 Lecania St, Seville Grove WA 6112' });
    expect(await SessionMmm.recordBookingZone(db.pool, { eventId: ev, zone: 1, address: '13 Lecania St, Seville Grove WA 6112', userId: pr.id })).toBeNull();
    expect((await db.pool.query(`SELECT 1 FROM calendar_event_mmm WHERE event_id = $1`, [ev])).rows).toHaveLength(0);
    expect(await SessionMmm.recordBookingZone(db.pool, { eventId: ev, zone: 2, address: '13 Lecania St, Seville Grove WA 6112', userId: pr.id })).toBe(2);
    const { rows: [row] } = await db.pool.query(`SELECT mmm_zone, source, reason FROM calendar_event_mmm WHERE event_id = $1`, [ev]);
    expect(row).toMatchObject({ mmm_zone: 2, source: 'BOOKING', reason: 'Changed at booking from MM1' });
    expect(await SessionMmm.clearBookingZone(db.pool, { eventId: ev, userId: pr.id })).toBe(true);
    // An owner's zone is not a booking choice: an address change leaves it alone.
    await db.pool.query(`INSERT INTO calendar_event_mmm (event_id, organisation_id, mmm_zone, source, reason) VALUES ($1,$2,3,'OWNER','r')`, [ev, org.id]);
    expect(await SessionMmm.clearBookingZone(db.pool, { eventId: ev, userId: pr.id })).toBe(false);
    expect(await SessionMmm.recordBookingZone(db.pool, { eventId: ev, zone: 5, address: 'x', userId: pr.id })).toBeNull();
    const { rows: [kept] } = await db.pool.query(`SELECT mmm_zone, source FROM calendar_event_mmm WHERE event_id = $1`, [ev]);
    expect(kept).toMatchObject({ mmm_zone: 3, source: 'OWNER' }); // a booking never overwrites the owner
  });
});

describe('non-face-to-face billable time (migration 076)', () => {
  async function nf2fBlock(user, { date, start = '13:00', minutes = 60, clients, timer, kind = 'case-management' }) {
    const startIso = utc(date, start);
    const endIso = new Date(Date.parse(startIso) + minutes * 60000).toISOString();
    const booking = { kind, group: 'nf2f', clientId: clients[0] ? clients[0].clientId : null,
      clientName: clients[0] ? clients[0].clientName : null, clients };
    const { rows: [e] } = await db.pool.query(
      `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, organisation_id, custom_metadata, categories)
       VALUES ($1,'Case Management',$2,$3,'','report','confirmed',$4,$5,'{"Case Management"}') RETURNING id`,
      [user.id, startIso, endIso, user.organisation_id, JSON.stringify({ booking })]);
    if (timer) {
      await db.pool.query(
        `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, run_started_at, accumulated_seconds, limit_seconds, allocation, non_billable_percent)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [e.id, user.organisation_id, user.id, timer.status || 'STOPPED', timer.runStartedAt || null, timer.seconds || 0, minutes * 60,
          timer.allocation ? JSON.stringify(timer.allocation) : null, timer.nonBillable || 0]);
    }
    return e.id;
  }

  // Working from Kununurra (MM7) that day: each client at the lower of MM7 and their own zone (owner, 6 Dec 2026).
  test('timed work is split across the block\'s clients; case management is priced at the lower of the work location and each client\'s zone', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', '2 Messmate Way, Kununurra WA 6743', [day(0)]);
    await profile(agent, 'n1', planManaged('Nina One', 1));
    await profile(agent, 'n7', planManaged('Ned Seven', 7));
    const ev = await nf2fBlock(pr, { date: day(0), clients: [{ clientId: 'n1', clientName: 'Nina One' }, { clientId: 'n7', clientName: 'Ned Seven' }],
      timer: { seconds: 3600, allocation: [{ clientId: 'n1', percent: 40 }, { clientId: 'n7', percent: 40 }], nonBillable: 20 } });
    const summary = await run(agent, day(0), day(0));
    expect(summary.nf2fIncluded).toBe(2);
    const lines = [];
    for (const inv of await invoices(agent)) lines.push(...active((await detail(agent, inv.id)).lines));
    const nf = lines.filter(l => l.component === 'NF2F').sort((a, b) => a.client_id.localeCompare(b.client_id));
    expect(nf.map(l => [l.client_id, l.quantity, l.unit_price, l.amount, l.mmm_zone])).toEqual([
      ['n1', '0.4000', '193.99', '77.60', 1], ['n7', '0.4000', '290.99', '116.40', 7]]);
    expect(nf[0].description).toMatch(/, 24 minutes, Case management \(Occupational Therapy\)$/);
    expect(nf[0].item_code).toBe('15_617_0128_1_3_NF');
    expect(nf[0].calculation).toMatchObject({ method: 'timed_nf2f_share', timedSeconds: 3600, sharePercent: 40, nonBillablePercent: 20, claimType: 'NON_FACE_TO_FACE' });

    // Re-running never duplicates; a new split reprices the drafts in place.
    await db.pool.query(`UPDATE event_billing_timers SET allocation = $2, non_billable_percent = 0 WHERE event_id = $1`,
      [ev, JSON.stringify([{ clientId: 'n1', percent: 100 }, { clientId: 'n7', percent: 0 }])]);
    await run(agent, day(0), day(0));
    const after = [];
    for (const inv of await invoices(agent)) after.push(...active((await detail(agent, inv.id)).lines));
    const nf2 = after.filter(l => l.component === 'NF2F');
    expect(nf2.map(l => [l.client_id, l.amount])).toEqual([['n1', '193.99']]);   // n7's 0% share left its draft
  });

  // Superseded 6 Dec 2026: every kind (resource preparation included) is the lower of the
  // therapist's work-location zone and the client's; working remotely, no client zone holds it.
  test('working from Kununurra: case noting and resource preparation follow the client zone; no client zone holds the work for the address', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', '2 Messmate Way, Kununurra WA 6743', [day(0)]);
    await profile(agent, 'z6', planManaged('Zed Six', 6));
    await profile(agent, 'zn', { ...planManaged('Zoe None', 1), serviceAddress: null });
    const one = (id, name) => [{ clientId: id, clientName: name }];
    const full = { seconds: 3600, allocation: null };
    await nf2fBlock(pr, { date: day(0), start: '08:00', kind: 'case-noting', clients: one('z6', 'Zed Six'), timer: { ...full, allocation: [{ clientId: 'z6', percent: 100 }] } });
    await nf2fBlock(pr, { date: day(0), start: '10:00', kind: 'resource-prep', clients: one('z6', 'Zed Six'), timer: { ...full, allocation: [{ clientId: 'z6', percent: 100 }] } });
    await nf2fBlock(pr, { date: day(0), start: '12:00', kind: 'case-noting', clients: one('zn', 'Zoe None'), timer: { ...full, allocation: [{ clientId: 'zn', percent: 100 }] } });
    await run(agent, day(0), day(0));
    const lines = [];
    for (const inv of await invoices(agent)) lines.push(...active((await detail(agent, inv.id)).lines));
    const nf = lines.filter(l => l.component === 'NF2F').sort((a, b) => Number(b.unit_price) - Number(a.unit_price));
    expect(nf.map(l => [l.client_id, l.unit_price, l.mmm_zone])).toEqual([['z6', '271.59', 6], ['z6', '271.59', 6]]);
    const issues = (await agent.get('/api/invoicing/issues')).body.issues;
    expect(issues.filter(i => i.issue_type === 'CLIENT_ADDRESS_MISSING').map(i => i.client_id)).toEqual(['zn']);
  });

  test('full block bills by the saved allocation; a new allocation reprices the draft', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    for (const [id, name] of [['f1', 'Fay One'], ['f2', 'Fay Two'], ['f3', 'Fay Three']]) await profile(agent, id, planManaged(name, 1));
    const clients = [{ clientId: 'f1', clientName: 'Fay One' }, { clientId: 'f2', clientName: 'Fay Two' }, { clientId: 'f3', clientName: 'Fay Three' }];
    const ev = await nf2fBlock(pr, { date: day(0), minutes: 35, clients, timer: { seconds: 0 } });
    await db.pool.query(`UPDATE event_billing_timers SET resolution = 'FULL_BLOCK', accumulated_seconds = 2100, allocation = $2 WHERE event_id = $1`,
      [ev, JSON.stringify([{ clientId: 'f1', percent: 28.57 }, { clientId: 'f2', percent: 28.57 }, { clientId: 'f3', percent: 42.86 }])]);
    await run(agent, day(0), day(0));
    const nfLines = async () => {
      const out = [];
      for (const inv of await invoices(agent)) out.push(...active((await detail(agent, inv.id)).lines));
      return out.filter(l => l.component === 'NF2F').sort((a, b) => a.client_id.localeCompare(b.client_id));
    };
    let nf = await nfLines();
    expect(nf.map(l => [l.client_id, Number(l.duration_minutes)])).toEqual([['f1', 10], ['f2', 10], ['f3', 15]]);
    expect(nf[2].description).toMatch(/, 15 minutes, Case management \(Occupational Therapy\)$/);
    await db.pool.query(`UPDATE event_billing_timers SET allocation = $2 WHERE event_id = $1`,
      [ev, JSON.stringify([{ clientId: 'f1', percent: 60 }, { clientId: 'f2', percent: 20 }, { clientId: 'f3', percent: 20 }])]);
    await run(agent, day(0), day(0));
    nf = await nfLines();
    expect(nf.map(l => [l.client_id, Number(l.duration_minutes)])).toEqual([['f1', 21], ['f2', 7], ['f3', 7]]);
  });

  test('an edited line is held as edited; a finalised unsent invoice follows the calendar; only a sent one is flagged (5 Dec 2026)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'e', planManaged('Edit Client', 1));
    await profile(agent, 'g', planManaged('Gone Client', 1));
    await profile(agent, 's', planManaged('Sent Client', 1));
    const eEdit = await event(pr, { clientId: 'e', clientName: 'Edit Client', date: day(0), location: 'Base, Perth WA 6000', minutes: 60 });
    const eGone = await event(pr, { clientId: 'g', clientName: 'Gone Client', date: day(1), location: 'Base, Perth WA 6000', minutes: 60 });
    const eSent = await event(pr, { clientId: 's', clientName: 'Sent Client', date: day(1), start: '13:00', location: 'Base, Perth WA 6000', minutes: 60 });
    await run(agent, day(0), day(1));
    const list = await invoices(agent);
    const edit = list.find(i => i.client_id === 'e');
    const gone = list.find(i => i.client_id === 'g');
    const sent = list.find(i => i.client_id === 's');
    const sess = byComp((await detail(agent, edit.id)).lines, 'SESSION')[0];
    expect((await agent.patch(`/api/invoicing/invoices/${edit.id}/lines/${sess.id}`).send({ quantity: '0.9000', reason: 'Owner call' })).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${gone.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${sent.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${sent.id}/mark-sent`).send({ sentTo: 'pm@example.test' })).status).toBe(200);
    const sentBefore = await detail(agent, sent.id);

    await db.pool.query(`UPDATE events SET end_time = end_time - INTERVAL '15 minutes' WHERE id = ANY($1::uuid[])`, [[eEdit, eSent]]);
    await db.pool.query(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [eGone]);
    await run(agent, day(0), day(1));
    const issues = (await agent.get('/api/invoicing/issues')).body.issues;
    const types = issues.map(i => i.issue_type);
    expect(types).not.toContain('CALENDAR_CHANGED_SINCE_EDIT');
    // The edited line keeps the owner's numbers.
    const held = byComp((await detail(agent, edit.id)).lines, 'SESSION')[0];
    expect(held).toMatchObject({ quantity: '0.9000', is_overridden: true });
    // Finalised but never sent, and its only session deleted: the line leaves and it is a draft again.
    const g = await detail(agent, gone.id);
    expect(active(g.lines)).toHaveLength(0);
    expect(g.invoice.status).toBe('DRAFT');
    expect(issues.filter(i => i.invoice_id === gone.id).map(i => i.issue_type)).not.toContain('INVOICED_LINE_DIFFERS');
    // Sent: never changed, flagged.
    const sentAfter = await detail(agent, sent.id);
    expect(sentAfter.invoice.total).toBe(sentBefore.invoice.total);
    const differs = issues.find(i => i.issue_type === 'INVOICED_LINE_DIFFERS' && i.invoice_id === sent.id);
    expect(differs).toBeTruthy();
    expect(differs.message).toContain(sentBefore.invoice.invoice_number);

    // A held edit whose session is then deleted leaves the draft (the owner can restore it).
    await db.pool.query(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [eEdit]);
    await run(agent, day(0), day(1));
    expect(active((await detail(agent, edit.id)).lines)).toHaveLength(0);
  });

  test('no clients = not billable; a running timer is a warning, not a charge; nothing timed bills nothing', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'r1', planManaged('Run One', 1));
    await nf2fBlock(pr, { date: day(0), clients: [], timer: { seconds: 3600 } });
    await nf2fBlock(pr, { date: day(0), start: '15:00', clients: [{ clientId: 'r1', clientName: 'Run One' }],
      timer: { status: 'RUNNING', runStartedAt: new Date(), seconds: 0 } });
    await nf2fBlock(pr, { date: day(0), start: '17:00', clients: [{ clientId: 'r1', clientName: 'Run One' }], timer: { seconds: 0 } });
    const summary = await run(agent, day(0), day(0));
    expect(summary.nf2fIncluded).toBe(0);
    expect(await invoices(agent)).toHaveLength(0);
    const types = (await agent.get('/api/invoicing/issues')).body.issues.map(i => i.issue_type);
    expect(types).toContain('NF2F_TIMER_RUNNING');
  });

  test('a forgotten timer stops itself at the block length and bills exactly that', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'f1', planManaged('Forgot One', 1));
    const ev = await nf2fBlock(pr, { date: day(0), minutes: 30, clients: [{ clientId: 'f1', clientName: 'Forgot One' }],
      timer: { status: 'RUNNING', runStartedAt: new Date(Date.now() - 5 * 3600000), seconds: 0 } });
    expect((await run(agent, day(0), day(0))).nf2fIncluded).toBe(1);
    const [inv] = await invoices(agent);
    const [line] = active((await detail(agent, inv.id)).lines).filter(l => l.component === 'NF2F');
    expect(line).toMatchObject({ quantity: '0.5000', amount: '97.00' });
    const { rows: [t] } = await db.pool.query(`SELECT status, auto_stopped, accumulated_seconds FROM event_billing_timers WHERE event_id = $1`, [ev]);
    expect(t).toEqual({ status: 'STOPPED', auto_stopped: true, accumulated_seconds: 1800 });
  });
});

describe('send selected — finalise and email each ticked invoice exactly once (migration 091)', () => {
  beforeEach(() => { MAIL.sent.length = 0; MAIL.fail = false; MAIL.configured = true; });

  async function threeDrafts() {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'Send P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 's1', planManaged('Send One', 1, 'Alpha PM'));
    await profile(agent, 's2', planManaged('Send Two', 1, 'Beta PM'));
    await profile(agent, 's3', { ...planManaged('Send Three', 1, 'Gamma PM'), payerEmail: '' });
    await event(pr, { clientId: 's1', clientName: 'Send One', date: day(0), start: '09:00', location: 'Base, Perth WA 6000' });
    await event(pr, { clientId: 's2', clientName: 'Send Two', date: day(0), start: '11:00', location: 'Base, Perth WA 6000' });
    await event(pr, { clientId: 's3', clientName: 'Send Three', date: day(0), start: '13:00', location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(0));
    const list = await invoices(agent);
    const by = Object.fromEntries(list.map((i) => [i.client_id, i]));
    return { agent, app, org, by };
  }

  test('ticked drafts are finalised and emailed; no address is skipped; a second press sends nothing again', async () => {
    const { agent, by } = await threeDrafts();
    const ids = [by.s1.id, by.s2.id, by.s3.id];
    const r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sent: 2, skipped: 1, failed: 0 });
    expect(r.body.results.find((x) => x.id === by.s3.id)).toMatchObject({ outcome: 'skipped', code: 'NO_EMAIL' });
    expect(MAIL.sent.map((m) => m.to).sort()).toEqual(['alpha@pm.test', 'beta@pm.test']);
    expect(MAIL.sent[0].attachments[0].contentType).toBe('application/pdf');
    const d1 = (await detail(agent, by.s1.id)).invoice;
    expect(d1).toMatchObject({ status: 'SENT', sent_status: 'SENT', sent_to: 'alpha@pm.test' });

    const again = await agent.post('/api/invoicing/invoices/send-batch').send({ ids });
    expect(again.body).toMatchObject({ sent: 0 });
    expect(again.body.results.filter((x) => x.code === 'ALREADY_SENT')).toHaveLength(2);
    expect(MAIL.sent).toHaveLength(2);

    // The single Email button refuses a second send unless it is a deliberate resend.
    expect((await agent.post(`/api/invoicing/invoices/${by.s1.id}/email`).send({})).status).toBe(409);
    const re = await agent.post(`/api/invoicing/invoices/${by.s1.id}/email`).send({ resend: true });
    expect(re.body).toMatchObject({ sent: true });
    expect(MAIL.sent).toHaveLength(3);
  });

  test('an unticked invoice is left alone; a failed send is recorded and can be retried', async () => {
    const { agent, by } = await threeDrafts();
    MAIL.fail = true;
    const r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [by.s1.id] });
    expect(r.body).toMatchObject({ sent: 0, failed: 1 });
    expect(r.body.results[0].message).toMatch(/could not be sent/);
    let d = (await detail(agent, by.s1.id)).invoice;
    expect(d).toMatchObject({ status: 'READY', sent_status: 'FAILED' });
    expect((await detail(agent, by.s2.id)).invoice.status).toBe('DRAFT');      // not ticked: untouched

    MAIL.fail = false;
    const retry = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [by.s1.id] });
    expect(retry.body).toMatchObject({ sent: 1 });
    d = (await detail(agent, by.s1.id)).invoice;
    expect(d.sent_status).toBe('SENT');
  });

  test('two sends at once email once; nothing is sent when email is not set up; guards hold', async () => {
    const { agent, app, org, by } = await threeDrafts();
    await agent.post(`/api/invoicing/invoices/${by.s1.id}/finalise`);
    const [a, b] = await Promise.all([
      agent.post(`/api/invoicing/invoices/${by.s1.id}/email`).send({}),
      agent.post(`/api/invoicing/invoices/${by.s1.id}/email`).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(MAIL.sent).toHaveLength(1);

    MAIL.configured = false;
    const off = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [by.s2.id] });
    expect(off.status).toBe(409);
    expect((await detail(agent, by.s2.id)).invoice.status).toBe('DRAFT');

    expect((await agent.post('/api/invoicing/invoices/send-batch').send({ ids: ['nope'] })).status).toBe(400);
    const { agent: therapist } = await login(app, 'therapist', org.id);
    expect((await therapist.post('/api/invoicing/invoices/send-batch').send({ ids: [by.s2.id] })).status).toBe(403);
  });
});

describe('Xero copy — same number, AUTHORISED, exactly once (migration 092)', () => {
  const XP = require('../../billing/xero-invoice-push');
  function fakeXero() {
    const X = { invoices: [], contacts: [{ ContactID: 'c-alpha', Name: 'Alpha PM', ContactStatus: 'ACTIVE' }], posts: [], voids: [], keys: [], loseResponse: false, roundOff: 0 };
    X.client = {
      tenant: async () => 'tenant-1',
      findInvoiceByNumber: async (_o, n) => X.invoices.filter((i) => i.InvoiceNumber === n),
      getInvoices: async (_o, ids) => X.invoices.filter((i) => ids.includes(i.InvoiceID)),
      findContacts: async (_o, name) => X.contacts.filter((c) => c.Name === name),
      createContact: async () => { throw new Error('not allowed in test'); },
      createInvoice: async (_o, p, key) => {
        X.posts.push(p); X.keys.push(key);
        // Xero's idempotency: the same key returns the same invoice.
        let inv = X.invoices.find((i) => i._key === key);
        if (!inv) {
          const total = p.LineItems.reduce((a, l) => a + Math.round(l.LineAmount * 100), 0) / 100 + X.roundOff;
          inv = { InvoiceID: 'x-' + (X.invoices.length + 1), InvoiceNumber: p.InvoiceNumber, Type: 'ACCREC', Status: p.Status,
            Contact: p.Contact, Total: total.toFixed(2), AmountPaid: 0, _key: key };
          X.invoices.push(inv);
        }
        if (X.loseResponse) { X.loseResponse = false; const e = new Error('timeout'); e.code = 'ECONNABORTED'; throw e; }
        return inv;
      },
      voidInvoice: async (_o, id) => { X.voids.push(id); const i = X.invoices.find((x) => x.InvoiceID === id); if (i) i.Status = 'VOIDED'; return i; },
    };
    XP.setClient(X.client);
    return X;
  }
  const ENV = { ENABLE_XERO_WRITE: process.env.ENABLE_XERO_WRITE, ENABLE_XERO_INVOICE_PUSH: process.env.ENABLE_XERO_INVOICE_PUSH };
  beforeEach(() => { MAIL.sent.length = 0; MAIL.fail = false; MAIL.configured = true; process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true'; });
  afterAll(() => { Object.entries(ENV).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; }); XP.setClient(null); });

  async function oneDraft(pm = 'Alpha PM') {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' });
    const pr = await practitioner(org.id, 'Xero P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'x1', planManaged('Xero Client', 1, pm));
    await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(0), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    return { agent, app, org, inv };
  }

  test('send copies to Xero first (same number, AUTHORISED, GST-free, no Xero email); a lost response and a resend never duplicate', async () => {
    const X = fakeXero();
    const { agent, inv } = await oneDraft();
    X.loseResponse = true;                                   // Xero created it but the answer was lost
    let r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    expect(r.body).toMatchObject({ sent: 0, failed: 1 });
    expect(MAIL.sent).toHaveLength(0);                       // no email until Xero has it
    r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    expect(r.body).toMatchObject({ sent: 1 });
    expect(X.invoices).toHaveLength(1);                      // adopted by number, not created twice
    const p = X.posts[0];
    expect(p).toMatchObject({ Type: 'ACCREC', Status: 'AUTHORISED', InvoiceNumber: inv.invoice_number, LineAmountTypes: 'Exclusive', Contact: { ContactID: 'c-alpha' } });
    expect(p.LineItems[0]).toMatchObject({ AccountCode: '200', TaxType: 'EXEMPTOUTPUT', Quantity: 1, UnitAmount: 161.66, LineAmount: 161.66 });   // exact time, qty 1 (4 Dec 2026)
    expect(p.LineItems[0].Description).toMatch(/0\.83 h × \$193\.99\/h$/);
    expect(new Set(X.keys).size).toBe(1);                    // one idempotency key for the invoice

    // Sending again (deliberate resend) does not touch Xero again.
    await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ resend: true });
    expect(X.posts).toHaveLength(1);
    const { rows: [link] } = await db.pool.query(`SELECT state, xero_invoice_id FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
    expect(link).toEqual({ state: 'PUSHED', xero_invoice_id: 'x-1' });
  });

  test('a line from an earlier rounding rule still goes to Xero as quantity 1 at its own amount, so the totals match (4 Dec 2026)', async () => {
    const X = fakeXero();
    const { agent, inv } = await oneDraft();
    const line = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    await db.pool.query(`UPDATE invoice_lines SET quantity = 0.83, amount = 161.01 WHERE id = $1`, [line.id]);
    await db.pool.query(`UPDATE invoices SET subtotal = 161.01, total = 161.01 WHERE id = $1`, [inv.id]);
    const r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    expect(r.body).toMatchObject({ sent: 1 });
    expect(X.posts[0].LineItems[0]).toMatchObject({ Quantity: 1, UnitAmount: 161.01, LineAmount: 161.01 });
  });

  test('a number Xero already uses for something else stops the send', async () => {
    const X = fakeXero();
    const { agent, inv } = await oneDraft();
    X.invoices.push({ InvoiceID: 'other', InvoiceNumber: inv.invoice_number, Type: 'ACCREC', Status: 'AUTHORISED', Contact: { ContactID: 'someone' }, Total: '5.00' });
    let r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    expect(r.body.results[0]).toMatchObject({ outcome: 'failed', code: 'XERO_NUMBER_CLASH' });
    expect(MAIL.sent).toHaveLength(0);
  });

  test('a payer that is not a contact in Xero stops the send', async () => {
    const Y = fakeXero();
    const b = await oneDraft('Unknown PM');
    const r = await b.agent.post('/api/invoicing/invoices/send-batch').send({ ids: [b.inv.id] });
    expect(r.body.results[0]).toMatchObject({ outcome: 'failed', code: 'XERO_CONTACT_MISSING' });
    expect(r.body.results[0].message).toMatch(/not a contact in Xero/);
    expect(Y.posts).toHaveLength(0);
  });

  test('a total Xero works out differently is voided straight away and not emailed', async () => {
    const X = fakeXero();
    X.roundOff = 0.01;
    const { agent, inv } = await oneDraft();
    const r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    expect(r.body.results[0]).toMatchObject({ outcome: 'failed', code: 'XERO_TOTAL_MISMATCH' });
    expect(X.voids).toEqual(['x-1']);
    expect(MAIL.sent).toHaveLength(0);
  });

  test('payments come from Xero; manual payments are refused; void voids Xero first and stops when Xero has payments', async () => {
    const X = fakeXero();
    const { agent, inv } = await oneDraft();
    await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/payments`).send({ amount: '10.00', paidOn: day(5) })).status).toBe(409);

    X.invoices[0].AmountPaid = 100;
    let s = await agent.post('/api/invoicing/xero/sync-payments');
    expect(s.body).toMatchObject({ checked: 1, updated: 1 });
    let d = (await detail(agent, inv.id)).invoice;
    expect(d).toMatchObject({ status: 'PART_PAID', amount_paid: '100.00' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'wrong client' })).status).toBe(409);

    X.invoices[0].AmountPaid = 0;
    await agent.post('/api/invoicing/xero/sync-payments');
    d = (await detail(agent, inv.id)).invoice;
    expect(d).toMatchObject({ status: 'SENT', amount_paid: '0.00' });
    const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'wrong client' });
    expect(v.status).toBe(200);
    expect(X.voids).toEqual(['x-1']);
    expect((await db.pool.query(`SELECT state FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id])).rows[0].state).toBe('VOIDED');
  });

  test('review fixes: a copy whose id was lost is still voided; a send that never finished needs a deliberate resend; a copy in flight is not pushed twice', async () => {
    const X = fakeXero();
    const { agent, inv } = await oneDraft();
    X.loseResponse = true;
    await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });   // Xero has it; Opal only knows FAILED
    let { rows: [link] } = await db.pool.query(`SELECT state, xero_invoice_id FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
    expect(link).toEqual({ state: 'FAILED', xero_invoice_id: null });
    const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'wrong client' });
    expect(v.status).toBe(200);
    expect(X.voids).toEqual(['x-1']);                 // found by number and voided, not left live

    // A copy already in flight (PENDING, fresh) is refused rather than pushed again.
    const b = await oneDraft();
    await b.agent.post(`/api/invoicing/invoices/${b.inv.id}/finalise`);
    await db.pool.query(`INSERT INTO xero_invoice_links (invoice_id, organisation_id, xero_tenant_id, invoice_number, idempotency_key, state)
                         SELECT id, organisation_id, 'tenant-1', invoice_number || '-b', 'k', 'PENDING' FROM invoices WHERE id = $1`, [b.inv.id]);
    expect((await b.agent.post(`/api/invoicing/invoices/${b.inv.id}/xero`)).body.code).toBe('XERO_PENDING');
    expect((await b.agent.post(`/api/invoicing/invoices/${b.inv.id}/void`).send({ reason: 'test' })).body.code).toBe('XERO_PENDING');

    // A send that started long ago and never finished: no automatic resend.
    process.env.ENABLE_XERO_INVOICE_PUSH = 'false';
    const c = await oneDraft();
    await c.agent.post(`/api/invoicing/invoices/${c.inv.id}/finalise`);
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - interval '1 hour' WHERE id = $1`, [c.inv.id]);
    const r = await c.agent.post('/api/invoicing/invoices/send-batch').send({ ids: [c.inv.id] });
    expect(r.body.results[0]).toMatchObject({ outcome: 'skipped', code: 'SEND_OUTCOME_UNKNOWN' });
    expect((await c.agent.post(`/api/invoicing/invoices/${c.inv.id}/email`).send({})).body.code).toBe('SEND_OUTCOME_UNKNOWN');
    expect((await c.agent.post(`/api/invoicing/invoices/${c.inv.id}/email`).send({ resend: true })).body).toMatchObject({ sent: true });
  });

  test('review fixes: Opal payments block the copy; credits in Xero count as paid; Xero is not voided when Opal would refuse', async () => {
    const X = fakeXero();
    process.env.ENABLE_XERO_INVOICE_PUSH = 'false';
    const { agent, inv } = await oneDraft();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    await agent.post(`/api/invoicing/invoices/${inv.id}/payments`).send({ amount: '10.00', paidOn: day(5) });
    process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).body.code).toBe('XERO_HAS_OPAL_PAYMENTS');
    expect(X.posts).toHaveLength(0);

    const b = await oneDraft();
    await b.agent.post('/api/invoicing/invoices/send-batch').send({ ids: [b.inv.id] });
    const xi = X.invoices[X.invoices.length - 1];
    xi.AmountPaid = 0; xi.AmountCredited = Number(xi.Total); xi.AmountDue = 0;   // fully credited in Xero
    await b.agent.post('/api/invoicing/xero/sync-payments');
    expect((await detail(b.agent, b.inv.id)).invoice.status).toBe('PAID');
    // Opal refuses the void (it now shows money against it), so Xero is not touched.
    const v = await b.agent.post(`/api/invoicing/invoices/${b.inv.id}/void`).send({ reason: 'wrong client' });
    expect(v.status).toBe(409);
    expect(X.voids).toEqual([]);
  });

  // ── Copy to Xero on an invoice sent before the copy was on (23 Dec 2026) ──
  async function sentWithoutCopy(pm) {
    process.env.ENABLE_XERO_INVOICE_PUSH = 'false';
    const d = await oneDraft(pm);
    expect((await d.agent.post('/api/invoicing/invoices/send-batch').send({ ids: [d.inv.id] })).body).toMatchObject({ sent: 1 });
    process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    MAIL.sent.length = 0;
    return { ...d, copy: () => d.agent.post(`/api/invoicing/invoices/${d.inv.id}/xero`) };
  }
  const sentFacts = async (id) => (await db.pool.query(
    `SELECT invoice_number, status, sent_status, sent_at, sent_to, email_send_count, email_attempted_at, sms_status, issue_date, due_date, total FROM invoices WHERE id = $1`, [id])).rows[0];

  test('Copy to Xero: one invoice in Xero however often it is pressed, and nothing is emailed', async () => {
    const X = fakeXero();
    const { agent, app, org, inv, copy } = await sentWithoutCopy();
    const before = await sentFacts(inv.id);
    const both = await Promise.all([copy(), copy()]);                       // two presses at once
    expect(both.some((r) => r.status === 200)).toBe(true);
    both.filter((r) => r.status !== 200).forEach((r) => expect(r.body.code).toBe('XERO_PENDING'));
    expect((await copy()).body).toMatchObject({ state: 'PUSHED', already: true });
    expect(X.posts).toHaveLength(1);
    expect(X.posts[0]).toMatchObject({ InvoiceNumber: inv.invoice_number, Status: 'AUTHORISED' });
    expect(MAIL.sent).toHaveLength(0);
    expect(await sentFacts(inv.id)).toEqual(before);                        // number, dates, total and send record untouched
    expect((await detail(agent, inv.id)).invoice.xero_state).toBe('PUSHED');

    const { agent: therapist } = await login(app, 'therapist', org.id);
    expect((await therapist.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(403);
    const other = await seedOrganisation();
    const { agent: stranger } = await login(app, 'owner', other.id);
    expect((await stranger.post(`/api/invoicing/invoices/${inv.id}/xero`).send({})).status).not.toBe(200);
    expect(X.posts).toHaveLength(1);
  });

  test('Copy to Xero: a lost answer, then a retry, adopts the copy', async () => {
    const X = fakeXero();
    const a = await sentWithoutCopy();
    X.loseResponse = true;
    expect((await a.copy()).status).toBe(502);
    expect((await a.copy()).body).toMatchObject({ state: 'PUSHED', adopted: true });
    expect(X.invoices).toHaveLength(1);
    expect(MAIL.sent).toHaveLength(0);
  });

  test('Copy to Xero: the number at another amount in Xero is refused; the same invoice typed in by hand is adopted', async () => {
    const X = fakeXero();
    const b = await sentWithoutCopy();
    const byHand = { InvoiceID: 'hand', InvoiceNumber: b.inv.invoice_number, Type: 'ACCREC', Status: 'AUTHORISED', Contact: { ContactID: 'c-alpha' }, Total: '5.00' };
    X.invoices.push(byHand);
    expect((await b.copy()).body).toMatchObject({ code: 'XERO_NUMBER_CLASH', error: expect.stringMatching(/different contact or amount/) });
    byHand.Total = (await sentFacts(b.inv.id)).total;
    expect((await b.copy()).body).toMatchObject({ adopted: true, xeroInvoiceId: 'hand' });
    expect(X.posts).toHaveLength(0);
    expect(MAIL.sent).toHaveLength(0);
  });

  test('Copy to Xero: a missing contact or account code says what to do, sends nothing, and works once fixed', async () => {
    const X = fakeXero();
    const c = await sentWithoutCopy('Unknown PM');
    let r = await c.copy();
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'XERO_CONTACT_MISSING', error: expect.stringMatching(/not a contact in Xero yet.*try again/) });
    expect(r.body.error).not.toMatch(/send again/);                          // it has already gone to the client
    X.contacts.push({ ContactID: 'c-unknown', Name: 'Unknown PM', ContactStatus: 'ACTIVE' });
    expect((await c.agent.put('/api/invoicing/settings').send({ xeroSalesAccountCode: '', expected: { xeroSalesAccountCode: '200' } })).status).toBe(200);
    r = await c.copy();
    expect(r.body.code).toBe('XERO_NOT_SET_UP');
    expect(X.posts).toHaveLength(0);
    expect((await c.agent.put('/api/invoicing/settings').send({ xeroSalesAccountCode: '260', expected: { xeroSalesAccountCode: null } })).status).toBe(200);
    expect((await c.copy()).status).toBe(200);
    expect(X.posts[0].LineItems[0].AccountCode).toBe('260');
    expect(MAIL.sent).toHaveLength(0);
  });

  test('switched off: nothing goes to Xero and emailing works as before; the old Accounting draft door closes when on', async () => {
    const X = fakeXero();
    process.env.ENABLE_XERO_INVOICE_PUSH = 'false';
    const { agent, inv } = await oneDraft();
    const r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    expect(r.body).toMatchObject({ sent: 1 });
    expect(X.posts).toHaveLength(0);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).body.code).toBe('XERO_PUSH_DISABLED');
  });
});

describe('Billing settings: a form left open never puts back an old invoice number (23 Dec 2026)', () => {
  const next = async (orgId) => Number((await db.pool.query(`SELECT next_invoice_number FROM billing_settings WHERE organisation_id = $1`, [orgId])).rows[0].next_invoice_number);
  const Settings = require('../../billing/billing-settings');

  test('the account code saves alone; a stale or unproven number is refused whole; a current one saves', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const put = (b) => agent.put('/api/invoicing/settings').send(b);
    const loaded = (await agent.get('/api/invoicing/settings')).body.settings;
    await db.pool.query(`UPDATE billing_settings SET next_invoice_number = next_invoice_number + 5 WHERE organisation_id = $1`, [org.id]);   // five finalised meanwhile
    const now = loaded.nextInvoiceNumber + 5;

    expect((await put({ xeroSalesAccountCode: '260', expected: { xeroSalesAccountCode: null } })).status).toBe(200);
    expect(await next(org.id)).toBe(now);

    // The old whole form (no loaded values), and an edit based on the old number: refused, nothing half-saved.
    for (const body of [
      { nextInvoiceNumber: loaded.nextInvoiceNumber, xeroSalesAccountCode: '999' },
      { nextInvoiceNumber: 500, xeroSalesAccountCode: '999', expected: { nextInvoiceNumber: loaded.nextInvoiceNumber, xeroSalesAccountCode: '260' } },
    ]) {
      const r = await put(body);
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ code: 'SETTINGS_CHANGED', error: expect.stringMatching(/Next invoice number.*Nothing was saved/) });
    }
    expect(await next(org.id)).toBe(now);
    expect((await agent.get('/api/invoicing/settings')).body.settings.xeroSalesAccountCode).toBe('260');

    // Another field changed by someone else is not overwritten either.
    expect((await put({ xeroSalesAccountCode: '300', expected: { xeroSalesAccountCode: null } })).body.code).toBe('SETTINGS_CHANGED');
    // On purpose, from the current number: saved.
    expect((await put({ nextInvoiceNumber: 500, expected: { nextInvoiceNumber: now } })).status).toBe(200);
    expect(await next(org.id)).toBe(500);
    const { agent: therapist } = await login(app, 'therapist', org.id);
    expect((await therapist.put('/api/invoicing/settings').send({ xeroSalesAccountCode: '1' })).status).toBe(403);
  });

  test('a number being taken at the same moment is waited for, then the stale save is refused', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const was = (await agent.get('/api/invoicing/settings')).body.settings.nextInvoiceNumber;
    const tx = await db.pool.connect();
    let r;
    try {
      await tx.query('BEGIN');
      await Settings.allocateInvoiceNumber(tx, org.id);                      // finalising: has the row, not committed yet
      const saving = agent.put('/api/invoicing/settings').send({ nextInvoiceNumber: 2, expected: { nextInvoiceNumber: was } }).then((x) => x);
      await new Promise((ok) => setTimeout(ok, 300));
      await tx.query('COMMIT');
      r = await saving;
    } finally { tx.release(); }
    expect(r.body.code).toBe('SETTINGS_CHANGED');
    expect(await next(org.id)).toBe(was + 1);
  });
});

describe('Billing settings: a save touches only the fields it names (1 Jan 2027)', () => {
  test('fields the screen no longer shows keep their stored values; blank details say what will be printed', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.get('/api/invoicing/settings');
    await db.pool.query(
      `UPDATE billing_settings SET payment_terms_days = 21, return_travel_payable = TRUE, default_trip_allocation_method = 'PER_SESSION',
              invoice_footer = 'ZZ footer', session_description = 'ZZ session', timezone = 'Australia/Sydney', default_tax_treatment = 'GST_10_EXCLUSIVE',
              payment_details = 'ZZ bank', xero_tax_type_gst = 'ZZTAX', completion_rule = 'EXPLICIT_ONLY', splose_invoice_check = FALSE
        WHERE organisation_id = $1`, [org.id]);
    const row = async () => (await db.pool.query(`SELECT * FROM billing_settings WHERE organisation_id = $1`, [org.id])).rows[0];
    const before = await row();
    expect((await agent.put('/api/invoicing/settings').send({ autoDraftsEnabled: false, expected: { autoDraftsEnabled: true } })).status).toBe(200);
    const after = await row();
    for (const r of [before, after]) { delete r.updated_at; delete r.updated_by_user_id; }
    expect(after).toEqual({ ...before, auto_drafts_enabled: false });

    const Settings = require('../../billing/billing-settings');
    const { defaults } = (await agent.get('/api/invoicing/settings')).body;
    await db.pool.query(`UPDATE billing_settings SET payment_details = NULL WHERE organisation_id = $1`, [org.id]);
    expect(await Settings.businessProfile(db.pool, org.id)).toMatchObject(defaults);
  });
});

describe('Billing settings and rate cards: who the server lets in (23 Dec 2026)', () => {
  test('only the owner by role; every other role and a signed-out caller are refused on every route, and nothing changes', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent: owner } = await login(app, 'owner', org.id);
    const first = await owner.get('/api/invoicing/settings');
    expect(first.status).toBe(200);
    const card = first.body.rateCards[0];
    const routes = [['get', '/settings'], ['put', '/settings', { paymentDetails: 'ZZ changed', xeroSalesAccountCode: '999' }],
      ['get', '/rate-cards'], ['post', '/rate-cards', { ...card, name: 'ZZ' }], ['put', `/rate-cards/${card.id}`, { effectiveTo: day(1) }]];
    const callers = [['signed out', request(app), 401]];
    for (const role of ['admin', 'therapist', 'read_only', 'pre_employee']) callers.push([role, (await login(app, role, org.id)).agent, 403]);
    for (const [who, agent, status] of callers) {
      for (const [method, url, body] of routes) {
        const r = await agent[method]('/api/invoicing' + url).send(body);
        expect([who, method, url, r.status]).toEqual([who, method, url, status]);
        expect(JSON.stringify(r.body)).not.toMatch(/paymentDetails|rateCards|xeroSalesAccountCode/);
      }
    }
    const after = (await owner.get('/api/invoicing/settings')).body;
    expect(after.settings).toEqual(first.body.settings);
    expect(after.rateCards).toEqual(first.body.rateCards);
  });
});

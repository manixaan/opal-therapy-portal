'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — Needs attention: every item type, fixed from the
 * list (inline fix / Fix / Dismiss) AND from the calendar, then done WRONG.
 *
 * Real Postgres (own DB: DB_NAME=therapy_scheduler_wfa_att). Maps and Splose are
 * faked; no write to Splose, Outlook, Xero or mail can happen from here.
 * Every scenario runs 3 rounds with fresh data (test.each([1,2,3])).
 *
 * Tests named "[BUG ATTENTION-n]" are expected to FAIL until the bug is fixed.
 * Tests named "[DECISION ATTENTION-n]" pin today's behaviour for the owner to rule on.
 */

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool, listen, closeServers } = require('./helpers');
const { setMapsProvider } = require('../../billing/maps-adapter');
const DR = require('../../billing/day-route');
const RJ = require('../../billing/run-jobs');
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });

const PASSWORD = 'WfaPass1!';
const ROUNDS = [1, 2, 3];

const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-WFA'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-WFA', 'synthetic test squares', TRUE) RETURNING id`);
  for (let k = 1; k <= 7; k++) {
    const x0 = 100 + 2 * k, x1 = x0 + 1;
    const coords = Float64Array.from([x0, -20, x0, -19, x1, -19, x1, -20, x0, -20]);
    await db.pool.query(
      `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords)
       VALUES ($1,$2,0,$3,-20,$4,-19,$5)`, [ds.id, k, x0, x1, Buffer.from(coords.buffer)]);
  }
}
// Geocodes only "Zone MMn" test addresses and real-looking WA/Perth ones; "zzqx" never resolves or routes. A "zzqx Rd, Perth WA 6000" still names a
// place (suburb + postcode), so it reaches routing and fails there [ATTENTION-5]; text that names no place is main's EVENT_NO_LOCATION (B101/B302).
setMapsProvider({
  async geocode(address) {
    const m = /Zone MM(\d)/.exec(address);
    if (m) return { ...zonePoint(Number(m[1])), precise: true, provider: 'test' };
    if (/zzqx/i.test(address)) return null;
    return { lng: 115.86, lat: -31.95, precise: true, provider: 'test' };
  },
  async route(o, d) {
    if (/zzqx/i.test(String(o && (o.address || o)) + String(d && (d.address || d)))) return null;
    return { minutes: 10, km: 8, provider: 'test_routes' };
  },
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
  // One long-lived 127.0.0.1 listener per app (helpers.listen, TIMESHEETS-9): no stray 404s from supertest's per-request servers.
  if (!app.__srv) app.__srv = await listen(app);
  const agent = request.agent(app.__srv);
  const lr = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  if (lr.status !== 200) {
    const { rows } = await db.pool.query(`SELECT id, is_active, account_status FROM users WHERE id = $1`, [user.id]);
    throw new Error(`login ${lr.status} ${lr.text && lr.text.slice(0, 200)} user=${JSON.stringify(rows)} db=${db.pool.options.database}`);
  }
  return { agent, user };
}

function perthYmd(d) { return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); }
const anchor = new Date(Date.now() - 21 * 86400000);
const dow = new Date(perthYmd(anchor) + 'T00:00:00Z').getUTCDay();
const MON = new Date(Date.parse(perthYmd(anchor) + 'T00:00:00Z') - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
const day = n => new Date(Date.parse(MON + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();
const later = () => new Date(Date.now() + 5000);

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
    [user.id, clientName || 'Session', s, e, location ?? `${clientName} home, Perth WA 6000`, clientId, clientName, user.organisation_id,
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
const planManaged = (name, zone) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM${zone}` });

// Early intervention by age (7 Dec 2026): fixtures are adults unless a test says otherwise.
const ADULT_DOB = '1980-01-01';
async function profile(agent, clientId, body) { const r = await agent.put(`/api/invoicing/clients/${clientId}`).send({ dateOfBirth: ADULT_DOB, ...body }); expect({ status: r.status, body: r.body, text: r.text && r.text.slice(0, 200) }).toMatchObject({ status: 200 }); return r.body; }
async function run(agent, from, to) { const r = await agent.post('/api/invoicing/runs').send({ from, to }); expect({ status: r.status, body: r.body, text: r.text && r.text.slice(0, 200) }).toMatchObject({ status: 201 }); return r.body.summary; }
async function openIssues(agent, type) { const r = await agent.get('/api/invoicing/issues'); expect({ status: r.status, body: r.body, text: r.text && r.text.slice(0, 200) }).toMatchObject({ status: 200 }); return r.body.issues.filter(i => (!type || i.issue_type === type) && i.status === 'OPEN'); }
async function issueRow(id) { const { rows: [r] } = await db.pool.query(`SELECT status, resolution_note FROM billing_issues WHERE id = $1`, [id]); return r; }
async function waitJob(agent, jobId) {
  for (let i = 0; i < 150; i++) {
    const r = await agent.get(`/api/invoicing/runs/jobs/${jobId}`);
    expect({ status: r.status, body: r.body }).toMatchObject({ status: 200 });
    if (r.body.state !== 'RUNNING') return r.body;
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error('job did not finish');
}
async function activeLines(eventId, component = 'SESSION') {
  const { rows } = await db.pool.query(
    `SELECT l.*, i.status AS invoice_status FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.calendar_event_id = $1 AND l.component = $2 AND l.line_status = 'ACTIVE'`, [eventId, component]);
  return rows;
}
const locOf = async id => (await db.pool.query(`SELECT location FROM events WHERE id = $1`, [id])).rows[0].location;
async function calendarEdit(eventId, sql, params = []) {
  // What the calendar's own save does to the row; the migration-105 trigger queues it.
  await db.pool.query(`UPDATE events SET ${sql}, updated_at = NOW() WHERE id = $1`, [eventId, ...params]);
}
async function tick() { return RJ.dirtyTick({ pool: db.pool, now: later() }); }
async function settleJobs() {
  for (let i = 0; i < 100 && [...RJ._jobs.values()].some(j => j.state === 'RUNNING'); i++) await new Promise(r => setTimeout(r, 100));
}

beforeAll(async () => { await seedMmmDataset(); });
afterEach(async () => { await settleJobs(); await closeServers(); });
beforeEach(async () => { await settleJobs(); await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(async () => {
  await settleJobs();
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-WFA'`);
  await closePool();
});

// ───────────────────────────────────────────────────────────────────────────
describe('guards on every Needs attention endpoint', () => {
  test.each(ROUNDS)('wrong role 403, other organisation 404, bad / unknown id 404 (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const ther = await login(app, 'therapist', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'g1', planManaged('Gus One', 1));
    await session_(pr, { clientId: 'g1', clientName: 'Gus One', date: day(0), location: '' });
    await run(agent, day(0), day(4));
    const [it] = await openIssues(agent, 'EVENT_NO_LOCATION');
    expect(it).toBeTruthy();
    expect((await ther.agent.get('/api/invoicing/issues')).status).toBe(403);
    expect((await ther.agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(403);
    expect((await ther.agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '1 Way St, Perth WA 6000' })).status).toBe(403);
    expect((await ther.agent.post(`/api/invoicing/issues/${it.id}/reprocess`).send({})).status).toBe(403);
    const other = await seedOrganisation('Other org');
    const o = await login(app, 'owner', other.id);
    expect((await o.agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(404);
    expect((await o.agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '1 Way St, Perth WA 6000' })).status).toBe(404);
    expect((await o.agent.post(`/api/invoicing/issues/${it.id}/reprocess`).send({})).status).toBe(404);
    expect((await o.agent.get('/api/invoicing/issues')).body.issues).toEqual([]);
    expect((await agent.post('/api/invoicing/issues/not-a-uuid/quick-fix').send({})).status).toBe(404);
    expect((await agent.post('/api/invoicing/issues/00000000-0000-0000-0000-000000000000/dismiss').send({})).status).toBe(404);
    expect(await locOf(it.event_id)).toBe('');   // nothing changed by the refused calls
    expect((await issueRow(it.id)).status).toBe('OPEN');
    // A status filter that is not a status falls back to OPEN, never errors.
    expect((await agent.get('/api/invoicing/issues?status=DROP%20TABLE')).status).toBe(200);
  });

  test.each(ROUNDS)('double-clicked Dismiss: exactly one succeeds, one audit row (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'd1', planManaged('Dee One', 1));
    await session_(pr, { clientId: 'd1', clientName: 'Dee One', date: day(0) });
    await run(agent, day(0), day(4));
    const [cn] = await openIssues(agent, 'CASE_NOTE_MISSING');
    const rs = await Promise.all([1, 2, 3].map(() => agent.post(`/api/invoicing/issues/${cn.id}/dismiss`).send({})));
    // Main 83f75c3 / B301: a repeat Dismiss is quiet (200), but only one dismissal is recorded.
    expect(rs.map(r => r.status).every(st => st === 200 || st === 404)).toBe(true);
    expect(rs.filter(r => r.status === 200).length).toBeGreaterThanOrEqual(1);
    const { rows } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'issue.dismissed' AND entity_id = $1`, [cn.id]);
    expect(rows).toHaveLength(1);
  });

  test.each(ROUNDS)('an item with no quick fix (session with no client) says so: 400, stays open (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    const ev = await session_(pr, { clientId: null, clientName: null, date: day(0), location: 'Clinic, Perth WA 6000' });
    await run(agent, day(0), day(4));
    const [nc] = await openIssues(agent, 'EVENT_NO_CLIENT');
    expect(nc).toMatchObject({ calendar_event_id: ev, severity: 'BLOCKING' });
    const r = await agent.post(`/api/invoicing/issues/${nc.id}/quick-fix`).send({ decision: 'BILL' });
    expect(r.status).toBe(400);
    expect((await issueRow(nc.id)).status).toBe('OPEN');
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('EVENT_NO_LOCATION — session with no location', () => {
  async function setup(app, n = 1) {
    const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(owner.agent, 'l1', planManaged('Lou One', 1));
    const ev = await session_(pr, { clientId: 'l1', clientName: 'Lou One', date: day(0), location: '' });
    await run(owner.agent, day(0), day(4));
    const [it] = await openIssues(owner.agent, 'EVENT_NO_LOCATION');
    expect(it).toMatchObject({ calendar_event_id: ev, severity: 'BLOCKING' });
    expect(await activeLines(ev)).toHaveLength(0);
    return { org, ...owner, pr, ev, it, n };
  }

  test.each(ROUNDS)('fixed from the list: address saved on the session, item clears, draft gains the session (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '12 Test St, Willetton WA 6155', saveForClient: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, eventId: ev });
    expect(await locOf(ev)).toBe('12 Test St, Willetton WA 6155');
    // The split screen's re-price (what the page does after a fix).
    expect((await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev] })).status).toBe(200);
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    const lines = await activeLines(ev);
    expect(lines).toHaveLength(1);
    expect(['DRAFT', 'NEEDS_ATTENTION']).toContain(lines[0].invoice_status);
    const { rows } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'event.location_set' AND entity_id = $1`, [ev]);
    expect(rows).toHaveLength(1);
  });

  test.each(ROUNDS)('fixed on the calendar instead: the background re-price clears the item and bills the session (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await calendarEdit(ev, `location = $2`, ['5 Calendar Rd, Perth WA 6000']);
    const out = await tick();
    expect(out.some(g => g.ok)).toBe(true);
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await activeLines(ev)).toHaveLength(1);
    expect(await openIssues(agent, 'EVENT_NO_LOCATION')).toHaveLength(0);
  });

  test.each(ROUNDS)('done wrong: blank / too-short / non-text address refused with a message, item stays open, nothing billed (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    for (const body of [{}, { address: '' }, { address: '    ' }, { address: 'abc' }, { address: null }, { address: ['x'] }]) {
      const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send(body);
      expect(r.status).toBe(400);
      expect(r.body.error).toMatch(/address/i);
    }
    expect(await locOf(ev)).toBe('');
    expect((await issueRow(it.id)).status).toBe('OPEN');
    expect(await activeLines(ev)).toHaveLength(0);
  });

  test.each(ROUNDS)('session deleted on the calendar while the list is open: fix answers 404, the next re-price closes the item (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await calendarEdit(ev, `is_deleted = TRUE`);
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '12 Test St, Willetton WA 6155' });
    expect(r.status).toBe(404);
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await activeLines(ev)).toHaveLength(0);
  });

  test.each(ROUNDS)('[BUG ATTENTION-1] fixed on the calendar, then the stale list is saved: the calendar\'s address must not be overwritten (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await calendarEdit(ev, `location = $2`, ['5 Calendar Rd, Perth WA 6000']);
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    // The owner's list was loaded before the calendar fix: the card still shows the form.
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '99 Stale Ave, Perth WA 6000', saveForClient: true });
    expect(r.status).toBe(409);                                  // "already fixed" — not a silent overwrite
    expect(await locOf(ev)).toBe('5 Calendar Rd, Perth WA 6000');
  });

  test.each(ROUNDS)('double-submitted fix: one location, one billed line, no error (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    const rs = await Promise.all([1, 2].map(() => agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '12 Test St, Willetton WA 6155' })));
    for (const r of rs) expect([200, 409]).toContain(r.status);
    expect(await locOf(ev)).toBe('12 Test St, Willetton WA 6155');
    await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev] });
    await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev] });
    expect(await activeLines(ev)).toHaveLength(1);
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
  });

  test.each(ROUNDS)('an address that cannot be zoned (remote client) turns into a "session zone" item — never billed at a guessed zone (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'r7', planManaged('Rae Remote', 7));
    const ev = await session_(pr, { clientId: 'r7', clientName: 'Rae Remote', date: day(0), location: '' });
    await run(agent, day(0), day(4));
    const [it] = await openIssues(agent, 'EVENT_NO_LOCATION');
    expect((await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '1 Unknown Track, Nowhereville WA', saveForClient: false })).status).toBe(200);
    await agent.post('/api/invoicing/reprice-events').send({ eventIds: [ev] });
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    const z = await openIssues(agent, 'SESSION_MMM_UNRESOLVED');
    expect(z.map(i => i.calendar_event_id)).toEqual([ev]);
    expect(await activeLines(ev)).toHaveLength(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('SESSION_MMM_UNRESOLVED — session zone unknown', () => {
  async function setup(app) {
    const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(owner.agent, 'z1', planManaged('Zed One', 7));
    const ev = await session_(pr, { clientId: 'z1', clientName: 'Zed One', date: day(0), location: '1 Unknown Track, Nowhereville WA' });
    await run(owner.agent, day(0), day(0));
    const [it] = await openIssues(owner.agent, 'SESSION_MMM_UNRESOLVED');
    expect(it).toMatchObject({ calendar_event_id: ev });
    return { org, ...owner, pr, ev, it };
  }

  test.each(ROUNDS)('fixed from the list: zone remembered, item clears, line at that zone (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ zone: 3 });
    expect(r.status).toBe(202);
    expect((await waitJob(agent, r.body.job.jobId)).state).toBe('DONE');
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    const [l] = await activeLines(ev);
    expect(Number(l.mmm_zone)).toBe(3);
  });

  test.each(ROUNDS)('fixed on the calendar (address corrected to a known place): item clears, line at the address zone (round %i)', async () => {
    const app = buildApp(); const { ev, it } = await setup(app);
    await calendarEdit(ev, `location = $2`, ['Clinic, Perth WA 6000']);
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    const [l] = await activeLines(ev);
    expect(Number(l.mmm_zone)).toBe(1);
  });

  test.each(ROUNDS)('done wrong: text / out-of-range / fractional zone refused, item stays open (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    for (const zone of ['abc', 0, 8, 3.5, -1, null, '', 'MM9']) {
      const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ zone });
      expect(r.status).toBe(400);
    }
    expect((await issueRow(it.id)).status).toBe('OPEN');
    expect(await activeLines(ev)).toHaveLength(0);
    const { rows } = await db.pool.query(`SELECT 1 FROM billing_address_zones`);
    expect(rows).toHaveLength(0);
  });

  test.each(ROUNDS)('[ATTENTION-1] fixed on the calendar, then a stale zone saved from the list: 409, no address zone remembered (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await calendarEdit(ev, `location = $2`, ['Clinic, Perth WA 6000']);
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ zone: 5 });
    expect(r.status).toBe(409);
    const { rows } = await db.pool.query(`SELECT 1 FROM billing_address_zones`);
    expect(rows).toHaveLength(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('CLIENT_ADDRESS_MISSING — client with no address seen in person outside metro', () => {
  const KUNU = '9 Coolibah Dr, Kununurra WA 6743';
  async function setup(app) {
    const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(7)]);
    await profile(owner.agent, 'k1', { ...planManaged('Kit Kununurra', 7), serviceAddress: null });
    const ev = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(0), location: KUNU });
    await run(owner.agent, day(0), day(4));
    const [it] = await openIssues(owner.agent, 'CLIENT_ADDRESS_MISSING');
    expect(it).toMatchObject({ client_id: 'k1', severity: 'BLOCKING' });
    expect(await activeLines(ev)).toHaveLength(0);
    return { org, ...owner, pr, ev, it };
  }

  test.each(ROUNDS)('fixed from the list: address saved on the client, drafts re-run, item clears, session billed (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await profile(agent, 'k1', { serviceAddress: 'Kit home, Zone MM7' });
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({});
    expect(r.status).toBe(202);
    expect((await waitJob(agent, r.body.job.jobId)).state).toBe('DONE');
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await activeLines(ev)).toHaveLength(1);
  });

  test.each(ROUNDS)('Reprocess after fixing the client record reports the item resolved (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await profile(agent, 'k1', { serviceAddress: 'Kit home, Zone MM7' });
    const r = await agent.post(`/api/invoicing/issues/${it.id}/reprocess`).send({});
    expect({ status: r.status, body: r.body, row: await issueRow(it.id) }).toMatchObject({ status: 200 });
    expect(r.body.issueStatus).toBe('RESOLVED');
    expect(await activeLines(ev)).toHaveLength(1);
  });

  test.each(ROUNDS)('done wrong: blank address saved then "fixed" — item stays open, nothing billed (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await profile(agent, 'k1', { serviceAddress: '' });
    // A "fix" with no answer is refused outright (main 3e2e695: fixes close only on a real answer).
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('STILL_MISSING');
    expect((await issueRow(it.id)).status).toBe('OPEN');
    expect(await activeLines(ev)).toHaveLength(0);
  });

  test.each(ROUNDS)('[BUG ATTENTION-2] a run of a LATER week must not close the client item that still holds an EARLIER week\'s session (round %i)', async () => {
    const app = buildApp(); const { agent, pr, ev, it } = await setup(app);
    // Week 2: the same client seen at a metro clinic — priced MM1, nothing to ask.
    await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(7), location: 'Clinic, Perth WA 6000' });
    await run(agent, day(7), day(11));          // "Invoice last week" for week 2 only
    // Week 1's session is still unbilled and its address is still missing.
    expect(await activeLines(ev)).toHaveLength(0);
    expect((await issueRow(it.id)).status).toBe('OPEN');
  });

  test.each(ROUNDS)('[ATTENTION-2] held in two weeks: the list fix after a week-2 run bills BOTH weeks and clears the item (round %i)', async () => {
    const app = buildApp(); const { agent, pr, ev, it } = await setup(app);
    const ev2 = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(7), location: KUNU });
    await run(agent, day(7), day(11));
    expect((await issueRow(it.id)).status).toBe('OPEN');
    const { rows: [ft] } = await db.pool.query(`SELECT fix_target FROM billing_issues WHERE id = $1`, [it.id]);
    expect(ft.fix_target).toMatchObject({ heldFrom: day(0), heldTo: day(7) });
    await profile(agent, 'k1', { serviceAddress: 'Kit home, Zone MM7' });
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({});
    expect(r.status).toBe(202);
    expect((await waitJob(agent, r.body.job.jobId)).state).toBe('DONE');
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await activeLines(ev)).toHaveLength(1);
    expect(await activeLines(ev2)).toHaveLength(1);
  });

  test.each(ROUNDS)('[ATTENTION-2] a run covering the held week still closes the item once the address is fixed (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    await profile(agent, 'k1', { serviceAddress: 'Kit home, Zone MM7' });
    await run(agent, day(0), day(11));
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await activeLines(ev)).toHaveLength(1);
  });

  // Owner decision 6 Dec 2026: a Dismiss covers the sessions held when it was
  // clicked; a later unbilled session for the client raises a fresh item.
  const clientItems = async () => (await db.pool.query(
    `SELECT status, fix_target FROM billing_issues WHERE client_id = 'k1' AND issue_type = 'CLIENT_ADDRESS_MISSING' ORDER BY created_at`)).rows;
  const heldDates = ft => (ft.held || []).map(h => h.date).sort();

  test.each(ROUNDS)('[ATTENTION-3] Dismiss covers only the sessions held then: next week\'s session raises a fresh OPEN item (round %i)', async () => {
    const app = buildApp(); const { agent, pr, ev, it } = await setup(app);
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
    const next = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(7), location: KUNU });
    await run(agent, day(7), day(11));
    const open = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(open).toHaveLength(1);
    expect(open[0].id).not.toBe(it.id);
    expect(open[0]).toMatchObject({ client_id: 'k1', severity: 'BLOCKING' });
    expect(heldDates(open[0].fix_target)).toEqual([day(7)]);
    expect((await issueRow(it.id)).status).toBe('DISMISSED');
    expect(await activeLines(next)).toHaveLength(0);
    expect(await activeLines(ev)).toHaveLength(0);
    // Fixing the address from the fresh item bills the new session.
    await profile(agent, 'k1', { serviceAddress: 'Kit home, Zone MM7' });
    const r = await agent.post(`/api/invoicing/issues/${open[0].id}/quick-fix`).send({});
    expect(r.status).toBe(202);
    expect((await waitJob(agent, r.body.job.jobId)).state).toBe('DONE');
    expect((await issueRow(open[0].id)).status).toBe('RESOLVED');
    expect(await activeLines(next)).toHaveLength(1);
  });

  test.each(ROUNDS)('[ATTENTION-3] re-running the dismissed week (twice) raises nothing again (round %i)', async () => {
    const app = buildApp(); const { agent, it } = await setup(app);
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
    await run(agent, day(0), day(4));
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
    expect((await clientItems()).map(r => r.status)).toEqual(['DISMISSED']);
  });

  test.each(ROUNDS)('[ATTENTION-3] same week, a second session added after the Dismiss on another day raises an item for that session only (round %i)', async () => {
    const app = buildApp(); const { agent, pr, it } = await setup(app);
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
    await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(2), location: KUNU });
    await run(agent, day(0), day(4));
    const open = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(open).toHaveLength(1);
    expect(heldDates(open[0].fix_target)).toEqual([day(2)]);
    // A repeat run keeps that one item, still holding only the new session.
    await run(agent, day(0), day(4));
    const again = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(again.map(i => i.id)).toEqual([open[0].id]);
    expect(heldDates(again[0].fix_target)).toEqual([day(2)]);
  });

  test.each(ROUNDS)('[ATTENTION-3] a run over both weeks holds only the new week; re-running just the dismissed week leaves that item alone (round %i)', async () => {
    const app = buildApp(); const { agent, pr, it } = await setup(app);
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
    await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(7), location: KUNU });
    await run(agent, day(0), day(11));
    const [open] = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(heldDates(open.fix_target)).toEqual([day(7)]);
    await run(agent, day(0), day(4));
    expect((await issueRow(open.id)).status).toBe('OPEN');
    const { rows: [row] } = await db.pool.query(`SELECT fix_target FROM billing_issues WHERE id = $1`, [open.id]);
    expect(heldDates(row.fix_target)).toEqual([day(7)]);
    expect((await clientItems()).map(r => r.status)).toEqual(['DISMISSED', 'OPEN']);
  });

  test.each(ROUNDS)('[ATTENTION-3] a row dismissed before items listed their sessions still covers its own weeks, not later ones (round %i)', async () => {
    const app = buildApp(); const { agent, pr, it } = await setup(app);
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
    // Legacy shape: no held list, no heldFrom/heldTo, dismissed on day 2 (Perth noon).
    await db.pool.query(`UPDATE billing_issues SET fix_target = jsonb_build_object('kind', 'client', 'clientId', 'k1'),
                                resolved_at = $2::timestamptz WHERE id = $1`, [it.id, `${day(2)}T12:00:00+08:00`]);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
    await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(7), location: KUNU });
    await run(agent, day(0), day(11));
    const open = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(open).toHaveLength(1);
    expect(heldDates(open[0].fix_target)).toEqual([day(7)]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('recipient items — NDIS number / payer', () => {
  async function setup(app, body) {
    const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(owner.agent, 'n1', body);
    const ev = await session_(pr, { clientId: 'n1', clientName: 'Ned One', date: day(0) });
    await run(owner.agent, day(0), day(4));
    return { org, ...owner, pr, ev };
  }

  test.each(ROUNDS)('NDIS number: bad entries refused, "fix" without data keeps it flagged, a good number clears it and the draft (round %i)', async () => {
    const app = buildApp(); const { agent } = await setup(app, { ...planManaged('Ned One', 1), ndisNumber: null });
    const [it] = await openIssues(agent, 'NDIS_NUMBER_MISSING');
    expect(it.severity).toBe('BLOCKING');
    for (const ndis of ['12345', 'abcdefghi', '1234567890', '43179310x']) {
      const r = await agent.put('/api/invoicing/clients/n1').send({ ndisNumber: ndis });
      expect(r.status).toBe(400);
    }
    const early = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({});
    expect(early.status).toBe(400);                       // main 3e2e695: no answer, no fix
    expect(early.body.code).toBe('STILL_MISSING');
    expect((await issueRow(it.id)).status).toBe('OPEN');
    const { rows: [inv0] } = await db.pool.query(`SELECT status FROM invoices WHERE client_id = 'n1'`);
    expect(inv0.status).toBe('NEEDS_ATTENTION');
    await profile(agent, 'n1', { ndisNumber: '431 793 102' });
    const ok = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({});
    expect(ok.body.stillMissing).toEqual([]);
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    const { rows: [inv] } = await db.pool.query(`SELECT status, ndis_number FROM invoices WHERE client_id = 'n1'`);
    expect(inv).toMatchObject({ status: 'DRAFT', ndis_number: '431793102' });
  });

  test.each(ROUNDS)('[BUG ATTENTION-4] a blank (spaces-only) payer name is not a payer: the item stays open and the draft is not addressed to "   " (round %i)', async () => {
    const app = buildApp(); const { agent } = await setup(app, { participantName: 'Ned One', ndisNumber: '431793102', managementType: 'PLAN_MANAGED', serviceAddress: 'Ned home, Zone MM1' });
    const [it] = await openIssues(agent, 'CLIENT_MISSING_PAYER');
    const put = await agent.put('/api/invoicing/clients/n1').send({ payerType: 'PLAN_MANAGER', payerName: '   ' });
    // Either refused outright, or saved and still reported missing — never a payer called "   ".
    if (put.status === 200) {
      const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({});
      expect(r.status).toBe(400);                         // main 3e2e695: a blank payer is no answer
      expect(r.body.code).toBe('STILL_MISSING');
      expect((await issueRow(it.id)).status).toBe('OPEN');
    } else {
      expect(put.status).toBe(400);
    }
    // The draft is held for the payer — never addressed to a blank name — and no blank payer joins the directory.
    const { rows: [inv] } = await db.pool.query(`SELECT status, payer_name FROM invoices WHERE client_id = 'n1'`);
    expect(inv.payer_name == null || String(inv.payer_name).trim() !== '').toBe(true);
    expect(inv.status).toBe('NEEDS_ATTENTION');
    const { rows: blank } = await db.pool.query(`SELECT 1 FROM billing_payers WHERE btrim(name) = ''`);
    expect(blank).toHaveLength(0);
  });

  test.each(ROUNDS)('[ATTENTION-4] a spaces-only service address is no address: CLIENT_ADDRESS_MISSING, not an MMM item (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'k2', { ...planManaged('Kai Two', 7), serviceAddress: '   ' });
    const { rows: [p] } = await db.pool.query(`SELECT service_address FROM billing_profiles WHERE client_id = 'k2'`);
    expect(p.service_address).toBeNull();
    await session_(pr, { clientId: 'k2', clientName: 'Kai Two', date: day(0), location: '9 Coolibah Dr, Kununurra WA 6743' });
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(1);
    expect(await openIssues(agent, 'MMM_UNRESOLVED')).toHaveLength(0);
  });

  test.each(ROUNDS)('a dismissed missing payer comes back and still holds the draft (round %i)', async () => {
    const app = buildApp(); const { agent } = await setup(app, { participantName: 'Ned One', ndisNumber: '431793102', managementType: 'PLAN_MANAGED', serviceAddress: 'Ned home, Zone MM1' });
    const [it] = await openIssues(agent, 'CLIENT_MISSING_PAYER');
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_MISSING_PAYER')).toHaveLength(1);
    const { rows: [inv] } = await db.pool.query(`SELECT status FROM invoices WHERE client_id = 'n1'`);
    expect(inv.status).toBe('NEEDS_ATTENTION');
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('CASE_NOTE_MISSING', () => {
  async function setup(app) {
    const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(owner.agent, 'c1', planManaged('Cy One', 1));
    const ev = await session_(pr, { clientId: 'c1', clientName: 'Cy One', date: day(0) });
    await run(owner.agent, day(0), day(4));
    const [it] = await openIssues(owner.agent, 'CASE_NOTE_MISSING');
    expect(it).toMatchObject({ calendar_event_id: ev, severity: 'WARNING' });
    return { org, ...owner, pr, ev, it };
  }

  test.each(ROUNDS)('"No case noting" from the list: dismissed, remembered across runs; the session stays billed (round %i)', async () => {
    const app = buildApp(); const { agent, ev, it } = await setup(app);
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ leaveOff: true });
    expect(r.status).toBe(200);
    expect((await issueRow(it.id)).status).toBe('DISMISSED');
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CASE_NOTE_MISSING')).toHaveLength(0);
    expect(await activeLines(ev)).toHaveLength(1);
  });

  test.each(ROUNDS)('done wrong: minutes typed in are refused (book on the calendar), item stays open (round %i)', async () => {
    const app = buildApp(); const { agent, it } = await setup(app);
    for (const body of [{}, { minutes: 15 }, { minutes: 'ten' }, { leaveOff: 'no' }]) {
      const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send(body);
      if (body.leaveOff === 'no') { expect([200, 400]).toContain(r.status); continue; }
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('BOOK_ON_CALENDAR');
    }
  });

  test.each(ROUNDS)('fixed on the calendar: a timed case-noting block the next day clears it and bills the case noting (round %i)', async () => {
    const app = buildApp(); const { org, pr, it } = await setup(app);
    const b = await block(pr, { date: day(1), minutes: 15, booking: caseNote('c1', 'Cy One'), eventType: 'admin' });
    await db.pool.query(
      `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, limit_seconds, allocation, non_billable_percent)
       VALUES ($1,$2,$3,900,$4::jsonb,0)`, [b, org.id, pr.id, JSON.stringify([{ clientId: 'c1', clientName: 'Cy One', percent: 100 }])]);
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await activeLines(b, 'NF2F')).toHaveLength(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('travel block with no client / flight not on a trip', () => {
  async function setup(app, booking) {
    const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(owner.agent, 't1', planManaged('Tia One', 1));
    await session_(pr, { clientId: 't1', clientName: 'Tia One', date: day(0) });
    const tb = await block(pr, { date: day(0), start: '15:00', minutes: 40, eventType: 'travel', booking });
    await run(owner.agent, day(0), day(4));
    return { org, ...owner, pr, tb };
  }

  test.each(ROUNDS)('travel block: wrong answers refused; "Not billable" (double-clicked) remembered; deleting it on the calendar also clears it (round %i)', async () => {
    const app = buildApp(); const { agent, tb } = await setup(app, { kind: 'travel-block', group: 'travel' });
    const [it] = await openIssues(agent, 'TRAVEL_BLOCK_NO_CLIENT');
    expect(it.calendar_event_id).toBe(tb);
    for (const decision of [undefined, 'BILL', 'yes', 42]) {
      expect((await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ decision })).status).toBe(400);
    }
    expect((await issueRow(it.id)).status).toBe('OPEN');
    const rs = await Promise.all([1, 2].map(() => agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ decision: 'NOT_BILLABLE' })));
    for (const r of rs) expect(r.status).toBe(200);
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'TRAVEL_BLOCK_NO_CLIENT')).toHaveLength(0);
  });

  test.each(ROUNDS)('travel block removed on the calendar: the re-price clears the item (round %i)', async () => {
    const app = buildApp(); const { agent, tb } = await setup(app, { kind: 'travel-block', group: 'travel' });
    const [it] = await openIssues(agent, 'TRAVEL_BLOCK_NO_CLIENT');
    await calendarEdit(tb, `is_deleted = TRUE`);
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
  });

  test.each(ROUNDS)('flight: BILL refused, NOT_BILLABLE remembered (round %i)', async () => {
    const app = buildApp(); const { agent, tb } = await setup(app, { kind: 'flight', group: 'travel' });
    const [f] = await openIssues(agent, 'FLIGHT_NO_TRIP');
    expect(f.calendar_event_id).toBe(tb);
    expect((await agent.post(`/api/invoicing/issues/${f.id}/quick-fix`).send({ decision: 'BILL' })).status).toBe(400);
    expect((await agent.post(`/api/invoicing/issues/${f.id}/quick-fix`).send({ decision: 'NOT_BILLABLE' })).status).toBe(200);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'FLIGHT_NO_TRIP')).toHaveLength(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('NF2F_UNTIMED — fixed from the calendar (time allocated)', () => {
  test.each(ROUNDS)('no quick fix in the list (400); allocating on the calendar clears it and bills the block (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'a1', planManaged('Ann One', 1));
    const b = await block(pr, { date: day(0), minutes: 60, booking: caseNote('a1', 'Ann One'), eventType: 'admin' });
    await run(agent, day(0), day(4));
    const [u] = await openIssues(agent, 'NF2F_UNTIMED');
    expect(u).toMatchObject({ calendar_event_id: b, severity: 'BLOCKING' });
    expect((await agent.post(`/api/invoicing/issues/${u.id}/quick-fix`).send({ minutes: 60 })).status).toBe(400);
    await db.pool.query(
      `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, limit_seconds, allocation, non_billable_percent)
       VALUES ($1,$2,$3,3600,$4::jsonb,0)`, [b, org.id, pr.id, JSON.stringify([{ clientId: 'a1', clientName: 'Ann One', percent: 100 }])]);
    await tick();
    expect((await issueRow(u.id)).status).toBe('RESOLVED');
    expect(await activeLines(b, 'NF2F')).toHaveLength(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('wrong times on the calendar (owner rule 3 Dec 2026: no length = not billed, no item)', () => {
  test.each(ROUNDS)('a billed session edited to end before it starts leaves the draft; zero length the same; overlaps never crash (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'w1', planManaged('Wes One', 1));
    const a = await session_(pr, { clientId: 'w1', clientName: 'Wes One', date: day(0), start: '09:00' });
    const b = await session_(pr, { clientId: 'w1', clientName: 'Wes One', date: day(0), start: '09:30' });   // overlaps a
    await run(agent, day(0), day(4));
    expect(await activeLines(a)).toHaveLength(1);
    expect(await activeLines(b)).toHaveLength(1);
    await calendarEdit(a, `end_time = start_time - INTERVAL '30 minutes'`);
    await calendarEdit(b, `end_time = start_time`);
    const out = await tick();
    expect(out.every(g => g.ok)).toBe(true);
    expect(await activeLines(a)).toHaveLength(0);
    expect(await activeLines(b)).toHaveLength(0);
    // The draft's totals agree with its lines.
    const { rows: [inv] } = await db.pool.query(`SELECT id, total FROM invoices WHERE client_id = 'w1'`);
    if (inv) {
      const { rows: [s] } = await db.pool.query(`SELECT COALESCE(SUM(amount + COALESCE(gst_amount,0)),0)::numeric(12,2) AS t FROM invoice_lines WHERE invoice_id = $1 AND line_status = 'ACTIVE'`, [inv.id]);
      expect(Number(inv.total)).toBeCloseTo(Number(s.t), 2);
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('[DECISION ATTENTION-5] a session address no map can route', () => {
  // Owner, 6 Dec 2026: an unroutable session address raises TRAVEL_ROUTE_FAILED —
  // the day's travel is never dropped silently; correcting the address (from the
  // list or on the calendar) clears the item and the travel bills.
  async function unroutableDay(agent, org) {
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mo Metro', 1));
    await profile(agent, 'm2', planManaged('Mia Metro', 1));
    const good = await session_(pr, { clientId: 'm2', clientName: 'Mia Metro', date: day(0), start: '09:00', location: '3 Good St, Perth WA 6000' });
    const bad = await session_(pr, { clientId: 'm1', clientName: 'Mo Metro', date: day(0), start: '11:00', location: 'zzqx Rd, Perth WA 6000' });
    await run(agent, day(0), day(4));
    return { pr, good, bad };
  }
  const travelOf = async ids => (await db.pool.query(
    `SELECT calendar_event_id::text AS ev FROM invoice_lines WHERE line_status = 'ACTIVE' AND component LIKE 'TRAVEL%' AND calendar_event_id = ANY($1::uuid[])`, [ids])).rows;

  test.each(ROUNDS)('metro client, session at an unroutable address: session billed, travel held, and an item asks for the address (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const { good, bad } = await unroutableDay(agent, org);
    expect(await activeLines(bad)).toHaveLength(1);            // MM1 client: priced at MM1 regardless of address
    expect(await activeLines(good)).toHaveLength(1);
    expect(await travelOf([good, bad])).toHaveLength(0);
    const items = await openIssues(agent, 'TRAVEL_ROUTE_FAILED');
    expect(items).toHaveLength(1);                             // only the unroutable session, not the good one
    expect(items[0]).toMatchObject({ event_id: bad, client_id: 'm1', severity: 'BLOCKING' });
    expect(items[0].label).toMatch(/not found on the map/);
    expect(items[0].fix_target).toMatchObject({ kind: 'event_address', eventId: bad, address: 'zzqx Rd, Perth WA 6000' });
    // A later run raises the same item again, not a second one, and it is not closed as "retired".
    await run(agent, day(0), day(4));
    const again = await openIssues(agent, 'TRAVEL_ROUTE_FAILED');
    expect(again.map(i => i.id)).toEqual([items[0].id]);
    // Guard: a therapist cannot use the fix.
    const ther = await login(app, 'therapist', org.id);
    expect((await ther.agent.post(`/api/invoicing/issues/${items[0].id}/quick-fix`).send({ address: '5 Fixed St, Perth WA 6000' })).status).toBe(403);
    expect(await locOf(bad)).toBe('zzqx Rd, Perth WA 6000');
  });

  test.each(ROUNDS)('fixed from the list: the corrected address goes on the session, the item clears and the day\'s travel bills (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const { good, bad } = await unroutableDay(agent, org);
    const [it] = await openIssues(agent, 'TRAVEL_ROUTE_FAILED');
    // The same unroutable address again is no fix.
    const same = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '  ZZQX RD, Perth WA 6000 ' });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe('SAME_ADDRESS');
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '5 Fixed St, Perth WA 6000' });
    expect(r.status).toBe(200);
    expect(await locOf(bad)).toBe('5 Fixed St, Perth WA 6000');
    const { rows: [ev] } = await db.pool.query(`SELECT manual_location FROM events WHERE id = $1`, [bad]);
    expect(ev.manual_location).toMatchObject({ address: '5 Fixed St, Perth WA 6000' });
    // The calendar → invoicing trigger re-prices the day.
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await openIssues(agent, 'TRAVEL_ROUTE_FAILED')).toHaveLength(0);
    expect((await travelOf([good, bad])).length).toBeGreaterThan(0);
    expect(await activeLines(bad)).toHaveLength(1);
    // A second submit (a list loaded before the fix) is refused, and the fix stays.
    const twice = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '9 Other St, Perth WA 6000' });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('ALREADY_FIXED');
    expect(await locOf(bad)).toBe('5 Fixed St, Perth WA 6000');
  });

  test.each(ROUNDS)('fixed on the calendar: correcting the session address clears the item and the day\'s travel bills (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const { good, bad } = await unroutableDay(agent, org);
    const [it] = await openIssues(agent, 'TRAVEL_ROUTE_FAILED');
    await calendarEdit(bad, `location = $2`, ['5 Fixed St, Perth WA 6000']);
    await tick();
    expect((await issueRow(it.id)).status).toBe('RESOLVED');
    expect(await openIssues(agent, 'TRAVEL_ROUTE_FAILED')).toHaveLength(0);
    expect((await travelOf([good, bad])).length).toBeGreaterThan(0);
    // The list's Fix, loaded before the calendar change, must not overwrite it.
    const late = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '9 Other St, Perth WA 6000' });
    expect(late.status).toBe(409);
    expect(await locOf(bad)).toBe('5 Fixed St, Perth WA 6000');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// RETEST ROUND 1 probes (6 Dec 2026) — checks on the fixer's commits.
describe('Retest round 1 probes', () => {
  const KUNU = '9 Coolibah Dr, Kununurra WA 6743';

  test.each(ROUNDS)('[R1 ATTENTION-1] two different addresses saved at once: exactly one wins (200), the other gets 409, the winner\'s address stays (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'l1', planManaged('Lou One', 1));
    const ev = await session_(pr, { clientId: 'l1', clientName: 'Lou One', date: day(0), location: '' });
    await run(agent, day(0), day(4));
    const [it] = await openIssues(agent, 'EVENT_NO_LOCATION');
    const addrs = ['1 First St, Perth WA 6000', '2 Second St, Perth WA 6000'];
    const rs = await Promise.all(addrs.map(a => agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: a })));
    const st = rs.map(r => r.status).sort();
    expect(st).toEqual([200, 409]);
    const winner = addrs[rs.findIndex(r => r.status === 200)];
    expect(await locOf(ev)).toBe(winner);
    expect(rs.find(r => r.status === 409).body.code).toBe('ALREADY_FIXED');
  });

  test.each(ROUNDS)('[R1 ATTENTION-2] client item held in two weeks, BOTH sessions corrected on the calendar: the calendar re-price must clear the item (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(7)]);
    await profile(agent, 'k1', { ...planManaged('Kit Kununurra', 7), serviceAddress: null });
    const ev1 = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(0), location: KUNU });
    const ev2 = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(7), location: KUNU });
    await run(agent, day(0), day(4));
    await run(agent, day(7), day(11));
    const [it] = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    const { rows: [ft] } = await db.pool.query(`SELECT fix_target FROM billing_issues WHERE id = $1`, [it.id]);
    expect(ft.fix_target).toMatchObject({ heldFrom: day(0), heldTo: day(7) });
    // The sessions were really at the metro clinic: corrected on the calendar, one after the other.
    await calendarEdit(ev1, `location = $2`, ['Clinic, Perth WA 6000']);
    await tick();
    await calendarEdit(ev2, `location = $2`, ['Clinic, Perth WA 6000']);
    await tick();
    const l1 = await activeLines(ev1), l2 = await activeLines(ev2);
    const row = await issueRow(it.id);
    const { rows: inv } = await db.pool.query(`SELECT status FROM invoices WHERE client_id = 'k1' AND status NOT IN ('VOID','DELETED')`);
    // Record what happened for the report before asserting.
    console.log('R1-A2-ghost', JSON.stringify({ l1: l1.length, l2: l2.length, item: row.status, invoices: inv.map(i => i.status) }));
    expect(l1).toHaveLength(1);
    expect(l2).toHaveLength(1);
    expect(row.status).toBe('RESOLVED');   // nothing is held any more
  });

  test.each(ROUNDS)('[R1 ATTENTION-R1-1 fix] only ONE of the two held weeks corrected on the calendar: the item stays open, now holding just the other week (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(7)]);
    await profile(agent, 'k1', { ...planManaged('Kit Kununurra', 7), serviceAddress: null });
    const ev1 = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(0), location: KUNU });
    const ev2 = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(7), location: KUNU });
    await run(agent, day(0), day(4));
    await run(agent, day(7), day(11));
    const [it] = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    await calendarEdit(ev1, `location = $2`, ['Clinic, Perth WA 6000']);
    await tick();
    expect(await activeLines(ev1)).toHaveLength(1);
    expect(await activeLines(ev2)).toHaveLength(0);
    const row = await issueRow(it.id);
    expect(row.status).toBe('OPEN');
    const { rows: [ft] } = await db.pool.query(`SELECT fix_target FROM billing_issues WHERE id = $1`, [it.id]);
    expect(ft.fix_target).toMatchObject({ heldFrom: day(7), heldTo: day(7) });
    expect(ft.fix_target.held).toEqual([{ date: day(7), practitionerId: String(pr.id) }]);
    // A later run of week 1 alone does not close it either: week 2 is still held.
    await run(agent, day(0), day(4));
    expect((await issueRow(it.id)).status).toBe('OPEN');
  });

  test.each(ROUNDS)('[R1 ATTENTION-4] a spaces-only service address stored BEFORE the trim fix is still no address: CLIENT_ADDRESS_MISSING, not MMM_UNRESOLVED (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'k1', { ...planManaged('Kit Kununurra', 7), serviceAddress: null });
    await db.pool.query(`UPDATE billing_profiles SET service_address = '   ' WHERE client_id = 'k1'`);
    await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(0), location: KUNU });
    await run(agent, day(0), day(4));
    const types = (await openIssues(agent)).filter(i => i.client_id === 'k1').map(i => i.issue_type);
    console.log('R1-A4-legacy', JSON.stringify(types));
    expect(types).toContain('CLIENT_ADDRESS_MISSING');
  });

  test.each(ROUNDS)('[R1 ATTENTION-4] a spaces-only payer name stored BEFORE the trim fix: the item stays open and the draft is held (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'n1', planManaged('Nat One', 1));
    await db.pool.query(`UPDATE billing_profiles SET payer_name = '   ' WHERE client_id = 'n1'`);
    await session_(pr, { clientId: 'n1', clientName: 'Nat One', date: day(0), location: 'Clinic, Perth WA 6000' });
    await run(agent, day(0), day(4));
    const types = (await openIssues(agent)).filter(i => i.client_id === 'n1').map(i => i.issue_type);
    expect(types).toContain('CLIENT_MISSING_PAYER');
    const { rows } = await db.pool.query(`SELECT status, payer_name FROM invoices WHERE client_id = 'n1'`);
    expect(rows.every(r => r.status === 'NEEDS_ATTENTION')).toBe(true);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// FINAL RETEST (resume round 1) probes — auditor only, not committed.
describe('Final retest probes', () => {
  const KUNU = '9 Coolibah Dr, Kununurra WA 6743';
  const heldDates = ft => (ft.held || []).map(h => h.date).sort();

  test.each(ROUNDS)('[F1 ATTENTION-5] list fix with ANOTHER unroutable address: old item closes, a new item asks about the new address, travel still held (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'm1', planManaged('Mo Metro', 1));
    const bad = await session_(pr, { clientId: 'm1', clientName: 'Mo Metro', date: day(0), start: '11:00', location: 'zzqx Rd, Perth WA 6000' });
    await run(agent, day(0), day(4));
    const [it] = await openIssues(agent, 'TRAVEL_ROUTE_FAILED');
    expect(it).toBeTruthy();                                       // a single-session day also raises
    const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'zzqx Ave, Perth WA 6000' });
    expect(r.status).toBe(200);
    await tick();
    expect((await issueRow(it.id)).status).not.toBe('OPEN');
    const open = await openIssues(agent, 'TRAVEL_ROUTE_FAILED');
    expect(open).toHaveLength(1);
    expect(open[0].fix_target).toMatchObject({ address: 'zzqx Ave, Perth WA 6000', eventId: bad });
  });

  test.each(ROUNDS)('[F1 ATTENTION-5] client address the same unroutable one: the fix also corrects the client (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'm1', { ...planManaged('Mo Metro', 1), serviceAddress: 'zzqx Rd, Perth WA 6000', mmmZone: 1 });
    const bad = await session_(pr, { clientId: 'm1', clientName: 'Mo Metro', date: day(0), start: '11:00', location: 'zzqx Rd, Perth WA 6000' });
    await run(agent, day(0), day(4));
    // The client address cannot be zoned either, so the session zone is asked first; answer it.
    const [mmm] = await openIssues(agent, 'SESSION_MMM_UNRESOLVED');
    if (mmm) {
      const z = await agent.post(`/api/invoicing/issues/${mmm.id}/quick-fix`).send({ zone: 1 });
      expect([200, 202]).toContain(z.status);
      if (z.body.job) expect((await waitJob(agent, z.body.job.jobId)).state).toBe('DONE');
      await run(agent, day(0), day(4));
    }
    const items = await openIssues(agent, 'TRAVEL_ROUTE_FAILED');
    if (!items.length) { const all = await openIssues(agent); throw new Error('no TRAVEL_ROUTE_FAILED after zone answered; open: ' + all.map(i => i.issue_type).join(',') + '; travel lines ' + JSON.stringify((await db.pool.query(`SELECT component FROM invoice_lines WHERE line_status='ACTIVE' AND calendar_event_id=$1`, [bad])).rows)); }
    const r = await agent.post(`/api/invoicing/issues/${items[0].id}/quick-fix`).send({ address: '5 Fixed St, Perth WA 6000' });
    expect(r.status).toBe(200);
    expect(r.body.clientAddressUpdated).toBe(true);
    expect(await locOf(bad)).toBe('5 Fixed St, Perth WA 6000');
  });

  test.each(ROUNDS)('[F1 ATTENTION-3] Dismiss then the SAME session moved to another day: it raises again (not covered by the dismissal) (round %i)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(agent, 'k1', { ...planManaged('Kit Kununurra', 7), serviceAddress: null });
    const ev = await session_(pr, { clientId: 'k1', clientName: 'Kit Kununurra', date: day(0), location: KUNU });
    await run(agent, day(0), day(4));
    const [it] = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_ADDRESS_MISSING')).toHaveLength(0);
    // record only: what happens when the dismissed session is moved within the week
    await calendarEdit(ev, `start_time = start_time + interval '1 day', end_time = end_time + interval '1 day'`);
    await run(agent, day(0), day(4));
    const open = await openIssues(agent, 'CLIENT_ADDRESS_MISSING');
    expect(open.map(o => heldDates(o.fix_target))).toEqual([[day(1)]]);
  });
});

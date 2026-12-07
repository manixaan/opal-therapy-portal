'use strict';

/**
 * Invoicing add-ons, group 3 (owner, 7 Dec 2026):
 *   1. Early intervention decided by age on the session date, per client
 *      (migration 117: billing_profiles.date_of_birth). Unknown = flagged
 *      (CLIENT_DOB_MISSING, holds the client's drafts), never guessed.
 *   3. The calendar event panel: Swap type in place, and a per-client early
 *      intervention override, both on the same event (event-type-routes.js).
 * Same harness as invoicing-addons-g2.itest.js: real Postgres, synthetic MMM
 * squares, a deterministic maps provider, Splose disconnected unless a test
 * plugs in its own fake.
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
const SB = require('../../billing/splose-billing-source');
const OFF = { isConfigured: () => false };
SB.setSploseSource(OFF);

const PASSWORD = 'G3Pass1!x';
const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-G3'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-G3', 'synthetic test squares', TRUE) RETURNING id`);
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
const yearsBefore = (ymd, n) => `${Number(ymd.slice(0, 4)) - n}${ymd.slice(4)}`;

async function practitioner(orgId, dates) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name: 'Pat Practitioner' });
  const schedule = {};
  for (const d of dates) { const wk = DR.weekKeyForDate(d); schedule[wk] = schedule[wk] || {}; schedule[wk][DR.dayKeyForDate(d)] = 'home-1'; }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: 'Base, Perth WA 6000' }] }), JSON.stringify(schedule)]);
  return u;
}
async function session_(user, { clientId, clientName, date, start = '09:00', minutes = 60, booking = null, eiOverrides = null }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
     VALUES ($1,$2,$3,$4,$5,'therapy','confirmed',$6,$7,$8,$9) RETURNING id`,
    [user.id, clientName, s, e, `${clientName} home, Zone MM1`, clientId, clientName, user.organisation_id,
      JSON.stringify({ ...(booking ? { booking } : {}), ...(eiOverrides ? { eiOverrides } : {}) })]);
  return r.id;
}
async function nf2fBlock(user, { date, start = '13:00', minutes = 60, clients, allocation }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const booking = { kind: 'case-management', group: 'nf2f', clientId: clients[0].clientId, clientName: clients[0].clientName, clients };
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, organisation_id, custom_metadata, categories)
     VALUES ($1,'Case Management',$2,$3,'','report','confirmed',$4,$5,'{"Case Management"}') RETURNING id`,
    [user.id, s, e, user.organisation_id, JSON.stringify({ booking })]);
  await db.pool.query(
    `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, accumulated_seconds, limit_seconds, allocation, non_billable_percent)
     VALUES ($1,$2,$3,'STOPPED',$4,$4,$5,0)`, [r.id, user.organisation_id, user.id, minutes * 60, JSON.stringify(allocation)]);
  return r.id;
}
const planManaged = (name, dob) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM1`, ...(dob !== undefined ? { dateOfBirth: dob } : {}) });

async function profile(agent, clientId, body) { const r = await agent.put(`/api/invoicing/clients/${clientId}`).send(body); expect(r.status).toBe(200); return r.body; }
async function run(agent, from, to) { const r = await agent.post('/api/invoicing/runs').send({ from, to }); expect(r.status).toBe(201); return r.body.summary; }
async function invoiceFor(agent, clientId) {
  const r = await agent.get('/api/invoicing/invoices');
  if (r.status !== 200) console.log('DBG invoices', r.status, JSON.stringify(r.body));
  return r.body.invoices.find(i => i.client_id === clientId) || null;
}
async function linesFor(agent, clientId) {
  const inv = await invoiceFor(agent, clientId);
  if (!inv) return [];
  return (await agent.get(`/api/invoicing/invoices/${inv.id}`)).body.lines.filter(l => l.line_status === 'ACTIVE');
}
async function openIssues(agent, type) { const r = await agent.get('/api/invoicing/issues'); return r.body.issues.filter(i => i.issue_type === type && i.status === 'OPEN'); }
async function waitJobs() {
  for (let i = 0; i < 300 && [...RJ._jobs.values()].some(j => j.state === 'RUNNING'); i++) await new Promise(r => setTimeout(r, 50));
}

// No Splose auto-sync timer may outlive the file (it would log after the pool ends).
beforeAll(async () => { process.env.ENABLE_SPLOSE_AUTO_SYNC = 'false'; await seedMmmDataset(); });
beforeEach(async () => { await waitJobs(); await truncateAll(); require('../../auth')._resetLoginRateLimit(); SB.setSploseSource(OFF); });
afterAll(async () => {
  await waitJobs();
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-G3'`);
  await closePool();
});

describe('1. early intervention decided by age on the session date, per client', () => {
  test('a five-year-old bills the Early Childhood codes (session and travel); an adult the standard ones; the line says why', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'kid', planManaged('Kit Kid', yearsBefore(day(0), 5)));
    await profile(agent, 'adult', planManaged('Ada Adult', '1980-01-01'));
    // The retired booking switch decides nothing any more: the adult booked "EI" still bills standard.
    await session_(pr, { clientId: 'kid', clientName: 'Kit Kid', date: day(0), start: '09:00', booking: { kind: 'therapy', group: 'direct', clientId: 'kid' } });
    await session_(pr, { clientId: 'adult', clientName: 'Ada Adult', date: day(0), start: '11:00',
      booking: { kind: 'therapy-ei', group: 'direct', clientId: 'adult', earlyIntervention: true } });
    await run(agent, day(0), day(4));

    const kid = await linesFor(agent, 'kid');
    expect(kid.length).toBeGreaterThan(1);                     // session + travel
    for (const l of kid.filter(l => l.item_code)) expect(l.item_code).toMatch(/_0118_/);
    const kidSession = kid.find(l => l.component === 'SESSION');
    expect(kidSession.calculation).toMatchObject({ earlyIntervention: true, earlyInterventionBasis: { source: 'age', age: 5 } });

    const adult = await linesFor(agent, 'adult');
    for (const l of adult.filter(l => l.item_code)) expect(l.item_code).toMatch(/_0128_/);
    expect(adult.find(l => l.component === 'SESSION').calculation).toMatchObject({ earlyIntervention: false, earlyInterventionBasis: { source: 'age' } });
    expect(await openIssues(agent, 'CLIENT_DOB_MISSING')).toHaveLength(0);
  });

  test('the 10th birthday is the line: the day before is early intervention, the day itself is not', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0), day(1)]);
    await profile(agent, 'b', planManaged('Bea Birthday', yearsBefore(day(1), 10)));
    const before = await session_(pr, { clientId: 'b', clientName: 'Bea Birthday', date: day(0) });
    const on = await session_(pr, { clientId: 'b', clientName: 'Bea Birthday', date: day(1) });
    await run(agent, day(0), day(4));
    const s = (await linesFor(agent, 'b')).filter(l => l.component === 'SESSION');
    expect(s.find(l => l.calendar_event_id === before).item_code).toBe('15_617_0118_1_3');
    expect(s.find(l => l.calendar_event_id === on).item_code).toBe('15_617_0128_1_3');
  });

  test('each client on a multi-client non-face-to-face block is decided on their own', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'kid', planManaged('Kit Kid', yearsBefore(day(0), 3)));
    await profile(agent, 'adult', planManaged('Ada Adult', '1975-06-30'));
    await nf2fBlock(pr, { date: day(0), clients: [{ clientId: 'kid', clientName: 'Kit Kid' }, { clientId: 'adult', clientName: 'Ada Adult' }],
      allocation: [{ clientId: 'kid', percent: 50 }, { clientId: 'adult', percent: 50 }] });
    await run(agent, day(0), day(4));
    const k = (await linesFor(agent, 'kid')).find(l => l.component === 'NF2F');
    const a = (await linesFor(agent, 'adult')).find(l => l.component === 'NF2F');
    expect(k.item_code).toBe('15_617_0118_1_3_NF');
    expect(a.item_code).toBe('15_617_0128_1_3_NF');
  });

  test('unknown date of birth is flagged, never guessed: the draft is held, cannot be finalised, and the quick fix decides it', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'u', planManaged('Una Unknown'));        // no date of birth
    await session_(pr, { clientId: 'u', clientName: 'Una Unknown', date: day(0) });
    await run(agent, day(0), day(4));

    const [item] = await openIssues(agent, 'CLIENT_DOB_MISSING');
    expect(item).toMatchObject({ severity: 'BLOCKING', client_id: 'u' });
    expect(item.message).toMatch(/Una Unknown's date of birth is not recorded/);
    const inv = await invoiceFor(agent, 'u');
    expect(inv.display_status).toBe('NEEDS_ATTENTION');
    const [line] = await linesFor(agent, 'u');
    expect(line.calculation.earlyInterventionBasis).toMatchObject({ source: 'unknown_dob', provisional: true, booked: false });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);

    // Only a real answer fixes it.
    const still = await agent.post(`/api/invoicing/issues/${item.id}/quick-fix`).send({});
    expect(still.status).toBe(400);
    expect(still.body.code).toBe('STILL_MISSING');
    const bad = await agent.put('/api/invoicing/clients/u').send({ dateOfBirth: '2999-01-01' });
    expect(bad.status).toBe(400);

    const saved = await profile(agent, 'u', { dateOfBirth: yearsBefore(day(0), 7) });
    expect(saved.profile).toMatchObject({ date_of_birth: yearsBefore(day(0), 7), date_of_birth_source: 'OWNER' });
    const fx = await agent.post(`/api/invoicing/issues/${item.id}/quick-fix`).send({});
    expect(fx.status).toBe(202);
    await waitJobs();
    expect(await openIssues(agent, 'CLIENT_DOB_MISSING')).toHaveLength(0);
    const [after] = (await linesFor(agent, 'u')).filter(l => l.component === 'SESSION');
    expect(after.item_code).toBe('15_617_0118_1_3');
    expect((await invoiceFor(agent, 'u')).display_status).not.toBe('NEEDS_ATTENTION');

    // The audit says the date of birth was set, never the date.
    const { rows } = await db.pool.query(
      `SELECT before_state AS before, after_state AS after FROM billing_audit_events WHERE action = 'billing_profile.updated' AND entity_id = 'u' ORDER BY created_at DESC LIMIT 1`);
    expect(JSON.stringify(rows[0])).not.toContain(yearsBefore(day(0), 7));
    expect(rows[0].after).toMatchObject({ dateOfBirth: 'recorded' });
  });

  test('a dismissed date-of-birth item comes back on the next run while the date is still missing', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'u', planManaged('Una Unknown'));
    await session_(pr, { clientId: 'u', clientName: 'Una Unknown', date: day(0) });
    await run(agent, day(0), day(4));
    const [item] = await openIssues(agent, 'CLIENT_DOB_MISSING');
    expect((await agent.post(`/api/invoicing/issues/${item.id}/dismiss`).send({})).status).toBe(200);
    await run(agent, day(0), day(4));
    expect(await openIssues(agent, 'CLIENT_DOB_MISSING')).toHaveLength(1);
  });

  test('a blank date of birth is filled from Splose\'s patient record (never over the owner\'s)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 's1', planManaged('Sam Splose'));
    await profile(agent, 's2', planManaged('Owen Owner', '1990-02-02'));
    SB.setSploseSource({
      isConfigured: () => true,
      getInvoices: async () => [], getSupportActivities: async () => [], getAppointments: async () => [],
      getContacts: async () => [], getServices: async () => [],
      getPatientBillingDetails: async () => [
        { id: 's1', fullName: 'Sam Splose', dateOfBirth: yearsBefore(day(0), 4) },
        { id: 's2', fullName: 'Owen Owner', dateOfBirth: '2020-01-01' },
      ],
    });
    await session_(pr, { clientId: 's1', clientName: 'Sam Splose', date: day(0), start: '09:00' });
    await session_(pr, { clientId: 's2', clientName: 'Owen Owner', date: day(0), start: '11:00' });
    await run(agent, day(0), day(4));
    const { rows } = await db.pool.query(
      `SELECT client_id, to_char(date_of_birth,'YYYY-MM-DD') AS dob, date_of_birth_source AS src FROM billing_profiles ORDER BY client_id`);
    expect(rows).toEqual([
      { client_id: 's1', dob: yearsBefore(day(0), 4), src: 'SPLOSE' },
      { client_id: 's2', dob: '1990-02-02', src: 'OWNER' },
    ]);
    expect((await linesFor(agent, 's1')).find(l => l.component === 'SESSION').item_code).toBe('15_617_0118_1_3');
    expect((await linesFor(agent, 's2')).find(l => l.component === 'SESSION').item_code).toBe('15_617_0128_1_3');
  });

  test('the override on an event wins over the age rule (and decides a client with no date of birth)', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'kid', planManaged('Kit Kid', yearsBefore(day(0), 6)));
    await profile(agent, 'adult', planManaged('Ada Adult', '1980-01-01'));
    await profile(agent, 'u', planManaged('Una Unknown'));
    await session_(pr, { clientId: 'kid', clientName: 'Kit Kid', date: day(0), start: '08:00',
      booking: { kind: 'therapy', group: 'direct', clientId: 'kid' }, eiOverrides: { kid: false } });
    await session_(pr, { clientId: 'adult', clientName: 'Ada Adult', date: day(0), start: '10:00',
      booking: { kind: 'therapy', group: 'direct', clientId: 'adult' }, eiOverrides: { adult: true } });
    await session_(pr, { clientId: 'u', clientName: 'Una Unknown', date: day(0), start: '12:00',
      booking: { kind: 'therapy', group: 'direct', clientId: 'u' }, eiOverrides: { u: true } });
    await run(agent, day(0), day(4));
    const k = (await linesFor(agent, 'kid')).find(l => l.component === 'SESSION');
    const a = (await linesFor(agent, 'adult')).find(l => l.component === 'SESSION');
    const u = (await linesFor(agent, 'u')).find(l => l.component === 'SESSION');
    expect(k).toMatchObject({ item_code: '15_617_0128_1_3' });
    expect(k.calculation.earlyInterventionBasis).toMatchObject({ source: 'override', age: 6 });
    expect(a).toMatchObject({ item_code: '15_617_0118_1_3' });
    expect(u).toMatchObject({ item_code: '15_617_0118_1_3' });
    expect(await openIssues(agent, 'CLIENT_DOB_MISSING')).toHaveLength(0);
  });

  test('guards: a therapist cannot read or set a client date of birth; unauthenticated is 401', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'therapist', org.id);
    expect((await agent.put('/api/invoicing/clients/x').send({ dateOfBirth: '2020-01-01' })).status).toBe(403);
    expect((await agent.get('/api/invoicing/clients/x')).status).toBe(403);
    expect((await request(app).put('/api/invoicing/clients/x').send({ dateOfBirth: '2020-01-01' })).status).toBe(401);
  });
});

describe('master — date of birth follow-ups (G3-8, G3-9)', () => {
  test('G3-8: a date of birth cleared after Finalise holds the Ready invoice (no send); entered again with nothing open, the item closes at once', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'a1', planManaged('Ada Adult', '1985-07-20'));
    await session_(pr, { clientId: 'a1', clientName: 'Ada Adult', date: day(0) });
    await run(agent, day(0), day(4));
    const inv = await invoiceFor(agent, 'a1');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    const cleared = await profile(agent, 'a1', { dateOfBirth: null });
    expect(cleared.job).toBeTruthy();
    await waitJobs();
    expect(await openIssues(agent, 'CLIENT_DOB_MISSING')).toHaveLength(1);
    const d = (await agent.get(`/api/invoicing/invoices/${inv.id}`)).body;
    expect(d.invoice.status).toBe('READY');
    expect(d.invoice.display_status).toBe('NEEDS_ATTENTION');
    expect(d.issues.map(i => i.issue_type)).toContain('CLIENT_DOB_MISSING');
    const sent = await agent.post(`/api/invoicing/invoices/${inv.id}/mark-sent`).send({});
    expect([sent.status, sent.body.code]).toEqual([409, 'NEEDS_ATTENTION']);
    // Sent anyway (here: by SQL, as the tester did before the fix), then the date is entered: nothing open to
    // re-price, but the item's own period runs again and closes it.
    await db.pool.query(`UPDATE invoices SET status = 'SENT', sent_status = 'SENT', sent_at = NOW() WHERE id = $1`, [inv.id]);
    const set = await profile(agent, 'a1', { dateOfBirth: '1985-07-20' });
    expect(set.job).toBeTruthy();
    await waitJobs();
    expect(await openIssues(agent, 'CLIENT_DOB_MISSING')).toHaveLength(0);
  });

  test('G3-9: saving the profile with the same date of birth keeps where it came from', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await profile(agent, 's1', planManaged('Sam Splose'));
    await db.pool.query(`UPDATE billing_profiles SET date_of_birth = '2018-05-06', date_of_birth_source = 'SPLOSE' WHERE client_id = 's1'`);
    await profile(agent, 's1', { dateOfBirth: '2018-05-06', billingNotes: 'Call first' });
    const src = async () => (await db.pool.query(`SELECT date_of_birth_source AS s FROM billing_profiles WHERE client_id = 's1'`)).rows[0].s;
    expect(await src()).toBe('SPLOSE');
    await profile(agent, 's1', { dateOfBirth: '2018-05-07' });
    expect(await src()).toBe('OWNER');
  });
});

describe('master — a dismissed date-of-birth item never leaves a provisional draft finalisable', () => {
  test('Dismiss of CLIENT_DOB_MISSING while the date is still missing: the item stays open and Finalise refuses', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, [day(0)]);
    await profile(agent, 'u1', planManaged('Una Unknown'));
    await session_(pr, { clientId: 'u1', clientName: 'Una Unknown', date: day(0) });
    await run(agent, day(0), day(4));
    const [it] = await openIssues(agent, 'CLIENT_DOB_MISSING');
    const d = await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({ reason: 'later' });
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ reraised: true });
    expect(await openIssues(agent, 'CLIENT_DOB_MISSING')).toHaveLength(1);
    const inv = await invoiceFor(agent, 'u1');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);
  });
});

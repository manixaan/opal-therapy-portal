'use strict';

/**
 * The calendar event panel, in place (owner, 7 Dec 2026; event-type-routes.js):
 *   - Swap type: the SAME event (same id) becomes another session type and
 *     its invoice line is re-priced — no new appointment, nothing deleted,
 *     nothing written to Splose or Outlook.
 *   - Early intervention: a per-client override on the event wins over the
 *     age rule, is audited, and shows on the invoice line's calculation.
 *   - Smart Booking's indication for a picked client (EI / standard / unknown).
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

const PASSWORD = 'EvType1!x';
setMapsProvider({
  async geocode() { return { lng: 102.5, lat: -19.5, precise: true, provider: 'test' }; },   // MM1 square
  async route() { return { minutes: 10, km: 8, provider: 'test_routes' }; },
});
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-EVT'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-EVT', 'synthetic test squares', TRUE) RETURNING id`);
  const coords = Float64Array.from([102, -20, 102, -19, 103, -19, 103, -20, 102, -20]);
  await db.pool.query(
    `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords)
     VALUES ($1,1,0,102,-20,103,-19,$2)`, [ds.id, Buffer.from(coords.buffer)]);
}

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../event-type-routes'));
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

async function withSchedule(u, dates) {
  const schedule = {};
  for (const d of dates) { const wk = DR.weekKeyForDate(d); schedule[wk] = schedule[wk] || {}; schedule[wk][DR.dayKeyForDate(d)] = 'home-1'; }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: 'Base, Perth WA 6000 Zone MM1' }] }), JSON.stringify(schedule)]);
}
async function eventFor(user, { clientId, clientName, date = day(0), start = '09:00', booking, status = 'confirmed', eventType = 'therapy' }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + 3600000).toISOString();
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [user.id, clientName || 'Block', s, e, clientId ? `${clientName} home, Zone MM1` : '', eventType, status,
      booking && booking.group === 'direct' ? clientId : null, booking && booking.group === 'direct' ? clientName : null,
      user.organisation_id, JSON.stringify({ booking, travel: { after: { kind: 'base', id: 'home-1' } } })]);
  return r.id;
}
const planManaged = (name, dob) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM1`, ...(dob ? { dateOfBirth: dob } : {}) });
async function profile(agent, clientId, body) { const r = await agent.put(`/api/invoicing/clients/${clientId}`).send(body); expect(r.status).toBe(200); }
async function run(agent) { const r = await agent.post('/api/invoicing/runs').send({ from: day(0), to: day(4) }); expect(r.status).toBe(201); }
async function sessionLine(eventId) {
  const { rows: [l] } = await db.pool.query(
    `SELECT item_code, description, calculation FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'SESSION' AND line_status = 'ACTIVE'`, [eventId]);
  return l || null;
}
async function waitJobs() {
  for (let i = 0; i < 300 && [...RJ._jobs.values()].some(j => j.state === 'RUNNING'); i++) await new Promise(r => setTimeout(r, 50));
}

// No Splose auto-sync timer may outlive the file (it would log after the pool ends).
beforeAll(async () => { process.env.ENABLE_SPLOSE_AUTO_SYNC = 'false'; await seedMmmDataset(); });
beforeEach(async () => { await waitJobs(); await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(async () => {
  await waitJobs();
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-EVT'`);
  await closePool();
});

describe('Swap type in place', () => {
  test('the same event becomes the new type: same id, no new or deleted event, re-priced, audited, nothing queued for Splose', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const ther = await login(app, 'therapist', org.id);
    await withSchedule(ther.user, [day(0)]);
    await profile(owner.agent, 'c1', planManaged('Cara Client', '1980-01-01'));
    const id = await eventFor(ther.user, { clientId: 'c1', clientName: 'Cara Client', booking: { kind: 'therapy', group: 'direct', clientId: 'c1', clientName: 'Cara Client' } });
    await run(owner.agent);
    expect((await sessionLine(id)).description).toMatch(/Therapy Session/);
    const { rows: [{ n: before }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM events`);

    const r = await ther.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'assessment' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, eventId: id, booking: { kind: 'assessment', group: 'direct', clientId: 'c1' }, eventType: 'therapy' });

    const { rows: evs } = await db.pool.query(`SELECT id, is_deleted, custom_metadata, client_id FROM events`);
    expect(evs).toHaveLength(before);
    expect(evs[0]).toMatchObject({ id, client_id: 'c1' });
    expect(evs[0].is_deleted).not.toBe(true);
    expect(evs[0].custom_metadata.booking.kind).toBe('assessment');
    expect(evs[0].custom_metadata.travel).toEqual({ after: { kind: 'base', id: 'home-1' } });   // the rest of the event is kept
    // The invoicing trigger queued it (migration 107); a run re-prices the same line.
    const { rows: dirty } = await db.pool.query(`SELECT event_id FROM invoicing_dirty_events WHERE event_id = $1`, [id]);
    expect(dirty).toHaveLength(1);
    await run(owner.agent);
    expect((await sessionLine(id)).description).toMatch(/Assessment Session/);
    const { rows: audit } = await db.pool.query(
      `SELECT before_state, after_state FROM billing_audit_events WHERE action = 'event.type_swapped' AND entity_id = $1`, [id]);
    expect(audit).toEqual([expect.objectContaining({ before_state: expect.objectContaining({ kind: 'therapy' }), after_state: expect.objectContaining({ kind: 'assessment' }) })]);
    const { rows: queued } = await db.pool.query(`SELECT 1 FROM splose_sync_queue WHERE event_id = $1`, [id]);
    expect(queued).toHaveLength(0);
  });

  test('a session becomes non-face-to-face (and keeps its client); event type follows', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent, user } = await login(app, 'therapist', org.id);
    const id = await eventFor(user, { clientId: 'c1', clientName: 'Cara Client', booking: { kind: 'therapy', group: 'direct', clientId: 'c1', clientName: 'Cara Client' } });
    const r = await agent.post(`/api/events/${id}/swap-type`).send({ kind: 'case-noting' });
    expect(r.status).toBe(200);
    expect(r.body.booking).toMatchObject({ kind: 'case-noting', group: 'nf2f', clients: [{ clientId: 'c1', clientName: 'Cara Client' }] });
    const { rows: [e] } = await db.pool.query(`SELECT event_type FROM events WHERE id = $1`, [id]);
    expect(e.event_type).toBe('report');
  });

  test('refused before anything is written: unknown type, same type, travel, cancelled, several clients onto a one-client type', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent, user } = await login(app, 'therapist', org.id);
    const id = await eventFor(user, { clientId: 'c1', clientName: 'C', booking: { kind: 'therapy', group: 'direct', clientId: 'c1', clientName: 'C' } });
    expect((await agent.post(`/api/events/${id}/swap-type`).send({ kind: 'nonsense' })).status).toBe(400);
    expect((await agent.post(`/api/events/${id}/swap-type`).send({ kind: 'therapy-ei' })).status).toBe(400);   // EI is not a type any more
    expect((await agent.post(`/api/events/${id}/swap-type`).send({ kind: 'therapy' })).status).toBe(409);
    const travel = await eventFor(user, { start: '12:00', eventType: 'travel', booking: { kind: 'travel-block', group: 'travel', route: { from: 'a', to: 'b' } } });
    expect((await agent.post(`/api/events/${travel}/swap-type`).send({ kind: 'therapy' })).status).toBe(409);
    const gone = await eventFor(user, { clientId: 'c1', clientName: 'C', start: '14:00', status: 'cancelled', booking: { kind: 'therapy', group: 'direct', clientId: 'c1' } });
    expect((await agent.post(`/api/events/${gone}/swap-type`).send({ kind: 'assessment' })).status).toBe(409);
    const multi = await eventFor(user, { start: '16:00', eventType: 'report', booking: { kind: 'case-noting', group: 'nf2f', clientId: 'a',
      clients: [{ clientId: 'a', clientName: 'A' }, { clientId: 'b', clientName: 'B' }] } });
    const r = await agent.post(`/api/events/${multi}/swap-type`).send({ kind: 'therapy' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/2 clients/);
    // An MDT takes several: allowed.
    expect((await agent.post(`/api/events/${multi}/swap-type`).send({ kind: 'mdt' })).status).toBe(200);
    const { rows } = await db.pool.query(`SELECT custom_metadata->'booking'->>'kind' AS k FROM events WHERE id = ANY($1::uuid[]) ORDER BY start_time`, [[id, gone]]);
    expect(rows.map(x => x.k)).toEqual(['therapy', 'therapy']);
  });

  test('guards: someone else\'s calendar is 404 (owner/admin of the same organisation may), read-only is 403, signed out is 401', async () => {
    const app = buildApp(); const org = await seedOrganisation(); const other = await seedOrganisation('Other');
    const a = await login(app, 'therapist', org.id);
    const b = await login(app, 'therapist', org.id);
    const ro = await login(app, 'read_only', org.id);
    const admin = await login(app, 'admin', org.id);
    const foreignOwner = await login(app, 'owner', other.id);
    const id = await eventFor(a.user, { clientId: 'c1', clientName: 'C', booking: { kind: 'therapy', group: 'direct', clientId: 'c1' } });
    expect((await b.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'assessment' })).status).toBe(404);
    expect((await foreignOwner.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'assessment' })).status).toBe(404);
    expect((await ro.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'assessment' })).status).toBe(403);
    expect((await request(app).post(`/api/events/${id}/swap-type`).send({ kind: 'assessment' })).status).toBe(401);
    expect((await b.agent.put(`/api/events/${id}/early-intervention`).send({ clientId: 'c1', override: true })).status).toBe(404);
    expect((await ro.agent.put(`/api/events/${id}/early-intervention`).send({ clientId: 'c1', override: true })).status).toBe(403);
    expect((await request(app).get(`/api/events/${id}/early-intervention`)).status).toBe(401);
    expect((await admin.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'assessment' })).status).toBe(200);
  });
});

describe('Early intervention override per event, per client', () => {
  test('tick / untick wins over the age rule, is audited, and shows on the line; null goes back to the rule', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const ther = await login(app, 'therapist', org.id);
    await withSchedule(ther.user, [day(0)]);
    await profile(owner.agent, 'ad', planManaged('Ada Adult', '1980-01-01'));
    const id = await eventFor(ther.user, { clientId: 'ad', clientName: 'Ada Adult', booking: { kind: 'therapy', group: 'direct', clientId: 'ad', clientName: 'Ada Adult' } });

    let g = await ther.agent.get(`/api/events/${id}/early-intervention`);
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ billable: true, clients: [{ clientId: 'ad', rule: 'STANDARD', override: null, effective: false }] });
    expect(JSON.stringify(g.body)).not.toContain('1980');                                    // never the date of birth

    expect((await ther.agent.put(`/api/events/${id}/early-intervention`).send({ clientId: 'ad', override: 'yes' })).status).toBe(400);
    expect((await ther.agent.put(`/api/events/${id}/early-intervention`).send({ clientId: 'zz', override: true })).status).toBe(409);
    const put = await ther.agent.put(`/api/events/${id}/early-intervention`).send({ clientId: 'ad', override: true });
    expect(put.status).toBe(200);
    g = await ther.agent.get(`/api/events/${id}/early-intervention`);
    expect(g.body.clients[0]).toMatchObject({ rule: 'STANDARD', override: true, effective: true });

    await run(owner.agent);
    const l = await sessionLine(id);
    expect(l.item_code).toBe('15_617_0118_1_3');
    expect(l.calculation).toMatchObject({ earlyIntervention: true, earlyInterventionBasis: { source: 'override' } });
    const { rows: audit } = await db.pool.query(
      `SELECT before_state, after_state FROM billing_audit_events WHERE action = 'event.early_intervention_override' AND entity_id = $1`, [id]);
    expect(audit).toEqual([{ before_state: { clientId: 'ad', override: null }, after_state: { clientId: 'ad', override: true } }]);

    // Back to the age rule: the override is gone from the event, the line is standard again.
    expect((await ther.agent.put(`/api/events/${id}/early-intervention`).send({ clientId: 'ad', override: null })).status).toBe(200);
    const { rows: [e] } = await db.pool.query(`SELECT custom_metadata FROM events WHERE id = $1`, [id]);
    expect(e.custom_metadata.eiOverrides).toBeUndefined();
    await run(owner.agent);
    expect((await sessionLine(id)).item_code).toBe('15_617_0128_1_3');
  });

  test('a multi-client block is overridden per client; a swap keeps the override; a non-billable block offers none', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const { agent, user } = await login(app, 'therapist', org.id);
    await profile(owner.agent, 'k', planManaged('Kit Kid', yearsBefore(day(0), 4)));
    await profile(owner.agent, 'a', planManaged('Ada Adult', '1980-01-01'));
    const id = await eventFor(user, { eventType: 'report', booking: { kind: 'case-noting', group: 'nf2f', clientId: 'k',
      clients: [{ clientId: 'k', clientName: 'Kit Kid' }, { clientId: 'a', clientName: 'Ada Adult' }] } });
    let g = await agent.get(`/api/events/${id}/early-intervention`);
    expect(g.body.clients.map(c => [c.clientId, c.rule, c.effective])).toEqual([['k', 'EI', true], ['a', 'STANDARD', false]]);
    expect((await agent.put(`/api/events/${id}/early-intervention`).send({ clientId: 'k', override: false })).status).toBe(200);
    g = await agent.get(`/api/events/${id}/early-intervention`);
    expect(g.body.clients.map(c => [c.clientId, c.override, c.effective])).toEqual([['k', false, false], ['a', null, false]]);
    expect((await agent.post(`/api/events/${id}/swap-type`).send({ kind: 'case-management' })).status).toBe(200);
    g = await agent.get(`/api/events/${id}/early-intervention`);
    expect(g.body.clients[0]).toMatchObject({ clientId: 'k', override: false });

    const lunch = await eventFor(user, { start: '12:00', eventType: 'lunch', booking: { kind: 'lunch', group: 'other', clientId: null } });
    expect((await agent.get(`/api/events/${lunch}/early-intervention`)).body).toMatchObject({ billable: false, clients: [] });
    expect((await agent.put(`/api/events/${lunch}/early-intervention`).send({ clientId: 'k', override: true })).status).toBe(409);
  });
});

describe('Smart Booking: the picked client\'s early intervention indication', () => {
  test('EI / STANDARD / UNKNOWN by age on the booking date — never the date of birth; guarded', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    await profile(owner.agent, 'k', planManaged('Kit Kid', '2020-05-10'));
    await profile(owner.agent, 'a', planManaged('Ada Adult', '1980-01-01'));
    const st = async (id, date) => (await owner.agent.get(`/api/early-intervention/clients/${id}?date=${date}`)).body;
    expect(await st('k', '2030-05-09')).toEqual({ clientId: 'k', date: '2030-05-09', status: 'EI' });
    expect((await st('k', '2030-05-10')).status).toBe('STANDARD');
    expect((await st('a', '2026-12-07')).status).toBe('STANDARD');
    expect((await st('nobody', '2026-12-07')).status).toBe('UNKNOWN');
    expect((await owner.agent.get('/api/early-intervention/clients/bad id!')).status).toBe(400);
    const ro = await login(app, 'read_only', org.id);
    expect((await ro.agent.get('/api/early-intervention/clients/k')).status).toBe(403);
    expect((await request(app).get('/api/early-intervention/clients/k')).status).toBe(401);
  });
});

describe('master — Swap type round trips and Splose records (G3-1, G3-2, G4-3)', () => {
  const lines = async eventId => (await db.pool.query(
    `SELECT component, item_code, description FROM invoice_lines WHERE calendar_event_id = $1 AND line_status = 'ACTIVE' ORDER BY component`, [eventId])).rows;

  test('G3-1: face to face → Telehealth → back is face to face again (no _TH, travel back); a real Teams invite stays online', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const ther = await login(app, 'therapist', org.id);
    await withSchedule(ther.user, [day(0)]);
    await profile(owner.agent, 'c1', planManaged('Cara Client', '1980-01-01'));
    const id = await eventFor(ther.user, { clientId: 'c1', clientName: 'Cara Client', booking: { kind: 'therapy', group: 'direct', clientId: 'c1', clientName: 'Cara Client' } });
    await run(owner.agent);
    const before = await lines(id);
    expect(before.find(l => l.component === 'SESSION').item_code).toBe('15_617_0128_1_3');
    expect((await ther.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'telehealth' })).status).toBe(200);
    await run(owner.agent);
    expect((await lines(id)).find(l => l.component === 'SESSION').item_code).toMatch(/_TH$/);
    const back = await ther.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'therapy' });
    expect(back.status).toBe(200);
    const { rows: [ev] } = await db.pool.query(`SELECT is_teams_meeting FROM events WHERE id = $1`, [id]);
    expect(ev.is_teams_meeting).toBe(false);
    await run(owner.agent);
    expect(await lines(id)).toEqual(before);
    const { rows: audit } = await db.pool.query(
      `SELECT after_state FROM billing_audit_events WHERE action = 'event.type_swapped' AND entity_id = $1 ORDER BY created_at`, [id]);
    expect(audit.map(a => a.after_state.online)).toEqual([true, false]);
    // An Outlook Teams invite (join link) is online whatever its type.
    await db.pool.query(`UPDATE events SET is_teams_meeting = TRUE, teams_join_link = 'https://teams.example/join' WHERE id = $1`, [id]);
    expect((await ther.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'assessment' })).status).toBe(200);
    expect((await db.pool.query(`SELECT is_teams_meeting FROM events WHERE id = $1`, [id])).rows[0].is_teams_meeting).toBe(true);
  });

  test('G3-2: a client session swapped to Lunch / PD / Supervision swaps back to the same client', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const owner = await login(app, 'owner', org.id);
    const ther = await login(app, 'therapist', org.id);
    await withSchedule(ther.user, [day(0)]);
    await profile(owner.agent, 'c1', planManaged('Cara Client', '1980-01-01'));
    const id = await eventFor(ther.user, { clientId: 'c1', clientName: 'Cara Client', booking: { kind: 'therapy', group: 'direct', clientId: 'c1', clientName: 'Cara Client' } });
    await run(owner.agent);
    const before = await lines(id);
    for (const away of ['lunch', 'pd', 'supervision']) {
      expect((await ther.agent.post(`/api/events/${id}/swap-type`).send({ kind: away })).status).toBe(200);
      await run(owner.agent);
      expect(await lines(id)).toEqual([]);
      const r = await ther.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'therapy' });
      expect([r.status, r.body.booking && r.body.booking.clientId]).toEqual([200, 'c1']);
      await run(owner.agent);
      expect(await lines(id)).toEqual(before);
    }
  });

  test('G4-3: a report whose Splose support activity is published, swapped to a session, raises "change it in Splose by hand" — nothing sent or created', async () => {
    const env = { a: process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES, d: process.env.ENABLE_SPLOSE_DRAFT_SYNC };
    process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES = 'true'; process.env.ENABLE_SPLOSE_DRAFT_SYNC = 'true';
    try {
      const app = buildApp(); const org = await seedOrganisation();
      const ther = await login(app, 'therapist', org.id);
      const id = await eventFor(ther.user, { clientId: 'c1', clientName: 'Cara Client', eventType: 'report',
        booking: { kind: 'fca', group: 'report', clientId: 'c1', clientName: 'Cara Client' } });
      const { rows: [ev] } = await db.pool.query(`SELECT start_time, end_time FROM events WHERE id = $1`, [id]);
      await db.pool.query(`UPDATE events SET custom_metadata = custom_metadata || jsonb_build_object('sploseActivities', $2::jsonb) WHERE id = $1`,
        [id, JSON.stringify({ c1: { id: '7001', start: ev.start_time, end: ev.end_time } })]);
      const r = await ther.agent.post(`/api/events/${id}/swap-type`).send({ kind: 'therapy' });
      expect(r.status).toBe(200);
      expect(r.body.sploseByHand).toBe(1);
      const q = async () => (await db.pool.query(
        `SELECT action, status, error, payload FROM splose_sync_queue WHERE event_id = $1 AND status IN ('pending','failed')`, [id])).rows;
      let rows = await q();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: 'cancel', status: 'failed', payload: expect.objectContaining({ target: 'activity', sploseActivityId: '7001' }) });
      expect(rows[0].error).toMatch(/by hand/);
      // A later move of the (now) session keeps the one by-hand item — never silence, never a second copy.
      await require('../../splose-activity-sync').queueEventChanged(require('../../database'), id, ther.user.id);
      rows = await q();
      expect(rows.map(x => x.action)).toEqual(['cancel']);
      // Swapping a report with nothing in Splose raises nothing.
      const plain = await eventFor(ther.user, { clientId: 'c1', clientName: 'Cara Client', start: '13:00', eventType: 'report',
        booking: { kind: 'at-report', group: 'report', clientId: 'c1', clientName: 'Cara Client' } });
      const r2 = await ther.agent.post(`/api/events/${plain}/swap-type`).send({ kind: 'therapy' });
      expect([r2.status, r2.body.sploseByHand]).toEqual([200, 0]);
    } finally {
      if (env.a === undefined) delete process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES; else process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES = env.a;
      if (env.d === undefined) delete process.env.ENABLE_SPLOSE_DRAFT_SYNC; else process.env.ENABLE_SPLOSE_DRAFT_SYNC = env.d;
    }
  });
});

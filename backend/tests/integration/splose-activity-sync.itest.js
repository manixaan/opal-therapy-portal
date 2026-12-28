'use strict';

/**
 * Reports and non-face-to-face work → Splose APPOINTMENTS, records only
 * (splose-activity-sync.js). Real *_test database; Splose and Microsoft mocked.
 *
 * Pins:
 *   - flags off: nothing queued / nothing sent
 *   - a report queues one copy, a non-face-to-face block one per client for its
 *     TIMED minutes; case noting and travel nothing; no client_id on the event
 *   - publishing books an appointment on the right service, never a support
 *     activity; its id stays on the event's metadata, never events.splose_id
 *   - moving or deleting the block moves or cancels that appointment
 *   - the portal knows its own copies: the watcher and the import never bring
 *     one back as a new booking
 *   - a support activity made before 23 Dec 2026 is still fixed by hand
 */

// Caseload scoping (3 Dec 2026) is pinned by its own tests; here any client books.
jest.mock('../../splose-caseload', () => ({
  ...jest.requireActual('../../splose-caseload'),
  refuseOutsideCaseload: async () => null,
  caseloadParam: (req, res, next) => next(),
  caseloadBody: (req, res, next) => next(),
  filterToCaseload: async (req, rows) => rows,
}));
jest.mock('../../outlook-oauth', () => ({
  MICROSOFT_OAUTH_CONFIG: { scopes: ['Calendars.ReadWrite'] },
  getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(), refreshAccessToken: jest.fn(),
  getOutlookCalendarEvents: jest.fn(async () => []),
  getOutlookCalendarDelta: jest.fn(async () => ({ changed: [], deleted: [], deltaToken: 't' })),
  createOutlookEvent: jest.fn(async () => ({ outlookId: 'OL-' + Math.random().toString(36).slice(2, 8) })),
  updateOutlookEvent: jest.fn(async () => ({})),
  deleteOutlookEvent: jest.fn(async () => ({})),
  subscribeToCalendarChanges: jest.fn(),
}));

const mockSplose = {
  isConfigured: () => true,
  createAppointment: jest.fn(async (d) => ({ id: 7001, ...d })),
  createSupportActivity: jest.fn(async (d) => ({ id: 8801, ...d })),
  updateAppointment: jest.fn(async () => ({})),
  cancelAppointment: jest.fn(async () => 1),
  getCancellationReasons: jest.fn(async () => [{ id: 57066, reason: 'Other' }]),
  getLocations: jest.fn(async () => [{ id: 9456, title: 'Opal Therapy', archived: false }]),
  fetchAllCases: jest.fn(async () => [{ id: 300, patientId: 41, status: 'Active' }, { id: 301, patientId: 42, status: 'Active' }]),
  getServices: jest.fn(async () => [
    { id: 125320, title: 'Therapy Session', for: 'appointment' },
    { id: 5001, title: 'Functional Capacity Assessment', code: '15_617_0128_1_3_RR', for: 'appointment' },
    { id: 5011, title: 'Functional Capacity Assessment (Early Intervention - Under 9)', code: '15_617_0118_1_3_RR', for: 'appointment' },
    { id: 5002, title: 'Case Management', code: '15_617_0128_1_3_NF', for: 'appointment' },
    { id: 4001, title: 'FCA (Report Writing)', for: 'support activity', archived: true },
  ]),
  getAppointments: jest.fn(async () => []),
  getAppointment: jest.fn(async (id) => ({ id, patients: [{ patientId: 41, status: null }] })),
  getSupportActivities: jest.fn(async () => []),
  getPatients: jest.fn(async () => []),
};
jest.mock('../../splose-api', () => mockSplose);

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');

const PASSWORD = 'ActivitySync1';

beforeEach(async () => {
  await truncateAll();
  jest.clearAllMocks();
  require('../../auth')._resetLoginRateLimit();
  require('../../splose-sync-routes')._resetPublisher();
  process.env.ENABLE_SPLOSE_DRAFT_SYNC = 'true';
  process.env.ENABLE_SPLOSE_WRITE = 'true';
  process.env.ENABLE_OUTLOOK_WRITE = 'true';
  process.env.ENABLE_SPLOSE_AUTO_SYNC = 'false';
  process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES = 'true';
  process.env.ENABLE_SPLOSE_APPOINTMENT_COPIES = 'true';
});
afterEach(() => { delete process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES; delete process.env.ENABLE_SPLOSE_APPOINTMENT_COPIES; });
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../routes'));
  app.use('/', require('../../nf2f-routes'));
  app.use('/', require('../../splose-sync-routes'));
  return app;
}

async function agentFor(app, { role = 'therapist' } = {}) {
  const org = await seedOrganisation();
  const user = await seedUser({ role, password_hash: await bcrypt.hash(PASSWORD, 4), organisation_id: org.id });
  await db.pool.query(
    `UPDATE users SET access_token = 'tok', refresh_token = 'ref', token_expires_at = NOW() + interval '1 hour' WHERE id = $1`, [user.id]);
  await db.pool.query(
    `INSERT INTO therapist_profiles (user_id, display_name, splose_practitioner_id) VALUES ($1, 'Test Therapist', '88167')`, [user.id]);
  await db.pool.query(`INSERT INTO billing_profiles (organisation_id, client_id, date_of_birth) VALUES ($1, '41', '1990-01-01'), ($1, '42', '1990-01-01') ON CONFLICT DO NOTHING`, [org.id]);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return { agent, user, org };
}

const START = '2026-09-14T01:00:00.000Z';
const END   = '2026-09-14T03:00:00.000Z';

async function book(agent, title, booking) {
  const res = await agent.post('/api/outlook/events').send({ title, startTime: START, endTime: END, booking });
  expect(res.status).toBe(201);
  return res.body.dbId;
}
async function queueFor(eventId) {
  return (await db.pool.query(`SELECT action, status, payload, error FROM splose_sync_queue WHERE event_id = $1 ORDER BY created_at`, [eventId])).rows;
}
async function waitForIdle(agent) {
  for (let i = 0; i < 50; i++) {
    const st = await agent.get('/api/splose-sync/status');
    if (st.status === 200 && !st.body.running) return st.body;
    await new Promise(r => setTimeout(r, 40));
  }
  throw new Error('publish did not finish');
}

describe('what goes to Splose', () => {
  test('a requested report queues a copy for the block, with no client_id on the event', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'Functional Capacity Assessment (FCA) — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    const rows = await queueFor(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'create', status: 'pending',
      payload: { target: 'activity', group: 'report', bookingKind: 'fca', patientId: 41, start: START, end: END } });
    const ev = (await db.pool.query(`SELECT client_id, splose_id FROM events WHERE id = $1`, [id])).rows[0];
    expect(ev).toEqual({ client_id: null, splose_id: null });
  });

  test('case noting and travel blocks queue nothing', async () => {
    const { agent } = await agentFor(buildApp());
    const cn = await book(agent, 'Case Noting', { kind: 'case-noting', clients: [{ clientId: '41', clientName: 'Casey L' }] });
    const tr = await book(agent, 'Travel', { kind: 'travel-block', route: { from: '1 A St, Perth WA', to: '2 B St, Perth WA' } });
    await db.pool.query(
      `INSERT INTO event_billing_timers (event_id, user_id, status, accumulated_seconds, limit_seconds, stopped_at)
       SELECT id, user_id, 'STOPPED', 1800, 7200, NOW() FROM events WHERE id = $1`, [cn]);
    expect(await require('../../splose-activity-sync').queueNf2f(db, cn, null)).toBe(0);
    expect(await queueFor(cn)).toEqual([]);
    expect(await queueFor(tr)).toEqual([]);
  });

  test('a non-face-to-face block waits for its timer, then queues each client\'s timed minutes', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'Case Management', { kind: 'case-management',
      clients: [{ clientId: '41', clientName: 'Casey L' }, { clientId: '42', clientName: 'Jo M' }] });
    expect(await queueFor(id)).toEqual([]);                    // booked, not yet timed

    expect((await agent.post(`/api/events/${id}/nf2f/start`)).status).toBe(200);
    await db.pool.query(`UPDATE event_billing_timers SET run_started_at = NOW() - interval '40 minutes' WHERE event_id = $1`, [id]);
    expect((await agent.post(`/api/events/${id}/nf2f/stop`)).status).toBe(200);

    const rows = await queueFor(id);
    expect(rows.map(r => r.payload.patientId).sort()).toEqual([41, 42]);
    for (const r of rows) {
      expect(r).toMatchObject({ action: 'create', payload: { target: 'activity', group: 'nf2f', bookingKind: 'case-management', start: START } });
      const mins = (Date.parse(r.payload.end) - Date.parse(r.payload.start)) / 60000;
      expect(mins).toBeGreaterThanOrEqual(20);                 // 40 timed minutes split equally
      expect(mins).toBeLessThan(22);
    }

    // Stopping again with the same time changes nothing: still one row per client.
    await agent.post(`/api/events/${id}/nf2f/stop`);
    expect(await queueFor(id)).toHaveLength(2);
  });
});

const COPY = { id: '7001', start: START, end: END, as: 'appointment' };
const metaOf = async (id) => (await db.pool.query(`SELECT custom_metadata FROM events WHERE id = $1`, [id])).rows[0].custom_metadata;
async function publish(agent) {
  expect((await agent.post('/api/splose-sync/publish').send({})).status).toBeLessThan(300);
  await waitForIdle(agent);
}
/** A report whose Splose record is a support activity made before 23 Dec 2026. */
async function oldActivity(agent) {
  const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
  await db.pool.query(`UPDATE splose_sync_queue SET status = 'done' WHERE event_id = $1`, [id]);
  await db.pool.query(`UPDATE events SET custom_metadata = custom_metadata || jsonb_build_object('sploseActivities', $2::jsonb) WHERE id = $1`,
    [id, JSON.stringify({ 41: { id: '8801', start: START, end: END } })]);
  return id;
}
const NEW_START = '2026-09-14T04:00:00.000Z', NEW_END = '2026-09-14T06:00:00.000Z';

describe('publishing a copy', () => {
  test('books an appointment on the report\'s service; its id is on the metadata, never splose_id', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await publish(agent);
    expect(mockSplose.createSupportActivity).not.toHaveBeenCalled();
    expect(mockSplose.createAppointment).toHaveBeenCalledTimes(1);
    expect(mockSplose.createAppointment).toHaveBeenCalledWith(expect.objectContaining({
      start: START, end: END, serviceId: 5001, patientId: 41, practitionerId: '88167', locationId: 9456, caseId: 300 }), expect.objectContaining({ beforeSend: expect.any(Function) }));
    const ev = (await db.pool.query(`SELECT splose_id, client_id FROM events WHERE id = $1`, [id])).rows[0];
    expect(ev).toEqual({ splose_id: null, client_id: null });
    expect((await metaOf(id)).sploseActivities).toEqual({ 41: COPY });
    expect((await queueFor(id))[0].status).toBe('done');
  });

  test('early intervention by age picks the early intervention service; no date of birth asks', async () => {
    const { agent, org } = await agentFor(buildApp());
    await db.pool.query(`UPDATE billing_profiles SET date_of_birth = '2020-01-01' WHERE organisation_id = $1 AND client_id = '41'`, [org.id]);
    await db.pool.query(`UPDATE billing_profiles SET date_of_birth = NULL WHERE organisation_id = $1 AND client_id = '42'`, [org.id]);
    await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    const b = await book(agent, 'FCA — Jo M', { kind: 'fca', clientId: '42', clientName: 'Jo M' });
    const pend = (await agent.get('/api/splose-sync/pending')).body.changes;
    expect(pend.map(c => [c.payload.patientId, c.payload.earlyIntervention]).sort()).toEqual([[41, true], [42, null]]);
    await publish(agent);
    expect(mockSplose.createAppointment.mock.calls.map(c => [c[0].patientId, c[0].serviceId])).toEqual([[41, 5011]]);
    expect((await queueFor(b))[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/no date of birth/) });
  });

  test('a retired support-activity service chosen earlier is not sent', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await db.pool.query(`UPDATE splose_sync_queue SET status = 'failed', payload = payload || '{"serviceId":4001}' WHERE event_id = $1`, [id]);
    await publish(agent);
    expect(mockSplose.createAppointment.mock.calls[0][0].serviceId).toBe(5001);
  });

  test('a non-face-to-face block for two clients books one appointment each', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'Case Management', { kind: 'case-management',
      clients: [{ clientId: '41', clientName: 'Casey L' }, { clientId: '42', clientName: 'Jo M' }] });
    await agent.post(`/api/events/${id}/nf2f/start`);
    await db.pool.query(`UPDATE event_billing_timers SET run_started_at = NOW() - interval '40 minutes' WHERE event_id = $1`, [id]);
    await agent.post(`/api/events/${id}/nf2f/stop`);
    mockSplose.createAppointment.mockResolvedValueOnce({ id: 7001 }).mockResolvedValueOnce({ id: 7002 });
    await publish(agent);
    const held = (await metaOf(id)).sploseActivities;
    expect(Object.values(held).map(h => [h.id, h.as]).sort()).toEqual([['7001', 'appointment'], ['7002', 'appointment']]);
    expect(mockSplose.createAppointment.mock.calls.every(c => c[0].serviceId === 5002)).toBe(true);
  });

  test('moving a published report moves its appointment; moving it back first clears the change', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await publish(agent);
    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: NEW_START, endTime: NEW_END });
    expect((await queueFor(id)).filter(r => r.status !== 'done')).toEqual([expect.objectContaining({ action: 'update', status: 'pending',
      payload: expect.objectContaining({ sploseAppointmentId: '7001', start: NEW_START, end: NEW_END }) })]);
    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: START, endTime: END });
    expect((await queueFor(id)).filter(r => r.status === 'pending')).toEqual([]);

    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: NEW_START, endTime: NEW_END });
    await publish(agent);
    expect(mockSplose.updateAppointment).toHaveBeenCalledWith('7001', { start: NEW_START, end: NEW_END }, expect.objectContaining({ beforeSend: expect.any(Function) }));
    expect((await metaOf(id)).sploseActivities).toEqual({ 41: { ...COPY, start: NEW_START, end: NEW_END } });
  });

  test('a copy cancelled in Splose is booked again when the block moves; the block itself is never deleted', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await publish(agent);
    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: NEW_START, endTime: NEW_END });
    mockSplose.getAppointment.mockResolvedValueOnce({ id: 7001, patients: [{ patientId: 41, status: 'Cancelled' }] });
    mockSplose.createAppointment.mockResolvedValueOnce({ id: 7055 });
    await publish(agent);
    expect(mockSplose.updateAppointment).not.toHaveBeenCalled();
    expect((await metaOf(id)).sploseActivities['41'].id).toBe('7055');
    expect((await db.pool.query(`SELECT is_deleted FROM events WHERE id = $1`, [id])).rows[0].is_deleted).not.toBe(true);
  });

  test('deleting an unpublished report drops it; a published one cancels its appointment', async () => {
    const { agent } = await agentFor(buildApp());
    const a = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    expect((await agent.delete(`/api/outlook/events/${a}`)).status).toBeLessThan(300);
    expect((await queueFor(a)).map(r => r.status)).toEqual(['discarded']);

    const b = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await publish(agent);
    expect((await agent.delete(`/api/outlook/events/${b}`)).status).toBeLessThan(300);
    const row = (await agent.get('/api/splose-sync/pending')).body.changes.find(c => c.action === 'cancel');
    expect(row).toMatchObject({ byHand: false, status: 'pending', clientName: 'Casey L', inSplose: { start: START, end: END } });
    await publish(agent);
    expect(mockSplose.cancelAppointment).toHaveBeenCalledWith('7001', 57066, expect.any(String), expect.objectContaining({ beforeSend: expect.any(Function) }));
    expect((await metaOf(b)).sploseActivities).toEqual({});
  });
});

describe('the portal knows its own copies', () => {
  test('the watcher and the import never bring a copy back as a booking; a real new one still shows', async () => {
    const { agent, user } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await publish(agent);
    const now = new Date('2026-09-14T00:00:00Z');
    const appt = (n) => ({ id: n, start: START, end: END, practitionerId: 88167, createdAt: now.toISOString(), patients: [{ patientId: 41, status: null }] });
    const list = [appt(7001), appt(7999)];
    mockSplose.getAppointments.mockResolvedValue(list);
    try {
      const draftSync = require('../../splose-draft-sync');
      await draftSync.createWatcher({ db, sploseApi: mockSplose, now: () => now }).run();
      const { rows } = await db.pool.query(`SELECT splose_appointment_id FROM splose_change_alerts WHERE kind = 'created'`);
      expect(rows.map(r => r.splose_appointment_id)).toEqual(['7999']);
      // Applying an alert about a copy, and matching a session to it, are refused too.
      const applied = await require('../../splose-sync-routes')._applyExternalChange(
        { kind: 'created', splose_appointment_id: '7001', details: { start: START, end: END, patientId: 41 } }, user.id);
      expect(applied.changed).toBe(false);
      const m = await require('../../splose-match').computeMatches({ db, sploseApi: mockSplose, userId: user.id, withNames: false,
        rows: [{ id: 'q1', action: 'create', status: 'pending', payload: { patientId: 41, start: START, end: END } }] });
      expect([...m.linkedIds]).toEqual(['7001']);
      expect(id).toBeTruthy();
    } finally { mockSplose.getAppointments.mockResolvedValue([]); }
  });

  test('an old support-activity id is not mistaken for an appointment with the same number', async () => {
    const { agent } = await agentFor(buildApp());
    await oldActivity(agent);
    expect((await require('../../splose-activity-sync').copyAppointmentIds(db.pool, ['8801'])).size).toBe(0);
  });

  test('a report that is itself a Splose appointment is not copied a second time', async () => {
    const { agent, user } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await db.pool.query(`DELETE FROM splose_sync_queue WHERE event_id = $1`, [id]);
    await db.pool.query(`UPDATE events SET splose_id = '6001' WHERE id = $1`, [id]);
    expect(await require('../../splose-activity-sync').queueReport(db, id, user.id)).toBe(0);
  });
});

describe('a support activity made before 23 Dec 2026 is still fixed by hand', () => {
  test('moving it asks for a hand fix, says where it is, and is never sent; moving back clears it', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await oldActivity(agent);
    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: NEW_START, endTime: NEW_END });
    const row = (await agent.get('/api/splose-sync/pending')).body.changes.find(c => c.eventId === id);
    expect(row).toMatchObject({ byHand: true, action: 'update', status: 'failed', clientName: 'Casey L', inSplose: { start: START, end: END },
      error: expect.stringMatching(/change its time in Splose by hand/) });
    await publish(agent);
    expect(mockSplose.updateAppointment).not.toHaveBeenCalled();
    expect(mockSplose.createAppointment).not.toHaveBeenCalled();
    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: START, endTime: END });
    expect((await queueFor(id)).filter(r => !['done', 'discarded'].includes(r.status))).toEqual([]);
  });

  test('deleting it asks for a hand fix; Done in Splose closes it, guarded', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await oldActivity(agent);
    await agent.delete(`/api/outlook/events/${id}`);
    const row = (await agent.get('/api/splose-sync/pending')).body.changes.find(c => c.eventId === id);
    expect(row).toMatchObject({ byHand: true, action: 'cancel', error: expect.stringMatching(/delete it in Splose by hand/) });
    await publish(agent);
    expect(mockSplose.cancelAppointment).not.toHaveBeenCalled();
    const ro = await agentFor(buildApp(), { role: 'read_only' });
    expect((await ro.agent.post(`/api/splose-sync/pending/${row.id}/done-by-hand`)).status).toBe(403);
    const other = await agentFor(buildApp());
    expect((await other.agent.post(`/api/splose-sync/pending/${row.id}/done-by-hand`)).status).toBe(404);
    expect((await agent.post(`/api/splose-sync/pending/${row.id}/done-by-hand`)).status).toBe(200);
    expect((await metaOf(id)).sploseActivities).toEqual({});
  });
});

describe('gates, idempotency, failure and retry', () => {
  test('flag off (the default): nothing is queued for a report or a timed non-face-to-face block', async () => {
    delete process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES;
    const { agent } = await agentFor(buildApp());
    const r = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    const n = await book(agent, 'Case Management', { kind: 'case-management', clients: [{ clientId: '41', clientName: 'Casey L' }] });
    await agent.post(`/api/events/${n}/nf2f/start`);
    await db.pool.query(`UPDATE event_billing_timers SET run_started_at = NOW() - interval '30 minutes' WHERE event_id = $1`, [n]);
    await agent.post(`/api/events/${n}/nf2f/stop`);
    expect(await queueFor(r)).toEqual([]);
    expect(await queueFor(n)).toEqual([]);
  });

  test('Splose writes off: the publish is refused and the client is never called', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    process.env.ENABLE_SPLOSE_WRITE = 'false';
    const res = await agent.post('/api/splose-sync/publish').send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('splose_write_disabled');
    // Even a direct publisher run (auto-sync's path) sends nothing.
    const draftSync = require('../../splose-draft-sync');
    const user = (await db.pool.query(`SELECT user_id FROM events WHERE id = $1`, [id])).rows[0].user_id;
    await draftSync.createPublisher({ db, sploseApi: mockSplose, gapMs: 0 }).publish(user);
    expect(mockSplose.createAppointment).not.toHaveBeenCalled();
    const row = (await queueFor(id))[0];
    expect(row.status).toBe('failed');
    expect(row.error).toMatch(/switched off/);
  });

  test('activities switched off after queueing: the copy is held, nothing is sent', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES = 'false';
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createAppointment).not.toHaveBeenCalled();
    expect((await queueFor(id))[0]).toMatchObject({ status: 'pending', error: null });
  });

  test('a failed create retries; the retry adopts the appointment Splose already made instead of a duplicate', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    // Splose made it but the answer was lost.
    mockSplose.createAppointment.mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect((await queueFor(id))[0].status).toBe('failed');
    mockSplose.getAppointments.mockResolvedValueOnce([
      { id: 8899, serviceId: 5001, patients: [{ patientId: 41 }], practitionerId: 88167, start: START, end: END }]);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createAppointment).toHaveBeenCalledTimes(1);   // only the lost attempt
    expect((await queueFor(id))[0].status).toBe('done');
    const meta = (await db.pool.query(`SELECT custom_metadata FROM events WHERE id = $1`, [id])).rows[0].custom_metadata;
    expect(meta.sploseActivities['41'].id).toBe('8899');
  });

  test('a failed create with nothing in Splose is created on retry, once', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    mockSplose.createAppointment.mockRejectedValueOnce(Object.assign(new Error('Bad gateway'), { response: { status: 502 } }));
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    // A 502 may still have booked it: pressing Send at once waits rather than books again.
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createAppointment).toHaveBeenCalledTimes(1);
    expect((await queueFor(id))[0].status).toBe('failed');
    // Four minutes on, and still not in Splose: it is created, once.
    await db.pool.query(`UPDATE splose_sync_queue SET payload = jsonb_set(payload, '{_sends}',
      (SELECT jsonb_agg(x || jsonb_build_object('at', to_char((x->>'at')::timestamptz AT TIME ZONE 'UTC' - interval '4 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) FROM jsonb_array_elements(payload->'_sends') x))
      WHERE event_id = $1`, [id]);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createAppointment).toHaveBeenCalledTimes(2);
    expect((await queueFor(id))[0].status).toBe('done');
  });

  test('an event already holding the client\'s copy is adopted, never created twice', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await db.pool.query(
      `UPDATE events SET custom_metadata = custom_metadata || '{"sploseActivities":{"41":{"id":"7777"}}}'::jsonb WHERE id = $1`, [id]);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createAppointment).not.toHaveBeenCalled();
    expect((await queueFor(id))[0].status).toBe('done');
  });
});

describe('invoicing', () => {
  test('knows Opal\'s own Splose copies — reports and non-face-to-face — so none is ever billed or flagged', async () => {
    const { user, org } = await agentFor(buildApp());
    const mk = (group, meta) => db.pool.query(
      `INSERT INTO events (user_id, title, start_time, end_time, custom_metadata) VALUES ($1, 't', $2, $3, $4::jsonb)`,
      [user.id, START, END, JSON.stringify({ booking: { group, kind: group === 'nf2f' ? 'emails' : 'fca' }, sploseActivities: meta })]);
    await mk('nf2f', { 41: { id: '9901' }, 42: { id: '9902' } });
    await mk('report', { 41: { id: '9903' } });
    const ids = await require('../../billing/invoice-generation').opalActivityIds(db.pool, org.id);
    expect([...ids].sort()).toEqual(['9901', '9902', '9903']);
  });
});

describe('sending copies switched off (the default): held, never lost', () => {
  const draftSync = require('../../splose-draft-sync');
  const FULL = `SELECT id, action, status, attempts, payload, error, updated_at FROM splose_sync_queue WHERE user_id = $1 ORDER BY id`;
  const rowsOf = async (userId) => (await db.pool.query(FULL, [userId])).rows;
  const nothingWritten = () => {
    for (const fn of ['createAppointment', 'updateAppointment', 'cancelAppointment', 'createSupportActivity']) expect(mockSplose[fn]).not.toHaveBeenCalled();
  };
  const autoRun = (userId) => draftSync.createAutoSync({ db, publisher: draftSync.createPublisher({ db, sploseApi: mockSplose, gapMs: 0 }),
    minGapMs: 0 })._fire(String(userId));

  // The state production could hold: a new copy, one that failed before with its
  // service chosen, and copies already in Splose that were since moved / deleted.
  async function backlog(agent, user) {
    const fresh = await book(agent, 'FCA — new', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    const failed = await book(agent, 'FCA — failed before', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await db.pool.query(`UPDATE splose_sync_queue SET status = 'failed', attempts = 1, error = 'old failure', payload = payload || '{"serviceId":4001}'::jsonb WHERE event_id = $1`, [failed]);
    const moved = await book(agent, 'FCA — moved', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    const gone = await book(agent, 'FCA — deleted', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    for (const [id, appt] of [[moved, '7101'], [gone, '7102']]) {
      await db.pool.query(`UPDATE events SET custom_metadata = custom_metadata || jsonb_build_object('sploseActivities',
        jsonb_build_object('41', jsonb_build_object('id', $2::text, 'start', $3::text, 'end', $4::text, 'as', 'appointment'))) WHERE id = $1`, [id, appt, START, END]);
      await db.pool.query(`UPDATE splose_sync_queue SET status = 'done' WHERE event_id = $1`, [id]);
    }
    const A = require('../../splose-activity-sync');
    await db.pool.query(`UPDATE events SET start_time = start_time + interval '1 day', end_time = end_time + interval '1 day' WHERE id = $1`, [moved]);
    await A.queueEventChanged(db, moved, user.id);
    await A.queueEventDeleted(db, gone, user.id);
    return { fresh, failed, moved, gone };
  }

  test('auto-sync, Send and send-everything all leave every copy exactly as it was; then switching on sends it', async () => {
    delete process.env.ENABLE_SPLOSE_APPOINTMENT_COPIES;
    process.env.ENABLE_SPLOSE_AUTO_SYNC = 'true';
    const { agent, user } = await agentFor(buildApp());
    const ev = await backlog(agent, user);
    const before = await rowsOf(user.id);
    const live = before.filter(r => ['pending', 'failed'].includes(r.status));
    expect(live.map(r => r.action).sort()).toEqual(['cancel', 'create', 'create', 'update']);

    await autoRun(user.id);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    await agent.post('/api/splose-sync/publish').send({ queueIds: live.map(r => r.id), overrides: { [live[0].id]: { serviceId: 5001, reasonId: 57066 } } });
    await waitForIdle(agent);
    nothingWritten();
    expect(await rowsOf(user.id)).toEqual(before);   // not claimed, not failed, no attempt used

    const list = (await agent.get('/api/splose-sync/pending')).body.changes;
    expect(list).toHaveLength(4);
    expect(list.every(c => c.held === true)).toBe(true);

    process.env.ENABLE_SPLOSE_APPOINTMENT_COPIES = 'true';
    expect((await agent.get('/api/splose-sync/pending')).body.changes.every(c => c.held === false)).toBe(true);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createAppointment).toHaveBeenCalledTimes(2);
    expect(mockSplose.updateAppointment).toHaveBeenCalledWith('7101', expect.anything(), expect.objectContaining({ beforeSend: expect.any(Function) }));
    expect(mockSplose.cancelAppointment).toHaveBeenCalledWith('7102', 57066, expect.anything(), expect.objectContaining({ beforeSend: expect.any(Function) }));
    expect((await queueFor(ev.fresh))[0].status).toBe('done');
  });

  test('switched on, auto-sync still never creates the waiting backlog by itself', async () => {
    const { agent, user } = await agentFor(buildApp());
    await book(agent, 'FCA — new', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await autoRun(user.id);
    nothingWritten();
  });

  test('ordinary client sessions in the same queue still go, by hand and by auto-sync', async () => {
    delete process.env.ENABLE_SPLOSE_APPOINTMENT_COPIES;
    const { agent, user } = await agentFor(buildApp());
    const copy = await book(agent, 'FCA — new', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    const { rows: [s] } = await db.pool.query(
      `INSERT INTO events (user_id, title, start_time, end_time, client_id) VALUES ($1, 'Therapy session', $2, $3, '41') RETURNING id`, [user.id, START, END]);
    await draftSync.enqueueChange(db, { userId: user.id, createdBy: user.id, eventId: s.id, action: 'create', payload: { patientId: 41, serviceId: 125320, start: START, end: END } });
    await autoRun(user.id);
    expect(mockSplose.createAppointment).toHaveBeenCalledTimes(1);
    expect(mockSplose.createAppointment.mock.calls[0][0]).toMatchObject({ serviceId: 125320 });
    expect((await queueFor(s.id))[0].status).toBe('done');
    expect((await queueFor(copy))[0]).toMatchObject({ status: 'pending', error: null });
  });

  test('a held copy whose block is deleted is dropped: Splose never had it', async () => {
    delete process.env.ENABLE_SPLOSE_APPOINTMENT_COPIES;
    const { agent, user } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — new', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await require('../../splose-activity-sync').queueEventDeleted(db, id, user.id);
    expect((await queueFor(id)).filter(r => ['pending', 'failed'].includes(r.status))).toEqual([]);
    nothingWritten();
  });
});

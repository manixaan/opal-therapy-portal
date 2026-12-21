'use strict';

/**
 * Billable work → Splose support activities (splose-activity-sync.js).
 * Real *_test database; Splose and Microsoft mocked, no network.
 *
 * Records only (7 Dec 2026): the portal stays the sole invoicer; the copies
 * are behind ENABLE_SPLOSE_SUPPORT_ACTIVITIES (off by default).
 *
 * Pins:
 *   - with the activities flag off nothing is queued; with Splose writes off
 *     nothing is sent (the mocked client is never called)
 *   - a requested report booking queues a support-activity create (not an
 *     appointment), and the event gets no client_id (billing/travel rely on that)
 *   - case noting and travel blocks never queue anything
 *   - a non-face-to-face block queues one activity per client for that
 *     client's TIMED minutes when the timer stops — nothing before
 *   - publishing creates the activity in Splose, keeps its id on the event's
 *     metadata, never in events.splose_id, and never books an appointment
 *   - deleting an unpublished report drops its row; deleting a published one
 *     queues a cancel that fails with "change it in Splose by hand"
 *   - invoicing knows Opal's own non-face-to-face Splose copies by id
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
    { id: 5001, title: 'FCA (Report Writing)', for: 'support activity' },
    { id: 5002, title: 'Case Management', for: 'support activity' },
  ]),
  getAppointments: jest.fn(async () => []),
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
});
afterEach(() => { delete process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES; });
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
  test('a requested report queues a support activity for the block, with no client_id on the event', async () => {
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

describe('publishing a support activity', () => {
  test('creates the activity, keeps its id on the event metadata, never books an appointment', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    expect((await agent.post('/api/splose-sync/publish').send({})).status).toBeLessThan(300);
    await waitForIdle(agent);

    expect(mockSplose.createAppointment).not.toHaveBeenCalled();
    expect(mockSplose.createSupportActivity).toHaveBeenCalledWith(expect.objectContaining({
      start: START, end: END, serviceId: 5001, patientId: 41, practitionerId: '88167', locationId: 9456, caseId: 300 }));
    const ev = (await db.pool.query(`SELECT splose_id, custom_metadata FROM events WHERE id = $1`, [id])).rows[0];
    expect(ev.splose_id).toBeNull();
    expect(ev.custom_metadata.sploseActivities).toEqual({ 41: { id: '8801', start: START, end: END } });
    expect((await queueFor(id))[0].status).toBe('done');
  });

  test('deleting an unpublished report drops it; a published one asks for a hand fix in Splose', async () => {
    const { agent } = await agentFor(buildApp());
    const a = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    expect((await agent.delete(`/api/outlook/events/${a}`)).status).toBeLessThan(300);
    expect((await queueFor(a)).map(r => r.status)).toEqual(['discarded']);

    const b = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect((await agent.delete(`/api/outlook/events/${b}`)).status).toBeLessThan(300);
    // Raised at once as a by-hand item — not left for a publish that may never run.
    const live = (await queueFor(b)).filter(r => r.status !== 'done');
    expect(live).toEqual([expect.objectContaining({ action: 'cancel', status: 'failed',
      error: expect.stringMatching(/delete it in Splose by hand/),
      payload: expect.objectContaining({ target: 'activity', sploseActivityId: '8801' }) })]);
    const pend = await agent.get('/api/splose-sync/pending');
    expect(pend.body.changes.find(c => c.action === 'cancel')).toMatchObject({ byHand: true, payload: { target: 'activity' } });

    // Publishing again never sends it.
    mockSplose.createSupportActivity.mockClear();
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    const after = (await queueFor(b)).find(r => r.action === 'cancel');
    expect(after.status).toBe('failed');
    expect(after.error).toMatch(/delete it in Splose by hand/);
    expect(mockSplose.cancelAppointment).not.toHaveBeenCalled();
    expect(mockSplose.createSupportActivity).not.toHaveBeenCalled();

    // Done in Splose: the row closes as by_hand and the event forgets the activity.
    const done = await agent.post(`/api/splose-sync/pending/${after.id || (await db.pool.query(`SELECT id FROM splose_sync_queue WHERE event_id = $1 AND action = 'cancel'`, [b])).rows[0].id}/done-by-hand`);
    expect(done.status).toBe(200);
    const closed = (await db.pool.query(`SELECT status, resolution FROM splose_sync_queue WHERE event_id = $1 AND action = 'cancel'`, [b])).rows[0];
    expect(closed).toEqual({ status: 'done', resolution: 'by_hand' });
    const meta = (await db.pool.query(`SELECT custom_metadata FROM events WHERE id = $1`, [b])).rows[0].custom_metadata;
    expect(meta.sploseActivities).toEqual({});
  });

  test('moving a published report raises "change its time in Splose by hand"; moving it back clears it', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    const NEW_START = '2026-09-14T04:00:00.000Z', NEW_END = '2026-09-14T06:00:00.000Z';
    const mv = await agent.patch(`/api/outlook/events/${id}`).send({ startTime: NEW_START, endTime: NEW_END });
    expect(mv.status).toBeLessThan(300);
    let live = (await queueFor(id)).filter(r => r.status !== 'done');
    expect(live).toEqual([expect.objectContaining({ action: 'update', status: 'failed',
      error: expect.stringMatching(/change its time in Splose by hand/), payload: expect.objectContaining({ start: NEW_START, end: NEW_END }) })]);
    // Back where Splose has it: the item is no longer needed.
    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: START, endTime: END });
    live = (await queueFor(id)).filter(r => !['done', 'discarded'].includes(r.status));
    expect(live).toEqual([]);
  });

  test('Done in Splose for a move records the new times; read-only accounts are refused (403)', async () => {
    const { agent, user } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    const NEW_START = '2026-09-14T04:00:00.000Z', NEW_END = '2026-09-14T06:00:00.000Z';
    await agent.patch(`/api/outlook/events/${id}`).send({ startTime: NEW_START, endTime: NEW_END });
    const row = (await db.pool.query(`SELECT id FROM splose_sync_queue WHERE event_id = $1 AND status = 'failed'`, [id])).rows[0];

    // A read-only account is refused before anything is touched.
    const ro = await agentFor(buildApp(), { role: 'read_only' });
    expect((await ro.agent.post(`/api/splose-sync/pending/${row.id}/done-by-hand`)).status).toBe(403);
    // Another user's row is not theirs to close.
    const other = await agentFor(buildApp());
    expect((await other.agent.post(`/api/splose-sync/pending/${row.id}/done-by-hand`)).status).toBe(404);

    expect((await agent.post(`/api/splose-sync/pending/${row.id}/done-by-hand`)).status).toBe(200);
    const meta = (await db.pool.query(`SELECT custom_metadata FROM events WHERE id = $1`, [id])).rows[0].custom_metadata;
    expect(meta.sploseActivities['41']).toEqual({ id: '8801', start: NEW_START, end: NEW_END });
    expect(user.id).toBeTruthy();
    // A create row is not a by-hand item.
    const id2 = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    const create = (await db.pool.query(`SELECT id FROM splose_sync_queue WHERE event_id = $1`, [id2])).rows[0];
    expect((await agent.post(`/api/splose-sync/pending/${create.id}/done-by-hand`)).status).toBe(404);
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
    expect(mockSplose.createSupportActivity).not.toHaveBeenCalled();
    const row = (await queueFor(id))[0];
    expect(row.status).toBe('failed');
    expect(row.error).toMatch(/switched off/);
  });

  test('activities switched off after queueing: the publisher refuses, nothing is sent', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    process.env.ENABLE_SPLOSE_SUPPORT_ACTIVITIES = 'false';
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createSupportActivity).not.toHaveBeenCalled();
    expect((await queueFor(id))[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/support activities are switched off/) });
  });

  test('a failed create retries; the retry adopts the activity Splose already made instead of a duplicate', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    // Splose made it but the answer was lost.
    mockSplose.createSupportActivity.mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect((await queueFor(id))[0].status).toBe('failed');
    mockSplose.getSupportActivities.mockResolvedValueOnce([
      { id: 8899, patientId: 41, practitionerId: 88167, start: START, end: END }]);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createSupportActivity).toHaveBeenCalledTimes(1);   // only the lost attempt
    expect((await queueFor(id))[0].status).toBe('done');
    const meta = (await db.pool.query(`SELECT custom_metadata FROM events WHERE id = $1`, [id])).rows[0].custom_metadata;
    expect(meta.sploseActivities['41'].id).toBe('8899');
  });

  test('a failed create with nothing in Splose is created on retry, once', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    mockSplose.createSupportActivity.mockRejectedValueOnce(Object.assign(new Error('Bad gateway'), { response: { status: 502 } }));
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createSupportActivity).toHaveBeenCalledTimes(2);
    expect((await queueFor(id))[0].status).toBe('done');
  });

  test('an event already holding the client\'s activity is adopted, never created twice', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await db.pool.query(
      `UPDATE events SET custom_metadata = custom_metadata || '{"sploseActivities":{"41":{"id":"7777"}}}'::jsonb WHERE id = $1`, [id]);
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    expect(mockSplose.createSupportActivity).not.toHaveBeenCalled();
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

describe('master G4-4 — a by-hand item says where the activity is in Splose and whose it is', () => {
  test('a moved and a deleted published activity list Splose\'s own times and the client by name', async () => {
    const { agent } = await agentFor(buildApp());
    const id = await book(agent, 'FCA — Casey L', { kind: 'fca', clientId: '41', clientName: 'Casey L' });
    await agent.post('/api/splose-sync/publish').send({});
    await waitForIdle(agent);
    const NEW_START = '2026-09-14T04:00:00.000Z', NEW_END = '2026-09-14T06:00:00.000Z';
    expect((await agent.patch(`/api/outlook/events/${id}`).send({ startTime: NEW_START, endTime: NEW_END })).status).toBeLessThan(300);
    let row = (await agent.get('/api/splose-sync/pending')).body.changes.find(c => c.eventId === id && c.byHand);
    expect(row).toMatchObject({ action: 'update', clientName: 'Casey L', inSplose: { start: START, end: END },
      payload: { start: NEW_START, end: NEW_END } });
    expect((await agent.delete(`/api/outlook/events/${id}`)).status).toBeLessThan(300);
    row = (await agent.get('/api/splose-sync/pending')).body.changes.find(c => c.eventId === id && c.byHand);
    expect(row).toMatchObject({ action: 'cancel', clientName: 'Casey L', inSplose: { start: START, end: END } });
  });
});

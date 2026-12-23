'use strict';

/**
 * Outlook push sweep (migration 100). Real *_test database; Microsoft Graph is
 * mocked — nothing reaches Outlook.
 *
 * Pins: migration columns; a failed create is created exactly once (run twice
 * and concurrently); Graph-created-but-unlinked is recovered by linking; 429
 * backs off; Off / Sync manually untouched; Splose-origin, travel and
 * cancelled never pushed; pending update re-sent; notification after N
 * failures, once; Retry now / pending routes guarded (401/403).
 */

jest.mock('../../outlook-oauth', () => ({
  MICROSOFT_OAUTH_CONFIG: { scopes: ['Calendars.ReadWrite'] },
  getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(),
  refreshAccessToken: jest.fn(),
  getOutlookCalendarEvents: jest.fn(async () => []),
  getOutlookCalendarDelta: jest.fn(async () => ({ changed: [], deleted: [], deltaToken: 't' })),
  createOutlookEvent: jest.fn(),
  updateOutlookEvent: jest.fn(async () => ({})),
  deleteOutlookEvent: jest.fn(async () => ({})),
  subscribeToCalendarChanges: jest.fn(), findOutlookEventsByAppId: jest.fn(async () => []), getOutlookEventById: jest.fn(async () => null),
}));

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const outlook = require('../../outlook-oauth');
const sweep = require('../../outlook-push-sweep');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const PASSWORD = 'Sweep-test-pass-1!';
const START = new Date(Date.now() + 3 * 86400000);
START.setUTCMinutes(0, 0, 0);
const END = new Date(START.getTime() + 3600000);

function deps(over = {}) {
  return { ...sweep.defaultDeps(), getValidAccessToken: async () => 'tok', storeNotification: jest.fn(async () => {}), ...over };
}

async function user(mode) {
  const u = await seedUser();
  await db.pool.query(`UPDATE users SET access_token = 'tok', refresh_token = 'ref', token_expires_at = NOW() + interval '1 hour' WHERE id = $1`, [u.id]);
  if (mode === 'off') await db.pool.query(`INSERT INTO sync_settings (scope, user_id, direction, enabled) VALUES ('user', $1, 'portal_to_outlook', false)`, [u.id]);
  if (mode === 'manual') await db.pool.query(`INSERT INTO sync_settings (scope, user_id, direction, enabled, auto) VALUES ('user', $1, 'portal_to_outlook', true, false)`, [u.id]);
  return u;
}

async function event(userId, extra = {}) {
  const e = { title: 'Client Appointment — J D', source: 'app', event_type: 'therapy', sync_status: 'error', outlook_id: null,
    status: null, last_modified_by: 'app', ...extra };
  const r = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, source, created_by_source, event_type, sync_status, outlook_id, status, last_modified_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9,$10, NOW() - interval '10 minutes') RETURNING id`,
    [userId, e.title, e.start || START.toISOString(), e.end || END.toISOString(), e.source, e.event_type, e.sync_status, e.outlook_id, e.status, e.last_modified_by]);
  return r.rows[0].id;
}
const row = async (id) => (await db.pool.query(`SELECT * FROM events WHERE id = $1`, [id])).rows[0];

beforeEach(async () => {
  await truncateAll();
  sweep._resetForTests();
  jest.clearAllMocks();
  let n = 0;
  outlook.createOutlookEvent.mockImplementation(async () => ({ outlookId: 'OL-' + (++n) }));
  outlook.getOutlookCalendarEvents.mockImplementation(async () => []);
});
afterAll(closePool);

test('migration 100 adds the retry columns', async () => {
  const r = await db.pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'events' AND column_name LIKE 'outlook_push_%'`);
  expect(r.rows.map(x => x.column_name).sort()).toEqual(['outlook_push_attempts', 'outlook_push_next_at', 'outlook_push_notified']);
});

test('a failed create is created once — run twice, and concurrently', async () => {
  const u = await user();
  const id = await event(u.id);
  const d = deps();
  await Promise.all([sweep.runSweep({}, d), sweep.runSweep({}, d)]);
  await sweep.runSweep({}, d);
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
  expect(outlook.createOutlookEvent.mock.calls[0][1]).toMatchObject({ transactionId: `opal-${id}` });
  const r = await row(id);
  expect(r.outlook_id).toBe('OL-1');
  expect(r.sync_status).toBe('synced');
  const log = await db.pool.query(`SELECT action, status FROM sync_log WHERE event_id = $1 ORDER BY action`, [id]);
  expect(log.rows).toEqual([{ action: 'copy_owed', status: 'success' }, { action: 'created', status: 'success' }]);
});

test('the advisory lock holds off a second instance', async () => {
  const u = await user();
  await event(u.id);
  const other = await db.pool.connect();
  try {
    await other.query('SELECT pg_advisory_lock($1)', [sweep.LOCK_KEY]);
    const res = await sweep.runSweep({}, deps());
    expect(res.skipped).toBe('locked');
    expect(outlook.createOutlookEvent).not.toHaveBeenCalled();
  } finally {
    await other.query('SELECT pg_advisory_unlock($1)', [sweep.LOCK_KEY]);
    other.release();
  }
});

test('Graph created it but saving failed → next run links it, no duplicate', async () => {
  const u = await user();
  const id = await event(u.id);
  const d = deps();
  const realLink = d.db.updateEventOutlookId;
  d.db = { ...d.db, updateEventOutlookId: jest.fn(async () => { throw new Error('db blip'); }) };
  await sweep.runSweep({}, d);
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
  expect((await row(id)).outlook_id).toBeNull();
  // Meanwhile the delta sync imported Outlook's copy as a twin.
  await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, source, created_by_source, outlook_id, sync_status)
     VALUES ($1, 'Client Appointment — J D', $2, $3, 'outlook', 'outlook', 'OL-1', 'synced')`, [u.id, START.toISOString(), END.toISOString()]);
  outlook.getOutlookCalendarEvents.mockImplementation(async () => [
    { outlookId: 'OL-1', title: 'Client Appointment — J D', startTime: START.toISOString(), endTime: END.toISOString() }]);
  await db.pool.query(`UPDATE events SET outlook_push_next_at = NULL WHERE id = $1`, [id]);
  await sweep.runSweep({}, { ...d, db: { ...d.db, updateEventOutlookId: realLink } });
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
  expect((await row(id)).outlook_id).toBe('OL-1');
  const live = await db.pool.query(`SELECT id FROM events WHERE user_id = $1 AND COALESCE(is_deleted,false) = false`, [u.id]);
  expect(live.rows).toHaveLength(1);
});

test('429 backs the event and the person off', async () => {
  const u = await user();
  const a = await event(u.id);
  await event(u.id, { start: new Date(START.getTime() + 7200000).toISOString(), end: new Date(END.getTime() + 7200000).toISOString() });
  outlook.createOutlookEvent.mockImplementation(async () => { throw Object.assign(new Error('Too many'), { status: 429, retryAfterSec: 120 }); });
  const res = await sweep.runSweep({}, deps());
  expect(res.users[0].skipped).toBe('throttled');
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);   // stopped after the first
  const r = await row(a);
  expect(r.outlook_push_attempts).toBe(1);
  expect(new Date(r.outlook_push_next_at).getTime()).toBeGreaterThan(Date.now() + 60000);
  await sweep.runSweep({}, deps());
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);   // still backing off
});

test('notifies once after repeated failures', async () => {
  const u = await user();
  const id = await event(u.id);
  outlook.createOutlookEvent.mockImplementation(async () => { throw new Error('boom'); });
  const d = deps();
  for (let i = 0; i < sweep.NOTIFY_AFTER + 2; i++) {
    await db.pool.query(`UPDATE events SET outlook_push_next_at = NULL WHERE id = $1`, [id]);
    await sweep.runSweep({}, d);
  }
  expect(d.storeNotification).toHaveBeenCalledTimes(1);
  expect((await row(id)).outlook_push_notified).toBe(true);
});

test('Off and Sync-manually people are untouched; Splose, travel and cancelled never pushed', async () => {
  const off = await user('off');
  const manual = await user('manual');
  const auto = await user();
  await event(off.id);
  await event(manual.id);
  await event(auto.id, { source: 'splose' });
  await event(auto.id, { event_type: 'travel' });
  await event(auto.id, { status: 'cancelled' });
  await sweep.runSweep({}, deps());
  expect(outlook.createOutlookEvent).not.toHaveBeenCalled();
});

test('a pending portal edit of a linked event is re-sent', async () => {
  const u = await user();
  const id = await event(u.id, { outlook_id: 'OL-9', sync_status: 'pending' });
  await sweep.runSweep({}, deps());
  expect(outlook.updateOutlookEvent).toHaveBeenCalledWith('tok', 'OL-9', expect.objectContaining({ title: 'Client Appointment — J D' }));
  expect((await row(id)).sync_status).toBe('synced');
  expect(outlook.createOutlookEvent).not.toHaveBeenCalled();
});

test('write-back off → nothing runs', async () => {
  const u = await user();
  await event(u.id);
  const res = await sweep.runSweep({}, deps({ flags: { isOutlookWriteEnabled: () => false } }));
  expect(res.skipped).toBe('write_disabled');
  expect(outlook.createOutlookEvent).not.toHaveBeenCalled();
});

describe('routes', () => {
  function app() {
    const a = express();
    a.use(bodyParser.json());
    a.use(session({ secret: process.env.SESSION_SECRET || 'x', resave: false, saveUninitialized: false, cookie: { secure: false } }));
    a.use('/', require('../../auth'));
    a.use('/', require('../../sync-settings-routes'));
    return a;
  }
  async function agentFor(role) {
    const hash = await bcrypt.hash(PASSWORD, 4);
    const u = await seedUser({ password_hash: hash, role });
    await db.pool.query(`UPDATE users SET access_token = 'tok', refresh_token = 'ref', token_expires_at = NOW() + interval '1 hour' WHERE id = $1`, [u.id]);
    const agent = request.agent(app());
    expect((await agent.post('/api/auth/login').send({ email: u.email, password: PASSWORD })).status).toBe(200);
    return { agent, u };
  }

  test('401 signed out', async () => {
    expect((await request(app()).get('/api/sync-settings/outlook/pending')).status).toBe(401);
    expect((await request(app()).post('/api/sync-settings/outlook/retry')).status).toBe(401);
  });

  test('403 read-only', async () => {
    const { agent } = await agentFor('read_only');
    expect((await agent.get('/api/sync-settings/outlook/pending')).status).toBe(403);
    expect((await agent.post('/api/sync-settings/outlook/retry')).status).toBe(403);
  });

  test('pending lists my unpushed events; Retry now pushes them', async () => {
    const { agent, u } = await agentFor('therapist');
    const id = await event(u.id);
    const p = await agent.get('/api/sync-settings/outlook/pending');
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ enabled: true, count: 1 });
    expect(p.body.items[0]).toMatchObject({ id, kind: 'create' });
    const r = await agent.post('/api/sync-settings/outlook/retry');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ count: 0, result: { created: 1 } });
    expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
  });
});

'use strict';

/**
 * The background Outlook copy of a fresh booking is never silently lost
 * (23 Dec 2026). Real *_test database, synthetic data, Microsoft Graph mocked.
 *
 * Pins: answered before Outlook, owed on record first; server killed mid-copy
 * (a real process, SIGKILL) → settled by the sweep, travel and out-of-window
 * bookings included; a disconnected mailbox is never written to or brought
 * back; a late failure does not spoil a linked row; an undone booking's copy is
 * removed, with retries; off / held owe nothing; times go out as +08:00.
 */

jest.mock('../../splose-caseload', () => ({ ...jest.requireActual('../../splose-caseload'), refuseOutsideCaseload: async () => null }));
jest.mock('../../outlook-oauth', () => ({
  MICROSOFT_OAUTH_CONFIG: { scopes: ['Calendars.ReadWrite'] },
  getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(),
  refreshAccessToken: jest.fn(), getOutlookCalendarEvents: jest.fn(async () => []),
  getOutlookCalendarDelta: jest.fn(async () => ({ changed: [], deleted: [], deltaToken: 't' })),
  createOutlookEvent: jest.fn(), updateOutlookEvent: jest.fn(async () => ({})), deleteOutlookEvent: jest.fn(),
  subscribeToCalendarChanges: jest.fn(), findOutlookEventsByAppId: jest.fn(async () => []), getOutlookEventById: jest.fn(async () => null),
}));

const path = require('path');
const { spawn } = require('child_process');
const outlook = require('../../outlook-oauth');
const sweep = require('../../outlook-push-sweep');
const { createBookingCore, deleteEventCore, waitForOutlookMirrors } = require('../../routes');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const at = (days, hour = 9) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10) + `T${String(hour).padStart(2, '0')}:00:00+08:00`;
const fields = (days = 3, hour = 9, extra = {}) => ({ title: `Test block ${days}/${hour}`, startTime: at(days, hour), endTime: at(days, hour + 1), categories: ['Client Appointments'], ...extra });

async function person({ expired = false } = {}) {
  const u = await seedUser();
  await db.pool.query(
    `UPDATE users SET access_token = 'tok', refresh_token = 'ref', microsoft_id = $2,
            token_expires_at = NOW() + ($3 || ' minutes')::interval WHERE id = $1`, [u.id, 'ms-' + u.id, expired ? '-60' : '60']);
  return { session: { userId: u.id }, user: { ...u, role: 'therapist' }, ip: '127.0.0.1' };
}
async function book(req, ...a) {
  const r = await createBookingCore(req, fields(...a));
  expect(r.status).toBe(201);
  return r.body;
}
const row = async (id) => (await db.pool.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
const owed = async (id) => (await db.pool.query(`SELECT 1 FROM sync_log WHERE event_id = $1 AND action = 'copy_owed' AND status = 'pending'`, [id])).rows.length;
const letGraceExpire = async () => {
  await db.pool.query(`UPDATE events SET created_at = created_at - interval '10 minutes', outlook_push_next_at = NULL`);
  await db.pool.query(`UPDATE sync_log SET created_at = created_at - interval '10 minutes'`);
};
const runSweep = async () => { await letGraceExpire(); return sweep.runSweep({}, sweep.defaultDeps()); };
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('timed out'); };
function holdCreate() {
  let ok, fail;
  const gate = new Promise((a, b) => { ok = a; fail = b; });
  const before = outlook.createOutlookEvent.mock.calls.length;
  outlook.createOutlookEvent.mockImplementationOnce(() => gate);
  return { started: () => until(() => outlook.createOutlookEvent.mock.calls.length > before), ok: (id) => ok({ outlookId: id }), fail: (m) => fail(new Error(m)) };
}

beforeEach(async () => {
  await waitForOutlookMirrors();
  await truncateAll();
  sweep._resetForTests();
  jest.clearAllMocks();
  process.env.ENABLE_OUTLOOK_WRITE = 'true';
  let n = 0;
  outlook.createOutlookEvent.mockReset().mockImplementation(async () => ({ outlookId: 'OL-' + (++n) }));
  outlook.deleteOutlookEvent.mockReset().mockResolvedValue({});
  outlook.refreshAccessToken.mockReset().mockResolvedValue({ accessToken: 'new', refreshToken: 'newref', expiresIn: 3600 });
});
afterAll(closePool);

test('answered while Outlook is still writing; owed until it lands; Perth time sent', async () => {
  const req = await person();
  const g = holdCreate();
  const b = await book(req);
  expect(b).toMatchObject({ outlookStatus: 'queued', outlookId: null });
  expect(await owed(b.dbId)).toBe(1);
  await g.started();
  g.ok('OL-A');
  await waitForOutlookMirrors();
  expect((await row(b.dbId)).outlook_id).toBe('OL-A');
  expect(await owed(b.dbId)).toBe(0);
  expect(outlook.createOutlookEvent.mock.calls[0][1]).toMatchObject({ startTime: at(3, 9), endTime: at(3, 10), transactionId: `opal-${b.dbId}` });
  await runSweep();
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
  expect(outlook.updateOutlookEvent).not.toHaveBeenCalled();
});

test('server killed mid-copy: ordinary, travel, far-ahead and past bookings are all copied once afterwards', async () => {
  const req = await person();
  const bookings = [fields(3), fields(4, 9, { categories: ['Travel'], title: 'Travel: A to B' }), fields(200), fields(-20)];
  const child = spawn(process.execPath, ['-e', `
    const p = require.resolve('./outlook-oauth');
    const real = require(p);
    require.cache[p].exports = { ...real, createOutlookEvent: () => new Promise(() => {}), refreshAccessToken: () => new Promise(() => {}) };
    (async () => {
      const { createBookingCore } = require('./routes');
      const req = JSON.parse(process.env.PROBE_REQ);
      const ids = [];
      for (const b of JSON.parse(process.env.PROBE_BOOKINGS)) {
        const r = await createBookingCore(req, b);
        if (r.status !== 201 || r.body.outlookStatus !== 'queued') throw new Error(JSON.stringify(r));
        ids.push(r.body.dbId);
      }
      process.stdout.write('IDS' + JSON.stringify(ids) + 'END');
      setInterval(() => {}, 1000);
    })().catch((e) => { console.error(e); process.exit(1); });
  `], { cwd: path.join(__dirname, '../..'), env: { ...process.env, PROBE_REQ: JSON.stringify(req), PROBE_BOOKINGS: JSON.stringify(bookings) } });
  let text = '', errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const ids = await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { text += d; const m = /IDS(.*)END/.exec(text); if (m) resolve(JSON.parse(m[1])); });
    child.on('exit', () => reject(new Error('child stopped early: ' + errors.slice(-800))));
  });
  const dead = new Promise((r) => child.on('exit', (code, signal) => r(signal)));
  child.kill('SIGKILL');
  expect(await dead).toBe('SIGKILL');
  for (const id of ids) { expect((await row(id)).outlook_id).toBeNull(); expect(await owed(id)).toBe(1); }

  await runSweep();
  await runSweep();
  for (const id of ids) { expect((await row(id)).outlook_id).toMatch(/^OL-/); expect(await owed(id)).toBe(0); }
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(4);
}, 60000);

test('a failed travel-block copy is retried', async () => {
  const req = await person();
  outlook.createOutlookEvent.mockRejectedValueOnce(new Error('503'));
  const b = await book(req, 3, 9, { categories: ['Travel'] });
  await waitForOutlookMirrors();
  expect(await row(b.dbId)).toMatchObject({ outlook_id: null, sync_status: 'error', event_type: 'travel' });
  await runSweep();
  expect((await row(b.dbId)).outlook_id).toMatch(/^OL-/);
});

test('disconnected while queued: not written, not reconnected; still owed', async () => {
  const req = await person({ expired: true });
  const g = holdCreate();
  await book(req);
  await g.started();
  const b = await book(req, 3, 12);
  await db.pool.query('UPDATE users SET access_token = NULL, refresh_token = NULL, token_expires_at = NULL, microsoft_id = NULL WHERE id = $1', [req.user.id]);
  g.ok('OL-A');
  await waitForOutlookMirrors();
  expect((await db.getUser(req.user.id)).access_token).toBeFalsy();
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
  await runSweep();
  expect(await row(b.dbId)).toMatchObject({ outlook_id: null });
  expect(await owed(b.dbId)).toBe(1);
});

test.each([['disconnected', null, null], ['another mailbox connected', 'other', 'ms-other']])('%s while the sign-in was being refreshed: the refresh is discarded', async (_n, token, ms) => {
  const req = await person({ expired: true });
  let finish;
  outlook.refreshAccessToken.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
  await book(req);
  await until(() => !!finish);
  await db.pool.query('UPDATE users SET access_token = $2, refresh_token = $2, microsoft_id = $3 WHERE id = $1', [req.user.id, token, ms]);
  finish({ accessToken: 'new', refreshToken: 'newref', expiresIn: 3600 });
  await waitForOutlookMirrors();
  expect((await db.pool.query('SELECT access_token FROM users WHERE id = $1', [req.user.id])).rows[0].access_token).toBe(token);
  expect(outlook.createOutlookEvent).not.toHaveBeenCalled();
});

test('a late failure after the sweep linked it leaves the row synced, with no alert', async () => {
  const req = await person();
  const g = holdCreate();
  const b = await book(req);
  await g.started();
  await runSweep();
  g.fail('socket hang up');
  await waitForOutlookMirrors();
  expect(await row(b.dbId)).toMatchObject({ outlook_id: 'OL-1', sync_status: 'synced', write_error: null });
  expect(await owed(b.dbId)).toBe(0);
  expect((await db.pool.query(`SELECT 1 FROM user_notifications WHERE type = 'outlook_writeback_failed'`)).rows).toHaveLength(0);
});

test('a late success after the sweep linked it keeps one Outlook copy', async () => {
  const req = await person();
  const g = holdCreate();
  const b = await book(req);
  await g.started();
  await runSweep();
  g.ok('OL-LATE');
  await waitForOutlookMirrors();
  expect((await row(b.dbId)).outlook_id).toBe('OL-1');
  expect(outlook.deleteOutlookEvent).toHaveBeenCalledWith('tok', 'OL-LATE');
});

test('undone mid-copy and the removal fails: retried until it is gone', async () => {
  const req = await person();
  const g = holdCreate();
  const b = await book(req);
  await g.started();
  expect((await deleteEventCore(req, b.dbId)).status).toBe(200);
  outlook.deleteOutlookEvent.mockRejectedValueOnce(new Error('503')).mockRejectedValueOnce(new Error('503'));
  g.ok('OL-X');
  await waitForOutlookMirrors();
  expect((await row(b.dbId)).outlook_id).toBe('OL-X');
  await runSweep();                                   // fails again, backs off
  expect((await row(b.dbId)).outlook_push_attempts).toBe(1);
  await runSweep();
  expect((await row(b.dbId)).outlook_id).toBeNull();
  await runSweep();
  expect(outlook.deleteOutlookEvent).toHaveBeenCalledTimes(3);
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
});

test('the removal of a copy Outlook no longer has counts as done', async () => {
  const req = await person();
  const g = holdCreate();
  const b = await book(req);
  await g.started();
  await deleteEventCore(req, b.dbId);
  outlook.deleteOutlookEvent.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }));
  g.ok('OL-X');
  await waitForOutlookMirrors();
  expect((await row(b.dbId)).outlook_id).toBeNull();
});

test('moved mid-copy: the new time is sent and nothing stays owed', async () => {
  const req = await person();
  const g = holdCreate();
  const b = await book(req);
  await g.started();
  await db.updateEvent(b.dbId, { startTime: at(3, 14), endTime: at(3, 15), lastModifiedBy: 'app' });
  g.ok('OL-M');
  await waitForOutlookMirrors();
  expect(await owed(b.dbId)).toBe(1);
  await runSweep();
  expect(outlook.updateOutlookEvent).toHaveBeenCalledWith('tok', 'OL-M', expect.objectContaining({ startTime: at(3, 14) }));
  expect(await owed(b.dbId)).toBe(0);
});

test('Outlook writing off, or sync switched off while queued: Graph is not called', async () => {
  const req = await person();
  process.env.ENABLE_OUTLOOK_WRITE = 'false';
  const off = await book(req);
  expect(['held', 'disabled']).toContain(off.outlookStatus);
  expect(await owed(off.dbId)).toBe(0);
  process.env.ENABLE_OUTLOOK_WRITE = 'true';
  const g = holdCreate();
  await book(req, 3, 11);
  await g.started();
  await book(req, 3, 13);
  await db.pool.query(`INSERT INTO sync_settings (scope, user_id, direction, enabled) VALUES ('user', $1, 'portal_to_outlook', false)`, [req.user.id]);
  g.ok('OL-A');
  await waitForOutlookMirrors();
  await runSweep();
  expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
});

test('the owed record cannot be written: the booking waits for Outlook instead', async () => {
  const req = await person();
  const spy = jest.spyOn(sweep, 'openOwed').mockRejectedValueOnce(new Error('db down'));
  const b = await book(req);
  spy.mockRestore();
  expect(b).toMatchObject({ outlookStatus: 'synced', outlookId: 'OL-1' });
});

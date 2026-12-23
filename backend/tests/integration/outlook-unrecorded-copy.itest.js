'use strict';

/**
 * Outlook saved the copy, the server died before the portal recorded it, and
 * the booking was then undone (23 Dec 2026). Real *_test database, the real
 * Graph client, and a fake Outlook on 127.0.0.1 — nothing leaves this machine.
 *
 * Pins: the copy is found by the portal's own mark and removed, also after it
 * was moved; the live booking is linked, never doubled; "not found" is not
 * trusted once; a disconnected or different mailbox is left alone and the work
 * resumes on return; failures retry; an event that is not provably ours, or
 * that someone has taken up, is never deleted.
 */

jest.mock('../../splose-caseload', () => ({ ...jest.requireActual('../../splose-caseload'), refuseOutsideCaseload: async () => null }));

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const outlook = require('../../outlook-oauth');
const sweep = require('../../outlook-push-sweep');
const { createBookingCore, deleteEventCore, waitForOutlookMirrors } = require('../../routes');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const PROP = 'String {9d0a4a52-6c1f-4e0b-8a53-2f7b1c6e4d90} Name OpalEventId';
const realBase = outlook.MICROSOFT_OAUTH_CONFIG.graphBaseUri;
let server, base, box, calls, hang, fail, noSearch, hideFor, n;

// A mailbox per access token. `hang` saves a create and never answers it.
const mailbox = (req) => (box[req.headers.authorization] ||= []);
const utc = (slot) => ({ dateTime: new Date(slot.dateTime).toISOString().replace('Z', ''), timeZone: 'UTC' });
function handle(req, res, body) {
  const url = new URL(req.url, base), list = mailbox(req);
  const send = (code, json) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(json ? JSON.stringify(json) : undefined); };
  calls.push(req.method + ' ' + url.pathname);
  const problem = fail && fail(req.method, url.pathname);
  if (problem) return send(problem, { error: {} });
  if (req.method === 'POST') {
    const ev = { ...JSON.parse(body), id: 'OL-' + (++n) };
    list.push(ev);
    return hang ? undefined : send(201, { id: ev.id, subject: ev.subject });
  }
  const id = decodeURIComponent(url.pathname.split('/').pop());
  const at = list.findIndex((e) => e.id === id);
  if (req.method === 'DELETE') { if (at < 0) return send(404, {}); list.splice(at, 1); return send(204); }
  if (req.method === 'PATCH') { if (at < 0) return send(404, {}); Object.assign(list[at], JSON.parse(body)); return send(200, { id }); }
  const show = (e) => ({ id: e.id, subject: e.subject, start: utc(e.start), end: utc(e.end), transactionId: e.transactionId, type: 'singleInstance' });
  if (/calendarview$/.test(url.pathname)) {
    const [from, to] = ['startDateTime', 'endDateTime'].map((k) => new Date(url.searchParams.get(k)));
    return send(200, { value: list.filter((e) => new Date(e.end.dateTime) > from && new Date(e.start.dateTime) < to).map(show) });
  }
  if (/\/me\/events$/.test(url.pathname)) {
    if (noSearch) return send(400, { error: {} });
    if (hideFor > 0) { hideFor--; return send(200, { value: [] }); }
    const m = /^singleValueExtendedProperties\/Any\(ep: ep\/id eq '(.+)' and ep\/value eq '(.+)'\)$/.exec(url.searchParams.get('$filter'));
    if (!m) return send(400, { error: {} });
    return send(200, { value: list.filter((e) => (e.singleValueExtendedProperties || []).some((p) => p.id === m[1] && p.value === m[2])).map(show) });
  }
  return at < 0 ? send(404, {}) : send(200, show(list[at]));
}

const day = (d, h) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10) + `T${String(h).padStart(2, '0')}:00:00+08:00`;
const booking = (extra = {}) => ({ title: 'Test block', startTime: day(3, 9), endTime: day(3, 10), categories: ['Client Appointments'], ...extra });
const copies = (token = 'tok') => box['Bearer ' + token] || [];
const count = (what) => calls.filter((c) => c.startsWith(what)).length;
const row = async (id) => (await db.pool.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
const owed = async (id) => (await db.pool.query(`SELECT 1 FROM sync_log WHERE event_id = $1 AND action = 'copy_owed' AND status = 'pending'`, [id])).rows.length;
const checks = async (id) => (await db.pool.query(`SELECT 1 FROM sync_log WHERE event_id = $1 AND action = 'copy_checked'`, [id])).rows.length;
const notes = async () => (await db.pool.query(`SELECT title FROM user_notifications`)).rows.map((x) => x.title);
const connect = (id, token, ms) => db.pool.query(
  `UPDATE users SET access_token = $2, refresh_token = $2, microsoft_id = $3, token_expires_at = NOW() + interval '1 hour' WHERE id = $1`, [id, token, ms]);
async function person() {
  const u = await seedUser();
  await connect(u.id, 'tok', 'ms-a');
  return { session: { userId: u.id }, user: { ...u, role: 'therapist' }, ip: '127.0.0.1' };
}
/** Time passes: grace and waits are over. */
async function run() {
  sweep._resetForTests();
  await db.pool.query(`UPDATE events SET created_at = created_at - interval '10 minutes', outlook_push_next_at = NULL`);
  await db.pool.query(`UPDATE sync_log SET created_at = created_at - interval '10 minutes' WHERE action = 'copy_owed'`);
  return (await sweep.runSweep({}, sweep.defaultDeps())).users[0];
}

/** Book in a real server process; Outlook saves the copy; SIGKILL before the answer. */
async function crashAfterSave(req, body = booking()) {
  hang = true;
  const child = spawn(process.execPath, ['-e', `
    require('./outlook-oauth').MICROSOFT_OAUTH_CONFIG.graphBaseUri = process.env.FAKE_GRAPH;
    require('./routes').createBookingCore(JSON.parse(process.env.PROBE_REQ), JSON.parse(process.env.PROBE_BODY))
      .then((r) => { process.stdout.write('ID' + r.body.dbId + 'END' + r.body.outlookStatus + '.'); });
    setInterval(() => {}, 1000);
  `], { cwd: path.join(__dirname, '../..'), env: { ...process.env, FAKE_GRAPH: base, PROBE_REQ: JSON.stringify(req), PROBE_BODY: JSON.stringify(body) } });
  let text = '', errors = '';
  child.stdout.on('data', (d) => { text += d; });
  child.stderr.on('data', (d) => { errors += d; });
  const dead = new Promise((r) => child.on('exit', (_c, signal) => r(signal)));
  for (let i = 0; !(copies().length && /END\w+\./.test(text)); i++) {
    if (i > 750) { child.kill('SIGKILL'); throw new Error('no copy: ' + errors.slice(-800)); }
    await new Promise((r) => setTimeout(r, 20));
  }
  child.kill('SIGKILL');
  expect(await dead).toBe('SIGKILL');
  hang = false;
  const [, id, status] = /ID(.+)END(\w+)\./.exec(text);
  expect(status).toBe('queued');                       // answered while Outlook was still silent
  expect(await row(id)).toMatchObject({ outlook_id: null });
  expect(copies()).toHaveLength(1);
  return id;
}

beforeAll(async () => {
  server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => handle(req, res, b)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  outlook.MICROSOFT_OAUTH_CONFIG.graphBaseUri = base;
});
beforeEach(async () => {
  await waitForOutlookMirrors();
  await truncateAll();
  process.env.ENABLE_OUTLOOK_WRITE = 'true';
  box = {}; calls = []; hang = false; fail = null; noSearch = false; hideFor = 0; n = 0;
});
afterAll(async () => {
  outlook.MICROSOFT_OAUTH_CONFIG.graphBaseUri = realBase;
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await closePool();
});

test('killed after Outlook saved, then undone: the copy is removed, once, and nothing is made again', async () => {
  const req = await person();
  const id = await crashAfterSave(req);
  expect(copies()[0].singleValueExtendedProperties).toEqual([{ id: PROP, value: id }]);
  expect((await deleteEventCore(req, id)).status).toBe(200);
  expect((await run()).removed).toBe(1);
  expect(copies()).toHaveLength(0);
  for (let i = 0; i < 6; i++) await run();
  expect(await checks(id)).toBe(sweep.CLEAN_CHECKS);   // then it stops looking
  expect([count('POST'), count('DELETE')]).toEqual([1, 1]);
  expect(await notes()).toEqual([]);
}, 60000);

test('killed after Outlook saved, not undone: linked, not doubled, also when it was moved meanwhile', async () => {
  const req = await person();
  const id = await crashAfterSave(req);
  await db.updateEvent(id, { startTime: day(4, 14), endTime: day(4, 15), lastModifiedBy: 'app' });
  await run();
  await run();
  expect(await row(id)).toMatchObject({ outlook_id: 'OL-1', sync_status: 'synced' });
  expect(await owed(id)).toBe(0);
  expect(copies()).toHaveLength(1);
  expect(copies()[0].start.dateTime).toBe(day(4, 14));
  expect(count('POST')).toBe(1);
}, 60000);

test('moved, then undone; Outlook search lags and the removal fails: still removed', async () => {
  const req = await person();
  const id = await crashAfterSave(req, booking({ categories: ['Travel'], title: 'Travel: A to B' }));
  await db.updateEvent(id, { startTime: day(5, 9), endTime: day(5, 10), lastModifiedBy: 'app' });
  await deleteEventCore(req, id);
  hideFor = 2;
  await run(); await run();
  expect([await checks(id), copies().length]).toEqual([2, 1]);
  fail = (m) => m === 'DELETE' && 503;
  expect((await run()).failed).toBe(1);
  expect(copies()).toHaveLength(1);
  expect((await row(id)).outlook_push_attempts).toBe(1);
  fail = null;
  await run();
  expect(copies()).toHaveLength(0);
}, 60000);

test('a failed search is a retry, never a clean look; Retry now does not use looks up', async () => {
  const req = await person();
  const id = await crashAfterSave(req);
  await deleteEventCore(req, id);
  fail = (_m, p) => p === '/me/events' && 503;
  await run();
  expect(await checks(id)).toBe(0);
  fail = null; hideFor = 1;
  await run();
  for (let i = 0; i < 5; i++) await sweep.runSweep({ userId: req.user.id, manual: true }, sweep.defaultDeps());
  expect(await checks(id)).toBe(1);
  await run();
  expect(copies()).toHaveLength(0);
}, 60000);

test('disconnected, then another mailbox: nothing is touched or called settled; the first mailbox back finishes it', async () => {
  const req = await person();
  const id = await crashAfterSave(req);
  await connect(req.user.id, null, null);
  await deleteEventCore(req, id);
  const before = calls.length;
  await run();
  expect((await db.getUser(req.user.id)).access_token).toBeFalsy();
  await connect(req.user.id, 'other', 'ms-b');
  for (let i = 0; i < 5; i++) await run();
  expect(calls.length).toBe(before);
  expect([await checks(id), copies().length]).toEqual([0, 1]);
  await connect(req.user.id, 'tok', 'ms-a');
  await run();
  expect(copies()).toHaveLength(0);
}, 60000);

test('disconnected, or the booking restored, during the search: nothing is deleted', async () => {
  const req = await person();
  const id = await crashAfterSave(req);
  await deleteEventCore(req, id);
  const during = (sql, args) => {
    const real = outlook.findOutlookEventsByAppId;
    return jest.spyOn(outlook, 'findOutlookEventsByAppId').mockImplementationOnce(async (...a) => { const r = await real(...a); await db.pool.query(sql, args); return r; });
  };
  let spy = during('UPDATE users SET access_token = NULL, refresh_token = NULL, microsoft_id = NULL WHERE id = $1', [req.user.id]);
  expect((await run()).skipped).toBe('disconnected');
  spy.mockRestore();
  await connect(req.user.id, 'tok', 'ms-a');
  spy = during('UPDATE events SET is_deleted = FALSE, deleted_at = NULL WHERE id = $1', [id]);
  await run();
  spy.mockRestore();
  expect([copies().length, count('DELETE')]).toEqual([1, 0]);
  await run();                                          // restored: linked, not doubled
  expect((await row(id)).outlook_id).toBe('OL-1');
  expect(count('POST')).toBe(1);
}, 60000);

test('the retry job itself cut off after Outlook saved, then undone: also removed', async () => {
  const req = await person();
  fail = (m) => m === 'POST' && 503;
  const b = await createBookingCore(req, booking());
  await waitForOutlookMirrors();
  await db.pool.query(`DELETE FROM sync_log WHERE event_id = $1`, [b.body.dbId]);   // an older row, nothing recorded as owed
  fail = null;
  const spy = jest.spyOn(db, 'updateEventOutlookId').mockRejectedValueOnce(new Error('server died here'));
  await run();
  spy.mockRestore();
  expect(copies()).toHaveLength(1);
  expect(await owed(b.body.dbId)).toBe(1);
  await db.pool.query('UPDATE events SET is_deleted = TRUE, deleted_at = CURRENT_TIMESTAMP WHERE id = $1', [b.body.dbId]);
  await run();
  expect(copies()).toHaveLength(0);
});

describe('fallback: Outlook cannot search on the mark', () => {
  beforeEach(() => { noSearch = true; });

  test('the transaction id proves it instead', async () => {
    const req = await person();
    const id = await crashAfterSave(req);
    await deleteEventCore(req, id);
    await run();
    expect(copies()).toHaveLength(0);
  }, 60000);

  test('same name and time but no proof: never deleted; the person is asked once', async () => {
    const req = await person();
    const id = await crashAfterSave(req);
    Object.assign(copies()[0], { transactionId: undefined });
    await deleteEventCore(req, id);
    for (let i = 0; i < 6; i++) await run();
    expect([copies().length, count('DELETE')]).toEqual([1, 0]);
    expect(await notes()).toEqual(['Check Outlook for a removed booking']);
  }, 60000);
});

test('the person copied the event in Outlook: only the original goes', async () => {
  const req = await person();
  const id = await crashAfterSave(req);
  copies().push({ ...copies()[0], id: 'THEIRS', transactionId: undefined });
  await deleteEventCore(req, id);
  for (let i = 0; i < 7; i++) await run();
  expect(count('DELETE')).toBe(1);
  expect(copies().map((e) => e.id)).toEqual(['THEIRS']);
}, 60000);

test('the copy came back through sync and was taken up for a client: it stays', async () => {
  const req = await person();
  const id = await crashAfterSave(req);
  await deleteEventCore(req, id);
  await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, source, created_by_source, outlook_id, client_id)
     VALUES ($1, 'Test block', $2, $3, 'outlook', 'outlook', 'OL-1', 'c1')`, [req.user.id, day(3, 9), day(3, 10)]);
  for (let i = 0; i < 5; i++) await run();
  expect([copies().length, count('DELETE')]).toEqual([1, 0]);
}, 60000);

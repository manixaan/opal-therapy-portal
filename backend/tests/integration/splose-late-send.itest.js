'use strict';

/**
 * What splose-send-races.itest.js could only report after the fact:
 *   - a send that freezes for longer than the ten-minute recovery and then wakes
 *   - an answer lost while Splose is still saving the booking
 *   - a booking dropped, moved or cancelled here whose appointment in Splose
 *     automatic import then brought back as a second session, billed twice
 *
 * Every wait is a gate the test opens; nothing depends on timing. Real Postgres,
 * the real splose-api.js, a fake Splose on 127.0.0.1. Synthetic people only.
 */

const path = require('path');
const { fork } = require('child_process');
const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createFakeSplose } = require('./fixtures/fake-splose');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const splose = createFakeSplose();
let S, api, user, agent, spies, base, kids = [];
const START = '2026-09-08T01:00:00.000Z', END = '2026-09-08T02:00:00.000Z';
const LATER = '2026-09-08T04:00:00.000Z', LATER_END = '2026-09-08T05:00:00.000Z';
const NEXT = '2026-09-11T01:00:00.000Z', NEXT_END = '2026-09-11T02:00:00.000Z';
const POST = 'POST /appointments', PASSWORD = 'SyntheticPass1';

beforeAll(async () => {
  base = process.env.SPLOSE_BASE_URL = await splose.start();   // before splose-api is loaded
  Object.assign(process.env, { ENABLE_SPLOSE_WRITE: 'true', ENABLE_SPLOSE_DRAFT_SYNC: 'true', ENABLE_SPLOSE_AUTO_SYNC: 'false',
    ENABLE_SPLOSE_SUPPORT_ACTIVITIES: 'true', ENABLE_SPLOSE_APPOINTMENT_COPIES: 'true', ENABLE_OUTLOOK_WRITE: 'false' });
  api = require('../../splose-api');
  S = require('../../splose-draft-sync');
});
beforeEach(async () => {
  await truncateAll();
  splose.reset(); api.setApiKey(null); api.setApiKey('synthetic-key');
  spies = ['log', 'warn', 'error'].map(m => jest.spyOn(console, m).mockImplementation(() => {}));
  require('../../auth')._resetLoginRateLimit();
  user = await seedUser({ name: 'Synthetic Therapist', role: 'owner', password_hash: await bcrypt.hash(PASSWORD, 4) });
  await db.pool.query(`INSERT INTO therapist_profiles (user_id, display_name, splose_practitioner_id) VALUES ($1, 'Synthetic Therapist', '88167')`, [user.id]);
  const app = express();
  app.use(express.json());
  app.use(session({ secret: 'synthetic', resave: false, saveUninitialized: false }));
  app.use('/', require('../../auth')); app.use('/', require('../../splose-sync-routes')); app.use('/', require('../../routes'));
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
});
afterEach(() => { kids.forEach(k => { try { k.kill('SIGKILL'); } catch (_) { /* gone */ } }); kids = []; spies.forEach(s => s.mockRestore()); });
afterAll(async () => { await splose.stop(); await closePool(); });

const q = (sql, p) => db.pool.query(sql, p);
async function book({ start = START, end = END, report = false } = {}) {
  const { rows: [e] } = await q(
    `INSERT INTO events (user_id, title, start_time, end_time, event_type, status, client_id, client_name, created_by_source, custom_metadata)
     VALUES ($1, 'Synthetic session', $2, $3, 'therapy', 'confirmed', $4, 'Kim Synthetic', 'app', $5) RETURNING *`,
    [user.id, start, end, report ? null : '41', JSON.stringify(report ? { booking: { group: 'report', kind: 'fca-report', clientId: '41', clientName: 'Kim Synthetic' } } : {})]);
  return e;
}
const enqueue = (eventId, action, payload = {}) => S.enqueueChange(db, { userId: user.id, eventId, action, payload });
const queueCreate = (eventId, extra = {}) => enqueue(eventId, 'create', { start: START, end: END, patientId: 41, serviceId: 5, ...extra });
const publisher = (over = {}, more = {}) => S.createPublisher({ db, sploseApi: { ...api, ...over }, gapMs: 0, sleep: async () => {}, settleMs: 0, ...more });
const publish = (over, more) => publisher(over, more).publish(user.id);
const liveRow = async (id) => (await q(`SELECT * FROM splose_sync_queue WHERE event_id = $1 AND status IN ('pending','publishing','failed')`, [id])).rows[0] || null;
const eventOf = async (id) => (await q(`SELECT * FROM events WHERE id = $1`, [id])).rows[0];
const openAlerts = async () => (await q(`SELECT * FROM splose_change_alerts WHERE acknowledged_at IS NULL ORDER BY detected_at`)).rows;
const times = (a) => [new Date(a.start).toISOString(), new Date(a.end).toISOString()];
const elevenMinutes = async () => { await q(`UPDATE splose_sync_queue SET updated_at = NOW() - interval '11 minutes' WHERE status = 'publishing'`); return S.recoverInterrupted(db); };
const gate = () => { let open, reached; const opened = new Promise(r => { open = r; }), at = new Promise(r => { reached = r; }); return { open, reached, opened, at }; };
const sessions = async () => (await q(`SELECT id FROM events WHERE is_deleted IS NOT TRUE AND LOWER(COALESCE(status,'')) <> 'cancelled'`)).rows.length;
const move = async (id, start, end, payload = {}) => { await q(`UPDATE events SET start_time = $2, end_time = $3 WHERE id = $1`, [id, start, end]); return payload === null ? null : enqueue(id, 'update', { start, end, ...payload }); };

/** A send of `call` frozen on the doorstep: everything is checked and written down, nothing has gone. */
async function frozen(call = 'createAppointment') {
  const g = gate();
  const done = publish({ [call]: async (...a) => { g.reached(); await g.opened; return api[call](...a); } });
  await g.at;
  return { wake: async () => { g.open(); return done; } };
}
/** Its database connection goes (a failover, a cut network) while it is frozen: nothing can hold its place any more. */
const cutOff = async () => {
  const { rowCount } = await q(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'idle in transaction'`);
  await new Promise(r => setTimeout(r, 100));
  return rowCount;
};
const backfill = () => require('../../sync-backfill').createBackfill({ db, sploseApi: api, draftSync: S, outlookApi: {}, getToken: async () => null, practitionerFor: async () => '88167', now: () => new Date('2026-09-07T00:00:00Z') });
/** The watcher as server.js runs it, with Splose → portal on automatic. */
const watch = ({ auto = true } = {}) => S.createWatcher({ db, sploseApi: api, now: () => new Date('2026-09-07T00:00:00Z'), recentHours: 1e6,
  decideAlert: async (a) => (auto && a.kind === 'created' ? 'auto' : 'keep'), autoApply: (a, u) => backfill().autoImport(u, a.sploseAppointmentId) }).run();

const cancelInSplose = (id) => { splose.state.appointments.find(a => String(a.id) === id).appointmentPatients.forEach(p => { p.status = 'Cancelled'; }); };

describe('a send that wakes after the ten-minute recovery', () => {
  test('while it is frozen nobody else may send its booking; once awake it lands once', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen();
    expect(await elevenMinutes()).toMatchObject({ recovered: 0 });
    await publish();
    expect(splose.state.posts).toBe(0);
    expect(await first.wake()).toMatchObject({ failed: 0 });
    expect(splose.live()).toHaveLength(1); expect((await eventOf(ev.id)).splose_id).toBe('7001');
    expect(await liveRow(ev.id)).toBeNull(); expect(await openAlerts()).toEqual([]);
  });

  test('a frozen send holds no table: a database update is not kept waiting', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen();
    const { rows } = await q(`SELECT relation::regclass::text AS t FROM pg_locks l JOIN pg_stat_activity a USING (pid)
      WHERE a.datname = current_database() AND a.state = 'idle in transaction' AND l.relation IS NOT NULL`);
    expect(rows).toEqual([]);
    await first.wake();
  });

  test('the calendar can still be edited meanwhile, and the edit follows', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen(); await elevenMinutes();
    await move(ev.id, LATER, LATER_END);
    await first.wake(); await publish();
    expect(splose.live()).toHaveLength(1); expect(times(splose.live()[0])).toEqual([LATER, LATER_END]);
  });

  test('cut off from the database and overtaken, it does not send when it wakes', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen(); await cutOff();
    expect(await elevenMinutes()).toMatchObject({ recovered: 1 });
    expect(await publish()).toMatchObject({ failed: 0 });
    await first.wake();
    expect(splose.live()).toHaveLength(1); expect((await eventOf(ev.id)).splose_id).toBe('7001'); expect(await openAlerts()).toEqual([]);
  });

  test('cut off and woken while the other is about to send: still one', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen(); await cutOff(); await elevenMinutes();
    const second = await frozen();                       // it has looked in Splose and found nothing
    await first.wake(); await second.wake();
    expect(splose.live()).toHaveLength(1); expect(await openAlerts()).toEqual([]);
  });

  test('cut off with nobody overtaking: not sent, kept for another try, then booked once', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen(); await cutOff();
    expect(await first.wake()).toMatchObject({ failed: 1 });
    expect(splose.state.posts).toBe(0);
    expect(await liveRow(ev.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/not sent/i) });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.live()).toHaveLength(1);
  });

  test('an old move that wakes late does not undo a newer one', async () => {
    const ev = await book(); await queueCreate(ev.id); await publish();
    await move(ev.id, LATER, LATER_END);
    const first = await frozen('updateAppointment'); await cutOff(); await elevenMinutes();
    await move(ev.id, NEXT, NEXT_END); await publish();
    await first.wake();
    expect(times(splose.live()[0])).toEqual([NEXT, NEXT_END]);
  });

  test('an old cancel that wakes late does not cancel a session reinstated since', async () => {
    const ev = await book(); await queueCreate(ev.id); await publish();
    await enqueue(ev.id, 'cancel');
    const first = await frozen('cancelAppointment'); await cutOff(); await elevenMinutes();
    await q(`DELETE FROM splose_sync_queue WHERE id = $1`, [(await liveRow(ev.id)).id]);   // what Reinstate does
    await first.wake();
    expect(splose.live()).toHaveLength(1);
  });

  // The same with a real second process, really stopped by the operating system.
  async function child() {
    const kid = fork(path.join(__dirname, 'fixtures/splose-frozen-child.js'), [], { env: { ...process.env, PUBLISH_USER: user.id, SPLOSE_BASE_URL: base, SPLOSE_API_KEY: 'synthetic-key' }, stdio: 'ignore' });
    kids.push(kid);
    const gone = new Promise(r => kid.once('exit', r));
    expect(await Promise.race([new Promise(r => kid.once('message', r)), gone])).toBe('at the door');
    return { kid, gone };
  }
  test('a stopped process keeps its place; continued, it books once', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const { kid, gone } = await child();
    kid.kill('SIGSTOP');
    expect(await elevenMinutes()).toMatchObject({ recovered: 0 });
    await publish(); expect(splose.state.posts).toBe(0);
    kid.kill('SIGCONT'); kid.send('go'); expect(await gone).toBe(0);
    expect(splose.live()).toHaveLength(1); expect((await eventOf(ev.id)).splose_id).toBe('7001');
  }, 30000);
  test('a killed process gives up its place at once, and the booking is sent once', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const { kid, gone } = await child();
    kid.kill('SIGKILL'); await gone; await new Promise(r => setTimeout(r, 200));
    expect(await elevenMinutes()).toMatchObject({ recovered: 1 });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.live()).toHaveLength(1);
  }, 30000);
});

describe('an answer lost while Splose may still be saving it', () => {
  const lost = async () => { const ev = await book(); await queueCreate(ev.id); await publish({ createAppointment: async () => { throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }); } }); return ev; };
  const sentAgo = (id, mins) => q(`UPDATE splose_sync_queue SET payload = jsonb_set(payload, '{_sends,0,at}', to_jsonb(to_char((NOW() - make_interval(mins => $2)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) WHERE event_id = $1`, [id, mins]);
  const real = (over) => publish(over, { settleMs: undefined });   // the setting the portal runs with

  test('pressed again straight away: waits rather than booking it twice when the first lands late', async () => {
    const ev = await lost();
    expect(await real()).toMatchObject({ failed: 1 });
    expect(splose.state.posts).toBe(0); expect((await liveRow(ev.id)).error).toMatch(/minutes/i);
    splose.add({ start: START, end: END, patientId: 41 });      // the first one lands
    expect(await real()).toMatchObject({ failed: 0 });
    expect(splose.live()).toHaveLength(1); expect((await eventOf(ev.id)).splose_id).toBe('7001');
  });
  test('cancelled straight away: not called finished while the booking may still land', async () => {
    const ev = await lost(); await enqueue(ev.id, 'cancel');
    expect(await real()).toMatchObject({ failed: 1 });
    splose.add({ start: START, end: END, patientId: 41 });
    expect(await real()).toMatchObject({ failed: 1 });          // it landed: a person is asked, by its number
    expect((await liveRow(ev.id)).error).toMatch(/7001/); expect(splose.state.cancels).toBe(0);
  });
  test('a few minutes on and still not there: it is sent', async () => {
    const ev = await lost(); await sentAgo(ev.id, 5);
    expect(await real()).toMatchObject({ failed: 0 });
    expect(splose.live()).toHaveLength(1);
  });
  test('stood still for five minutes first, then sent and not answered: the wait counts from the sending', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const now = performance.now.bind(performance); let ahead = 0, clock;
    splose.onNext(POST, 'save+drop');
    await publish({ createAppointment: async (d, o) => {
      if (!clock) { clock = jest.spyOn(performance, 'now').mockImplementation(() => now() + ahead); await sentAgo(ev.id, 5); ahead = 5 * 60000; }
      return api.createAppointment(d, o);
    } });
    clock.mockRestore();
    expect(splose.state.posts).toBe(1);
    const late = splose.state.appointments.splice(0);           // Splose is still saving it
    expect(await real()).toMatchObject({ failed: 1 });
    splose.state.appointments.push(...late);
    expect(await real()).toMatchObject({ failed: 0 });
    expect(splose.state.posts).toBe(1); expect(splose.live()).toHaveLength(1);
  });
  test('no database connection for the lock: nothing went, so nothing is remembered as sent', async () => {
    const ev = await book(); await queueCreate(ev.id);
    let n = 0;
    const pool = { query: db.pool.query.bind(db.pool), connect: () => (++n === 1 ? Promise.reject(new Error('no connection')) : db.pool.connect()) };
    expect(await S.createPublisher({ db: { ...db, pool }, sploseApi: api, gapMs: 0, sleep: async () => {} }).publish(user.id)).toMatchObject({ failed: 1 });
    expect(splose.state.posts).toBe(0);
    expect(await real()).toMatchObject({ failed: 0 }); expect(splose.live()).toHaveLength(1);
  });
});

describe('automatic import never makes a second session of a booking the portal sent', () => {
  const lost = async () => { const ev = await book(); await queueCreate(ev.id); splose.onNext(POST, 'save+drop'); await publish(); expect(splose.live()).toHaveLength(1); return ev; };
  const discard = async (id) => { expect((await agent.delete(`/api/splose-sync/pending/${(await liveRow(id)).id}`)).status).toBe(200); };

  test('moved to another day while the answer was unclear: linked, and Splose follows', async () => {
    const ev = await lost(); await move(ev.id, NEXT, NEXT_END);
    await watch();
    expect(await sessions()).toBe(1); expect((await eventOf(ev.id)).splose_id).toBe('7001');
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.live()).toHaveLength(1); expect(times(splose.live()[0])).toEqual([NEXT, NEXT_END]);
  });
  test('discarded, then moved to another day: linked, not imported', async () => {
    const ev = await lost(); await discard(ev.id); await move(ev.id, NEXT, NEXT_END, null);
    await watch(); await watch();
    expect(await sessions()).toBe(1); expect((await eventOf(ev.id)).splose_id).toBe('7001');
  });
  test('discarded, then gone from the portal: a person is told; it is not brought back, by them either', async () => {
    const ev = await lost(); await discard(ev.id);
    await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [ev.id]);
    await watch(); await watch();
    expect(await sessions()).toBe(0);
    const open = await openAlerts();
    expect(open).toEqual([expect.objectContaining({ kind: 'created', splose_appointment_id: '7001', details: expect.objectContaining({ cancelledHere: true }) })]);
    expect((await agent.post(`/api/splose-sync/alerts/${open[0].id}/ack`).send({ verdict: 'valid' })).status).toBe(409);
    expect((await agent.post(`/api/splose-sync/alerts/${open[0].id}/ack`).send({ verdict: 'invalid' })).status).toBe(200);
    expect(await sessions()).toBe(0);
  });
  test('ignored, then moved: a person is asked; no second session', async () => {
    const ev = await lost();
    expect((await agent.post(`/api/splose-sync/pending/${(await liveRow(ev.id)).id}/ignore`)).status).toBe(200);
    await move(ev.id, NEXT, NEXT_END, null); await watch();
    expect(await sessions()).toBe(1);
  });
  test('a report copy whose answer was lost: never a session', async () => {
    const ev = await book({ report: true });
    await enqueue(ev.id, 'create', { target: 'activity', group: 'report', bookingKind: 'fca-report', patientId: 41, serviceId: 5001, start: START, end: END });
    splose.onNext(POST, 'save+drop'); await publish(); expect(splose.live()).toHaveLength(1);
    await watch();
    expect(await sessions()).toBe(1);                                 // the report block itself
    expect(await publish()).toMatchObject({ failed: 0 }); expect(splose.live()).toHaveLength(1);
  });
  test('a genuine booking made in Splose for the same client is still brought in', async () => {
    await lost();
    splose.add({ start: LATER, end: LATER_END, patientId: 41, serviceId: 5 });
    splose.add({ start: NEXT, end: NEXT_END, patientId: 42, serviceId: 5 });
    await watch();
    expect(await sessions()).toBe(3);
  });
  test('one booked again in Splose long after the portal cancelled it is a new booking', async () => {
    const ev = await lost(); await discard(ev.id);
    await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [ev.id]);
    splose.state.appointments.length = 0;
    splose.add({ start: START, end: END, patientId: 41, serviceId: 5, createdAt: new Date(Date.now() + 5 * 3600000).toISOString() });
    await watch();
    expect(await sessions()).toBe(1);
  });

  test('“Sync now” from Splose does not tick it as new either', async () => {
    const ev = await lost(); await move(ev.id, NEXT, NEXT_END);
    const plan = await backfill().plan('splose_to_portal', user.id, { fresh: true });
    expect(plan.items.map(i => i.action)).toEqual(['review']);
    expect(backfill().present(plan).defaults).toEqual([]);
  });

  test.each([true, false])('a second appointment left by a process that died says which is extra, and cannot be applied (automatic import %s)', async (auto) => {
    const ev = await book(); await queueCreate(ev.id); await publish();
    splose.add({ start: START, end: END, patientId: 41 });
    await watch({ auto });
    const [a] = await openAlerts();
    expect(a).toMatchObject({ splose_appointment_id: '7002', details: expect.objectContaining({ duplicateOf: '7001' }) });
    expect((await agent.post(`/api/splose-sync/alerts/${a.id}/ack`).send({ verdict: 'valid' })).status).toBe(409);
    expect(await sessions()).toBe(1);
  });
});

describe('answering “booked in Splose” for one that looks like the portal’s', () => {
  const yes = (a) => agent.post(`/api/splose-sync/alerts/${a.id}/ack`).send({ verdict: 'valid' });
  const linked = async () => { const ev = await book(); await queueCreate(ev.id); await publish(); await q(`UPDATE events SET last_synced_to_splose = NOW() - interval '1 day'`); return ev; };
  const lost = async () => { const ev = await book(); await queueCreate(ev.id); splose.onNext(POST, 'save+drop'); await publish(); return ev; };

  test('cancelled in Splose by mistake and booked again there: the session follows the new one', async () => {
    const ev = await linked(); cancelInSplose('7001'); await watch({ auto: false });
    splose.add({ start: START, end: END, patientId: 41 }); await watch({ auto: false });
    const again = (await openAlerts()).find(a => a.kind === 'created');
    expect(again.details.duplicateOf).toBeUndefined();
    expect((await yes(again)).body).toMatchObject({ ok: true, applied: { rebooked: true } });
    expect(await sessions()).toBe(1); expect(await eventOf(ev.id)).toMatchObject({ splose_id: '7002', is_deleted: false });
    expect(await openAlerts()).toEqual([]);                     // nor can the old cancellation take the session away
    await watch({ auto: false }); expect(await openAlerts()).toEqual([]);
  });
  test('Splose cannot be read: nothing is changed and the question stays', async () => {
    const ev = await linked(); cancelInSplose('7001');
    splose.add({ start: START, end: END, patientId: 41 }); await watch({ auto: false });
    const again = (await openAlerts()).find(a => a.kind === 'created');
    splose.onNext('GET /appointments/:id', { status: 500 });
    expect((await yes(again)).status).toBe(503);
    expect((await eventOf(ev.id)).splose_id).toBe('7001'); expect(await openAlerts()).toHaveLength(2);
  });
  test.each(['noted on the alert', 'an alert raised before the time was noted'])('booked there hours after a dropped send: a new booking (%s)', async (how) => {
    const ev = await lost(); await agent.delete(`/api/splose-sync/pending/${(await liveRow(ev.id)).id}`);
    await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [ev.id]); splose.state.appointments.length = 0;
    splose.add({ start: START, end: END, patientId: 41, serviceId: 5, createdAt: new Date(Date.now() + 5 * 3600000).toISOString() });
    await watch({ auto: false });
    if (/before/.test(how)) await q(`UPDATE splose_change_alerts SET details = details - 'createdAt'`);
    const [a] = await openAlerts();
    expect((await yes(a)).status).toBe(200); expect(await sessions()).toBe(1);
  });
  test('a report copy still waiting here raises no question; once dropped, it says what it is', async () => {
    const ev = await book({ report: true });
    await enqueue(ev.id, 'create', { target: 'activity', group: 'report', bookingKind: 'fca-report', patientId: 41, serviceId: 5001, start: START, end: END });
    splose.onNext(POST, 'save+drop'); await publish(); await watch({ auto: false });
    expect(await openAlerts()).toEqual([]);
    await q(`UPDATE splose_sync_queue SET status = 'discarded'`); await watch({ auto: false });
    const r = await yes((await openAlerts())[0]);
    expect([r.status, r.body.code]).toEqual([409, 'own_booking']); expect(r.body.error).not.toMatch(/no longer wanted/);
  });
  test('its cancel is waiting here: a person is asked to check it in Splose, as the portal will not cancel on a likeness', async () => {
    const ev = await lost(); await enqueue(ev.id, 'cancel');
    await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [ev.id]); await watch({ auto: false });
    expect((await openAlerts()).map(a => [a.splose_appointment_id, a.details.cancelledHere])).toEqual([['7001', true]]);
    expect(await publish()).toMatchObject({ failed: 1 }); expect(splose.state.cancels).toBe(0);
  });
});

describe('discarded, then cancelled or deleted here: what may be in Splose is not forgotten', () => {
  const lostAndDiscarded = async (how = 'save+drop') => { const ev = await book(); await queueCreate(ev.id); splose.onNext(POST, how); await publish(); await agent.delete(`/api/splose-sync/pending/${(await liveRow(ev.id)).id}`); return ev; };
  const HOW = {
    cancelled: async (ev) => { const r = await require('../../event-cancel').cancelEvent({ ev: await eventOf(ev.id), actorId: user.id, body: { reasonId: 66 } }); expect(r.status).toBe(200); },
    deleted: async (ev) => { const r = await agent.delete(`/api/outlook/events/${ev.id}`).send({ reasonId: 66 }); expect([r.status, r.body.error]).toEqual([200, undefined]); },
  };
  test.each(Object.keys(HOW))('%s', async (how) => {
    const ev = await lostAndDiscarded(); await HOW[how](ev);
    expect(await liveRow(ev.id)).toMatchObject({ action: 'cancel' });
    expect(await publish()).toMatchObject({ failed: 1 }); expect((await liveRow(ev.id)).error).toMatch(/7001/);
    expect(splose.state.cancels).toBe(0);
    await watch(); expect(await sessions()).toBe(0);
    cancelInSplose('7001'); expect(await publish()).toMatchObject({ failed: 0 }); expect(await liveRow(ev.id)).toBeNull();
  });
  test.each(Object.keys(HOW))('%s, but it was clearly refused in Splose: nothing is queued', async (how) => {
    const ev = await lostAndDiscarded({ status: 422 }); await HOW[how](ev);
    expect(await liveRow(ev.id)).toBeNull();
  });
});

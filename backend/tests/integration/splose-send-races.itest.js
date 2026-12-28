'use strict';

/**
 * What splose-interrupted.itest.js left open:
 *   - two workers sending the same new booking at the same moment
 *   - a person discarding (or ignoring) a booking Splose may already hold
 *   - an unclear answer for a report / non-face-to-face copy
 *   - somebody changing the appointment in Splose before the portal looks
 * The send lock (splose-late-send.itest.js) stops the first of these unless the
 * request is already on its way when the sender loses the database. Splose takes
 * no idempotency key, so that can still book twice; then it must be reported,
 * never imported as a second session or left unsaid.
 *
 * Real Postgres, the real splose-api.js, a fake Splose on 127.0.0.1. Synthetic people only.
 */

const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createFakeSplose } = require('./fixtures/fake-splose');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const splose = createFakeSplose();
let S, api, user, agent, spies;
const START = '2026-09-08T01:00:00.000Z', END = '2026-09-08T02:00:00.000Z';
const LATER = '2026-09-08T04:00:00.000Z', LATER_END = '2026-09-08T05:00:00.000Z';
const POST = 'POST /appointments', PASSWORD = 'SyntheticPass1';

beforeAll(async () => {
  process.env.SPLOSE_BASE_URL = await splose.start();   // before splose-api is loaded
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
  app.use('/', require('../../auth')); app.use('/', require('../../splose-sync-routes'));
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
});
afterEach(() => spies.forEach(s => s.mockRestore()));
afterAll(async () => { await splose.stop(); await closePool(); });

const q = (sql, p) => db.pool.query(sql, p);
async function book(extra = {}) {
  const { rows: [e] } = await q(
    `INSERT INTO events (user_id, title, start_time, end_time, event_type, status, client_id, client_name, created_by_source, custom_metadata)
     VALUES ($1, 'Synthetic session', $2, $3, 'therapy', 'confirmed', $4, 'Kim Synthetic', 'app', $5) RETURNING *`,
    [user.id, START, END, extra.report ? null : '41', JSON.stringify(extra.report ? { booking: { group: 'report', kind: 'fca-report', clientId: '41', clientName: 'Kim Synthetic' } } : {})]);
  return e;
}
const enqueue = (eventId, action, payload = {}) => S.enqueueChange(db, { userId: user.id, eventId, action, payload });
const queueCreate = (eventId, extra = {}) => enqueue(eventId, 'create', { start: START, end: END, patientId: 41, serviceId: 5, ...extra });
const publisher = (over = {}) => S.createPublisher({ db, sploseApi: { ...api, ...over }, gapMs: 0, sleep: async () => {}, settleMs: 0 });
const publish = (over) => publisher(over).publish(user.id);
const liveRow = async (id) => (await q(`SELECT * FROM splose_sync_queue WHERE event_id = $1 AND status IN ('pending','publishing','failed')`, [id])).rows[0] || null;
const sploseIdOf = async (id) => (await q(`SELECT splose_id FROM events WHERE id = $1`, [id])).rows[0].splose_id;
const alerts = async () => (await q(`SELECT * FROM splose_change_alerts ORDER BY detected_at`)).rows;
const times = (a) => [new Date(a.start).toISOString(), new Date(a.end).toISOString()];
const restart = async () => { await q(`UPDATE splose_sync_queue SET updated_at = NOW() - interval '11 minutes' WHERE status = 'publishing'`); return S.recoverInterrupted(db); };
const gate = () => { let open, reached; const opened = new Promise(r => { open = r; }), at = new Promise(r => { reached = r; }); return { open, reached, opened, at }; };

/** The first worker is past its last check, loses the database (so its lock), and its request arrives over ten minutes late. */
async function frozen() {
  const g = gate();
  const done = publish({ createAppointment: async (d) => { g.reached(); await g.opened; return api.createAppointment(d); } });
  await g.at;
  await q(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'idle in transaction'`);
  await new Promise(r => setTimeout(r, 100));
  await restart();
  return { go: async () => { g.open(); await done; } };
}
/** The watcher as server.js runs it, with Splose → portal on automatic. */
const watch = () => {
  const B = require('../../sync-backfill').createBackfill({ db, sploseApi: api, draftSync: S, outlookApi: {}, getToken: async () => null, practitionerFor: async () => '88167' });
  return S.createWatcher({ db, sploseApi: api, now: () => new Date('2026-09-07T00:00:00Z'), recentHours: 1e6,
    decideAlert: async (a) => (a.kind === 'created' ? 'auto' : 'keep'), autoApply: (a, u) => B.autoImport(u, a.sploseAppointmentId) }).run();
};
const sessions = async () => (await q(`SELECT id FROM events WHERE is_deleted IS NOT TRUE`)).rows.length;

describe('two workers sending the same new booking', () => {
  async function tie(order) {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen();
    if (order === 'the frozen one lands last') { await publish(); await first.go(); }
    else {                                            // the second has already looked, and found nothing
      const g = gate();
      const second = publish({ createAppointment: async (d) => { g.reached(); await g.opened; return api.createAppointment(d); } });
      await g.at; await first.go(); g.open(); await second;
    }
    return ev;
  }

  test('a frozen one waking after the other has looked, before it sends: it is still two — reported, with which is extra', async () => {
    const ev = await tie('the frozen one lands first');
    expect(splose.live()).toHaveLength(2);            // the limit: Splose cannot be asked to refuse the second
    const kept = await sploseIdOf(ev.id), extra = splose.live().map(a => String(a.id)).find(id => id !== kept);
    expect(await alerts()).toEqual([expect.objectContaining({ kind: 'created', user_id: user.id, event_id: ev.id, splose_appointment_id: extra,
      details: expect.objectContaining({ duplicateOf: kept }) })]);
    expect(await liveRow(ev.id)).toBeNull();
  });

  test('a frozen one waking after the other has finished: the same', async () => {
    const ev = await tie('the frozen one lands last');
    expect(splose.live()).toHaveLength(2);
    const kept = await sploseIdOf(ev.id);
    expect(kept).toBe('7001');
    expect(await alerts()).toEqual([expect.objectContaining({ splose_appointment_id: '7002', details: expect.objectContaining({ duplicateOf: kept }) })]);
  });

  test.each(['the frozen one lands first', 'the frozen one lands last'])('the extra one never becomes a second session here, so it is not billed (%s)', async (order) => {
    await tie(order);
    await watch(); await watch();
    expect(await sessions()).toBe(1);
    const [a] = await alerts();
    expect((await agent.post(`/api/splose-sync/alerts/${a.id}/ack`).send({ verdict: 'valid' })).status).toBe(409);
    expect((await agent.post(`/api/splose-sync/alerts/${a.id}/ack`).send({ verdict: 'invalid' })).status).toBe(200);
    await watch();
    expect(await sessions()).toBe(1);
    expect((await alerts()).filter(x => !x.acknowledged_at)).toEqual([]);
  });

  test('the frozen one’s process dies with its answer unread: the watcher asks, and does not import it as a second session', async () => {
    const ev = await book(); await queueCreate(ev.id);
    await publish();
    splose.add({ start: START, end: END, patientId: 41 });   // what the dead worker's request left behind
    await watch();
    expect(await sessions()).toBe(1);
    expect((await alerts()).filter(a => !a.acknowledged_at)).toHaveLength(1);
    expect(await sploseIdOf(ev.id)).toBe('7001');
  });

  test('woken before the other has looked: one booking', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const first = await frozen(); await first.go();
    await publish();
    expect(splose.live()).toHaveLength(1);
    expect(await sploseIdOf(ev.id)).toBe('7001'); expect(await alerts()).toEqual([]);
  });

  test('ten workers at once on one waiting booking: one booking', async () => {
    const ev = await book(); await queueCreate(ev.id);
    await Promise.all(Array.from({ length: 10 }, () => publish()));
    expect(splose.state.posts).toBe(1); expect(await alerts()).toEqual([]);
    expect(await sploseIdOf(ev.id)).toBe('7001');
  });
});

describe('dropped by a person after an unclear answer', () => {
  const lost = async (how = 'save+drop') => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, how); await publish();
    return { ev, row: await liveRow(ev.id) };
  };
  const discard = (row) => agent.delete(`/api/splose-sync/pending/${row.id}`);

  test('the list says so beforehand, and the answer says so afterwards', async () => {
    const { row } = await lost();
    expect((await agent.get('/api/splose-sync/pending')).body.changes[0]).toMatchObject({ maybeInSplose: true });
    const r = await discard(row);
    expect(r.status).toBe(200); expect(r.body.warning).toMatch(/may already be in Splose/i);
  });

  test('a booking never sent, or clearly refused, gets no such warning', async () => {
    const { row } = await lost({ status: 422 });
    expect((await agent.get('/api/splose-sync/pending')).body.changes[0]).toMatchObject({ maybeInSplose: false });
    expect((await discard(row)).body.warning).toBeUndefined();
  });

  test('queued again after a discard: the one already in Splose is taken, not booked twice', async () => {
    const { ev, row } = await lost(); await discard(row);
    await queueCreate(ev.id);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1); expect(await sploseIdOf(ev.id)).toBe('7001');
  });

  test('queued again at a new time after a discard: the one in Splose is moved', async () => {
    const { ev, row } = await lost(); await discard(row);
    await queueCreate(ev.id, { start: LATER, end: LATER_END });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1); expect(times(splose.state.appointments[0])).toEqual([LATER, LATER_END]);
  });

  test('discarded twice over, then queued: still remembered', async () => {
    const { ev, row } = await lost(); await discard(row);
    await queueCreate(ev.id); await discard(await liveRow(ev.id));
    await queueCreate(ev.id); await publish();
    expect(splose.state.appointments).toHaveLength(1);
  });

  test('ignored, then un-ignored: taken, not booked twice', async () => {
    const { ev, row } = await lost();
    expect((await agent.post(`/api/splose-sync/pending/${row.id}/ignore`)).body.warning).toMatch(/may already be in Splose/i);
    expect((await agent.post(`/api/splose-sync/ignored/${ev.id}/undo`)).status).toBe(200);
    await publish();
    expect(splose.state.appointments).toHaveLength(1); expect(await sploseIdOf(ev.id)).toBe('7001');
  });

  test('discarded and left: the watcher links the one in Splose back to the booking', async () => {
    const { ev, row } = await lost(); await discard(row);
    await watch();
    expect(await sploseIdOf(ev.id)).toBe('7001'); expect(await sessions()).toBe(1);
  });

  test('discarded, then cancelled here: Splose still has it (the limit of discarding), and the watcher brings it back into view', async () => {
    const { ev, row } = await lost(); await discard(row);
    await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [ev.id]);
    await watch();
    expect(splose.live()).toHaveLength(1);
    expect((await alerts()).map(x => [x.kind, x.splose_appointment_id])).toEqual([['created', '7001']]);
  });

  test('a cancelled-then-rebooked booking is not held up by an old, settled discard', async () => {
    const { ev, row } = await lost(); await discard(row);
    await queueCreate(ev.id); await publish();
    await enqueue(ev.id, 'cancel'); await publish();
    await q(`UPDATE events SET splose_id = NULL WHERE id = $1`, [ev.id]);
    await queueCreate(ev.id);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.live()).toHaveLength(1); expect(await sploseIdOf(ev.id)).toBe('7002');
  });

  test('discarding while it is being sent is refused', async () => {
    const ev = await book(); await queueCreate(ev.id);
    const g = gate(); splose.onNext(POST, { wait: g.opened });
    const seen = splose.seen(POST), going = publish(); await seen;
    const row = await liveRow(ev.id);
    expect((await discard(row)).status).toBe(404);
    g.open(); await going;
    expect(await sploseIdOf(ev.id)).toBe('7001');
  });

  test('changed by someone in Splose before the portal looks: nothing is sent, a person decides', async () => {
    const { ev } = await lost();
    Object.assign(splose.state.appointments[0], { start: LATER, end: LATER_END });
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(splose.state.appointments).toHaveLength(1);
    expect((await liveRow(ev.id)).error).toMatch(/may already have/i);
  });
});

describe('a report copy whose answer was unclear', () => {
  const copy = (id, action = 'create', extra = {}) => enqueue(id, action, { target: 'activity', group: 'report', bookingKind: 'fca-report', patientId: 41, serviceId: 5001, start: START, end: END, ...extra });
  const lostCopy = async () => { const ev = await book({ report: true }); await copy(ev.id); splose.onNext(POST, 'save+drop'); await publish(); expect(splose.state.appointments).toHaveLength(1); return ev; };
  const heldId = async (id) => ((await q(`SELECT custom_metadata->'sploseActivities'->'41'->>'id' AS n FROM events WHERE id = $1`, [id])).rows[0].n);

  test('sent again: taken, not booked twice', async () => {
    const ev = await lostCopy();
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1); expect(await heldId(ev.id)).toBe('7001');
  });
  test('moved first: the one in Splose is moved', async () => {
    const ev = await lostCopy(); await copy(ev.id, 'update', { start: LATER, end: LATER_END });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1); expect(times(splose.state.appointments[0])).toEqual([LATER, LATER_END]);
  });
  test('removed first: the one in Splose is not forgotten — a person is asked, by its number', async () => {
    const ev = await lostCopy(); await copy(ev.id, 'cancel');
    expect(await publish()).toMatchObject({ failed: 1 });
    expect((await liveRow(ev.id)).error).toMatch(/7001/); expect(splose.state.cancels).toBe(0);
  });
  test('removed first, and it never arrived: nothing to cancel', async () => {
    const ev = await book({ report: true }); await copy(ev.id);
    splose.onNext(POST, 'save+drop'); await publish(); splose.state.appointments.length = 0;
    await copy(ev.id, 'cancel');
    expect(await publish()).toMatchObject({ failed: 0 }); expect(splose.state.cancels).toBe(0);
  });
  test('two in Splose look the same: nothing is sent, a person decides', async () => {
    const ev = await lostCopy(); splose.add({ start: START, end: END, patientId: 41, serviceId: 5001 });
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(splose.state.posts).toBe(1); expect((await liveRow(ev.id)).error).toMatch(/may already have/i);
  });
  test('Splose cannot be read in full: nothing is sent', async () => {
    await lostCopy(); splose.state.truncated = true;
    expect(await publish()).toMatchObject({ failed: 1 }); expect(splose.state.posts).toBe(1);
  }, 60000);   // the real client pages until it gives up
  test('discarded, then queued again: taken, not booked twice', async () => {
    const ev = await lostCopy(); await agent.delete(`/api/splose-sync/pending/${(await liveRow(ev.id)).id}`);
    await copy(ev.id); await publish();
    expect(splose.state.appointments).toHaveLength(1); expect(await heldId(ev.id)).toBe('7001');
  });
});

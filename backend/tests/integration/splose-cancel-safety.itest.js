'use strict';

/**
 * A cancellation must never reach an appointment it was not made for.
 *
 * When a create gets no answer the portal has no Splose number for it, only
 * the client and time it asked for. Another booking can hold the same client
 * and time: one rebooked in the portal, or one made by hand in Splose. So a
 * likeness is enough to ask a person, never enough to cancel. The same goes
 * for removing a session here because "its" appointment is gone from Splose.
 *
 * Real Postgres, the real splose-api.js, a fake Splose on 127.0.0.1.
 * Synthetic people only; every wait is a gate the test opens.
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
const LATER = '2026-09-08T04:00:00.000Z';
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
  app.use('/', require('../../auth')); app.use('/', require('../../splose-sync-routes')); app.use('/', require('../../routes'));
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
});
afterEach(() => { spies.forEach(s => s.mockRestore()); });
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
const gate = () => { let open, reached; const opened = new Promise(r => { open = r; }), at = new Promise(r => { reached = r; }); return { open, reached, opened, at }; };
const sessions = async () => (await q(`SELECT id FROM events WHERE is_deleted IS NOT TRUE AND LOWER(COALESCE(status,'')) <> 'cancelled'`)).rows.length;

const backfill = () => require('../../sync-backfill').createBackfill({ db, sploseApi: api, draftSync: S, outlookApi: {}, getToken: async () => null, practitionerFor: async () => '88167', now: () => new Date('2026-09-07T00:00:00Z') });
/** The watcher as server.js runs it, with Splose → portal on automatic. */
const watch = ({ auto = true } = {}) => S.createWatcher({ db, sploseApi: api, now: () => new Date('2026-09-07T00:00:00Z'), recentHours: 1e6,
  decideAlert: async (a) => (auto && a.kind === 'created' ? 'auto' : 'keep'), autoApply: (a, u) => backfill().autoImport(u, a.sploseAppointmentId) }).run();
const cancelInSplose = (id) => { splose.state.appointments.find(a => String(a.id) === id).appointmentPatients.forEach(p => { p.status = 'Cancelled'; }); };
const linked = async () => { const ev = await book(); await queueCreate(ev.id); await publish(); await q(`UPDATE events SET last_synced_to_splose = NOW() - interval '1 day'`); return ev; };
const yes = (a) => agent.post(`/api/splose-sync/alerts/${a.id}/ack`).send({ verdict: 'valid' });
const cancelHere = async (id) => { const r = await require('../../event-cancel').cancelEvent({ ev: await eventOf(id), actorId: user.id, body: { reasonId: 66 } }); expect(r.status).toBe(200); };
const TIMEOUT = async () => { throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }); };
/** Sent, no answer; `landed`: Splose saved it all the same. */
async function lost({ landed = false } = {}) {
  const ev = await book(); await queueCreate(ev.id);
  if (landed) { splose.onNext(POST, 'save+drop'); await publish(); } else await publish({ createAppointment: TIMEOUT });
  expect(splose.live()).toHaveLength(landed ? 1 : 0);
  return ev;
}
const only = async (ev, over) => publisher(over).publish(user.id, { queueIds: [(await liveRow(ev.id)).id] });
const liveIds = () => splose.live().map(a => String(a.id));
const hoursLater = (h) => new Date(Date.now() + h * 3600000).toISOString();

describe('cancelled here after its answer was lost', () => {
  test('booked again for the same time, that answer lost too: the new appointment stands and is the new booking’s', async () => {
    const a = await lost(); await cancelHere(a.id);
    const b = await book(); await queueCreate(b.id);
    splose.onNext(POST, 'save+drop'); await only(b);
    expect(liveIds()).toEqual(['7001']);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.cancels).toBe(0); expect(liveIds()).toEqual(['7001']);
    expect(await eventOf(b.id)).toMatchObject({ splose_id: '7001', status: 'confirmed' });
    expect((await eventOf(a.id)).splose_id).toBeNull();
    expect([await liveRow(a.id), await liveRow(b.id)]).toEqual([null, null]);
  });
  test('the same, with the settings the portal runs with and Sync pressed twice', async () => {
    const a = await lost(); await cancelHere(a.id);
    const b = await book(); await queueCreate(b.id); splose.onNext(POST, 'save+drop');
    await publish({}, { settleMs: undefined }); await publish({}, { settleMs: undefined });
    expect(splose.state.cancels).toBe(0); expect(liveIds()).toEqual(['7001']);
    expect((await eventOf(b.id)).splose_id).toBe('7001');
  });
  test('only the cancellation is sent while the new booking still waits: nobody is told to cancel the new one', async () => {
    const a = await lost(); await cancelHere(a.id);
    const b = await book(); await queueCreate(b.id); splose.onNext(POST, 'save+drop'); await only(b);
    expect(await only(a)).toMatchObject({ failed: 1 });
    expect(splose.state.cancels).toBe(0); expect(liveIds()).toEqual(['7001']);
    const { error } = await liveRow(a.id);
    expect(error).toMatch(/another booking/i); expect(error).not.toMatch(/7001/);
  });
  test('booked by hand in Splose hours later: left alone, and the cancellation is finished', async () => {
    const a = await lost(); await cancelHere(a.id);
    splose.add({ start: START, end: END, patientId: 41, createdAt: hoursLater(5) });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.cancels).toBe(0); expect(liveIds()).toEqual(['7001']); expect(await liveRow(a.id)).toBeNull();
  });
  test.each([['the lost one landed', true], ['staff booked it by hand in Splose moments later', false]])('%s: they look the same, so a person is asked and nothing is cancelled', async (_n, landed) => {
    const a = await lost({ landed }); await cancelHere(a.id);
    if (!landed) splose.add({ start: START, end: END, patientId: 41 });
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(splose.state.cancels).toBe(0); expect(liveIds()).toEqual(['7001']);
    expect(await liveRow(a.id)).toMatchObject({ action: 'cancel', status: 'failed', error: expect.stringMatching(/7001.*cancel it in Splose/i) });
    cancelInSplose('7001');                                     // the person does
    expect(await publish()).toMatchObject({ failed: 0 }); expect(await liveRow(a.id)).toBeNull();
  });
  test('the person is told without pressing Sync, and warned if they discard the cancellation', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id);
    const auto = S.createAutoSync({ db, publisher: publisher(), minGapMs: 0 }); await auto._fire(user.id); auto.stop();
    await watch({ auto: false });
    const [al] = await openAlerts();
    expect(al).toMatchObject({ kind: 'created', splose_appointment_id: '7001', details: expect.objectContaining({ cancelledHere: true }) });
    expect((await yes(al)).status).toBe(409); expect(await sessions()).toBe(0);
    expect((await agent.get('/api/splose-sync/pending')).body.changes[0]).toMatchObject({ action: 'cancel', maybeInSplose: true });
    expect((await agent.delete(`/api/splose-sync/pending/${(await liveRow(a.id)).id}`)).body.warning).toMatch(/may already be in Splose/);
  });
  test('Splose cannot be read in full: not called finished', async () => {
    const a = await lost(); await cancelHere(a.id); splose.state.truncated = true;
    expect(await publish()).toMatchObject({ failed: 1 }); expect(await liveRow(a.id)).toMatchObject({ action: 'cancel' });
  }, 60000);
  test('a report copy: the same rule', async () => {
    const ev = await book({ report: true });
    const copy = (action) => enqueue(ev.id, action, { target: 'activity', group: 'report', bookingKind: 'fca-report', patientId: 41, serviceId: 5001, start: START, end: END });
    await copy('create'); await publish({ createAppointment: TIMEOUT }); await copy('cancel');
    splose.add({ start: START, end: END, patientId: 41, serviceId: 5001 });     // by hand
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(splose.state.cancels).toBe(0); expect((await liveRow(ev.id)).error).toMatch(/7001/);
  });
  test('a booking whose number is known is still cancelled in Splose', async () => {
    const ev = await linked(); splose.add({ start: START, end: END, patientId: 41 });
    await cancelHere(ev.id); expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.cancels).toBe(1); expect(liveIds()).toEqual(['7002']);
  });
});

test('sending a lost booking again does not take over one made by hand hours later, nor book beside it', async () => {
  const ev = await lost();
  splose.add({ start: START, end: END, patientId: 41, createdAt: hoursLater(5) });
  expect(await publish()).toMatchObject({ failed: 1 });
  expect(splose.state.posts).toBe(0); expect((await eventOf(ev.id)).splose_id).toBeNull();
  expect((await liveRow(ev.id)).error).toMatch(/may already have/i);
});

describe('a session is not removed while Splose still holds an appointment for it', () => {
  test('booked again in Splose, and answered while a queued move is being sent: the session and its move are kept', async () => {
    const ev = await linked(); await enqueue(ev.id, 'update', { start: START, end: LATER });
    cancelInSplose('7001'); splose.add({ start: START, end: END, patientId: 41 }); await watch({ auto: false });
    const again = (await openAlerts()).find(a => a.kind === 'created');
    const g = gate();
    const done = publish({ getAppointment: async (id) => { const a = await api.getAppointment(id); g.reached(); await g.opened; return a; } });
    await g.at; expect((await yes(again)).body).toMatchObject({ applied: { rebooked: true } }); g.open();
    expect(await done).toMatchObject({ failed: 1 });
    expect(await eventOf(ev.id)).toMatchObject({ splose_id: '7002', is_deleted: false }); expect(await sessions()).toBe(1);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(new Date(splose.live()[0].end).toISOString()).toBe(LATER);
  });

  const twins = async () => {
    const ev = await linked(); splose.add({ start: START, end: END, patientId: 41 }); await watch({ auto: false });
    const [tw] = await openAlerts(); expect(tw.details.duplicateOf).toBe('7001');
    expect((await agent.post(`/api/splose-sync/alerts/${tw.id}/ack`).send({ verdict: 'invalid' })).status).toBe(200);
    cancelInSplose('7001');                                     // the wrong one of the two
    return ev;
  };
  test('booked twice and the wrong one cancelled in Splose: the session follows the one left', async () => {
    const ev = await twins(); await watch({ auto: false });
    const [c] = await openAlerts(); expect(c.kind).toBe('cancelled');
    expect((await yes(c)).body).toMatchObject({ ok: true, applied: { rebooked: true } });
    expect(await sessions()).toBe(1); expect((await eventOf(ev.id)).splose_id).toBe('7002');
    await watch({ auto: false }); expect(await openAlerts()).toEqual([]);
    // Cancelled there as well: then it does go.
    cancelInSplose('7002'); await watch({ auto: false });
    expect((await yes((await openAlerts())[0])).status).toBe(200); expect(await sessions()).toBe(0);
  });
  test('the same with a move queued: Sync does not remove the session; the answer keeps the move', async () => {
    const ev = await twins(); await enqueue(ev.id, 'update', { start: START, end: LATER });
    expect(await publish()).toMatchObject({ failed: 1 }); expect(await sessions()).toBe(1);
    await watch({ auto: false }); await yes((await openAlerts()).find(a => a.kind === 'cancelled'));
    expect((await eventOf(ev.id)).splose_id).toBe('7002');
    expect(await publish()).toMatchObject({ failed: 0 }); expect(new Date(splose.live()[0].end).toISOString()).toBe(LATER);
  });
  test('Splose cannot be read when that is answered: nothing changes and the question stays', async () => {
    const ev = await twins(); await watch({ auto: false }); const [c] = await openAlerts();
    splose.onNext('GET /appointments/:id', { status: 500 });
    expect((await yes(c)).status).toBe(503);
    expect(await eventOf(ev.id)).toMatchObject({ splose_id: '7001', is_deleted: false }); expect(await openAlerts()).toHaveLength(1);
  });
  test('a question about an old number cannot remove a session that has moved on to another', async () => {
    const ev = await linked(); cancelInSplose('7001'); await watch({ auto: false }); const [c] = await openAlerts();
    splose.add({ start: START, end: END, patientId: 41 }); await q(`UPDATE events SET splose_id = '7002' WHERE id = $1`, [ev.id]);
    await enqueue(ev.id, 'update', { start: START, end: LATER });
    await yes(c); expect(await sessions()).toBe(1); expect(await liveRow(ev.id)).toMatchObject({ status: 'pending' });
  });
  test('a plain cancellation in Splose still removes it, answered or found while sending', async () => {
    const ev = await linked(); cancelInSplose('7001'); await watch({ auto: false });
    await yes((await openAlerts())[0]); expect((await eventOf(ev.id)).is_deleted).toBe(true);
    const two = await linked(); await enqueue(two.id, 'update', { start: START, end: LATER }); cancelInSplose('7002');
    expect(await publish()).toMatchObject({ failed: 0 }); expect((await eventOf(two.id)).is_deleted).toBe(true);
  });
  test('an extra appointment that has become the session’s own is no longer called an extra', async () => {
    const ev = await linked(); splose.add({ start: START, end: END, patientId: 41 });
    await q(`INSERT INTO splose_change_alerts (user_id, event_id, splose_appointment_id, kind, fingerprint, details) VALUES ($1, $2, '7002', 'created', 'duplicate', $3)`,
      [user.id, ev.id, JSON.stringify({ duplicateOf: '7001', start: START, end: END, patientId: '41' })]);
    cancelInSplose('7001');
    expect((await yes((await openAlerts())[0])).body).toMatchObject({ applied: { rebooked: true } });
    await q(`UPDATE events SET last_synced_to_splose = NOW() - interval '1 day'`); await watch({ auto: false });
    expect(await openAlerts()).toEqual([]);
  });
  test('“yes” to one that has been cancelled in Splose since: refused, nothing linked', async () => {
    const ev = await lost({ landed: true }); await watch({ auto: false }); const [a] = await openAlerts();
    cancelInSplose('7001');
    expect((await yes(a)).status).toBe(409); expect((await eventOf(ev.id)).splose_id).toBeNull();
  });
});

// ── Second review (28 Dec 2026) ─────────────────────────────────────────────
const reinstate = async (id) => (await require('../../event-cancel').reinstateEvent({ ev: await eventOf(id), actorId: user.id })).body;
const discard = async (id) => expect((await agent.delete(`/api/splose-sync/pending/${(await liveRow(id)).id}`)).status).toBeLessThan(300);
const shown = async () => (await agent.get('/api/splose-sync/alerts')).body.alerts;

describe('a session cancelled here after a lost answer, then brought back', () => {
  test('nothing goes on telling staff to cancel its appointment, and it takes that one up', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); await watch({ auto: false });
    expect((await shown()).map(x => x.details.cancelledHere)).toEqual([true]);
    await reinstate(a.id);
    expect(await liveRow(a.id)).toMatchObject({ action: 'create', status: 'pending', error: null });
    expect(await shown()).toEqual([]);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect((await eventOf(a.id)).splose_id).toBe('7001'); expect(liveIds()).toEqual(['7001']); expect(await shown()).toEqual([]);
  });
  test('cancelled again: the question is back', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); await watch({ auto: false });
    await reinstate(a.id); await cancelHere(a.id);
    expect((await shown()).map(x => [x.sploseAppointmentId, x.details.cancelledHere])).toEqual([['7001', true]]);
  });
  test('brought back and not sent: the same question now offers to link it, and “yes” does', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); await watch({ auto: false });
    await reinstate(a.id); await discard(a.id);
    const [x] = await shown(); expect(x.details.cancelledHere).toBeUndefined();
    expect((await yes(x)).status).toBe(200); expect((await eventOf(a.id)).splose_id).toBe('7001'); expect(await sessions()).toBe(1);
  });
  test('the person had already cancelled it in Splose, before the check: it is booked again, once', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); cancelInSplose('7001'); await reinstate(a.id);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(liveIds()).toEqual(['7002']); expect((await eventOf(a.id)).splose_id).toBe('7002');
  });
  test('the same after the check had finished', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); cancelInSplose('7001');
    expect(await publish()).toMatchObject({ failed: 0 }); expect(await liveRow(a.id)).toBeNull();
    expect((await reinstate(a.id)).splose).toBe('rebook_queued');
    expect((await liveRow(a.id)).payload).toMatchObject({ serviceId: 5, patientId: 41 });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(liveIds()).toEqual(['7002']); expect((await eventOf(a.id)).splose_id).toBe('7002');
  });
  test('it never arrived: booked once', async () => {
    const a = await lost(); await cancelHere(a.id); expect(await publish()).toMatchObject({ failed: 0 });
    await reinstate(a.id); expect(await publish()).toMatchObject({ failed: 0 }); expect(liveIds()).toHaveLength(1);
  });
  test('a cancellation of a known appointment that a person dropped: it still stands, so it is not booked twice', async () => {
    const a = await linked(); await cancelHere(a.id); await discard(a.id);
    await reinstate(a.id); await publish();
    expect(liveIds()).toEqual(['7001']); expect((await eventOf(a.id)).splose_id).toBe('7001');
  });
});

describe('what Splose has belongs to another booking here', () => {
  const landsFor = async (b) => { splose.onNext(POST, 'save+drop'); await only(b); };
  const notPointedAt = async (a) => { const { error } = await liveRow(a.id); expect(error).toMatch(/another booking/i); expect(error).not.toMatch(/7001/); expect(error.length).toBeLessThanOrEqual(200); };
  test('cancelled after the other was booked: neither message nor alert says to cancel it', async () => {
    const a = await lost(); await discard(a.id);
    const b = await book(); await queueCreate(b.id); await landsFor(b);
    await cancelHere(a.id); await only(a); await notPointedAt(a);
    await watch({ auto: false }); expect((await shown()).filter(x => x.details.cancelledHere)).toEqual([]);
    await only(b); expect((await eventOf(b.id)).splose_id).toBe('7001');
    expect(await publish()).toMatchObject({ failed: 0 }); expect(liveIds()).toEqual(['7001']);
  });
  test('a report copy, or one set to be ignored, or one whose change was dropped', async () => {
    const a = await lost(); await cancelHere(a.id);
    const r = await book({ report: true });
    await enqueue(r.id, 'create', { target: 'activity', group: 'report', bookingKind: 'fca-report', patientId: 41, serviceId: 5001, start: LATER, end: '2026-09-08T05:00:00.000Z' });
    await landsFor(r); await only(a); await notPointedAt(a);
  });
  test.each(['ignore', 'discard'])('its change was set to %s', async (how) => {
    const a = await lost(); await cancelHere(a.id);
    const b = await book(); await queueCreate(b.id); await landsFor(b);
    if (how === 'discard') await discard(b.id); else expect((await agent.post(`/api/splose-sync/pending/${(await liveRow(b.id)).id}/ignore`)).status).toBe(200);
    await only(a); await notPointedAt(a);
  });
});

describe('an extra appointment and a session Splose cancelled', () => {
  const extra = async () => {
    const ev = await linked(); splose.add({ start: START, end: END, patientId: 41 }); await watch({ auto: false });
    const [x] = await openAlerts(); await agent.post(`/api/splose-sync/alerts/${x.id}/ack`).send({ verdict: 'invalid' });
    return ev;
  };
  test('the extra was cancelled long ago: a queued move does not get stuck on it', async () => {
    const ev = await extra(); cancelInSplose('7002'); await enqueue(ev.id, 'update', { start: START, end: LATER }); cancelInSplose('7001');
    expect(await publish()).toMatchObject({ failed: 0 }); expect(await liveRow(ev.id)).toBeNull(); expect((await eventOf(ev.id)).is_deleted).toBe(true);
  });
  test('the extra still stands: the session is kept, and the message names it', async () => {
    const ev = await extra(); await enqueue(ev.id, 'update', { start: START, end: LATER }); cancelInSplose('7001');
    expect(await publish()).toMatchObject({ failed: 1 }); expect((await liveRow(ev.id)).error).toMatch(/7002/);
    expect((await liveRow(ev.id)).error.length).toBeLessThanOrEqual(200); expect((await eventOf(ev.id)).is_deleted).not.toBe(true);
  });
  test('Splose cannot be read about the extra: the session is kept and tried again', async () => {
    const ev = await extra(); await enqueue(ev.id, 'update', { start: START, end: LATER }); cancelInSplose('7001');
    const broken = { getAppointment: async (id) => { if (String(id) === '7002') return TIMEOUT(); return api.getAppointment(id); } };
    expect(await publish(broken)).toMatchObject({ failed: 1 }); expect((await liveRow(ev.id)).error).toMatch(/could not be read/); expect((await eventOf(ev.id)).is_deleted).not.toBe(true);
  });
  test('cancelled here too, then the old question answered “yes”: the other one is not taken over, nor cancelled', async () => {
    const ev = await extra(); cancelInSplose('7001'); await watch({ auto: false });
    const c = (await openAlerts()).find(x => x.kind === 'cancelled'); await cancelHere(ev.id);
    expect((await yes(c)).status).toBe(200); await publish();
    expect(splose.state.cancels).toBe(0); expect(liveIds()).toEqual(['7002']);
    expect(await eventOf(ev.id)).toMatchObject({ splose_id: '7001', status: 'cancelled' }); expect((await eventOf(ev.id)).is_deleted).not.toBe(true);
  });
});

// ── Recheck of the second review ────────────────────────────────────────────
describe('brought back: booked once, never silently left, and old questions cannot undo it', () => {
  const autoSync = async () => { const s = S.createAutoSync({ db, publisher: publisher(), minGapMs: 0 }); await s._fire(user.id); s.stop(); };
  test.each(['Sync', 'on its own'])('the check had finished, then staff booked it by hand: a person is asked, not booked twice (%s)', async (how) => {
    const a = await lost(); await cancelHere(a.id); await publish(); expect(await liveRow(a.id)).toBeNull();
    splose.add({ start: START, end: END, patientId: 41, createdAt: hoursLater(5) }); await reinstate(a.id);
    if (how === 'Sync') await publish(); else await autoSync();
    expect(liveIds()).toHaveLength(1); expect((await liveRow(a.id)).error).toMatch(/link it or discard/);
  });
  test('with automatic sending on it goes by itself, though the question had been asked before', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); await watch({ auto: false }); await reinstate(a.id);
    await autoSync(); expect((await eventOf(a.id)).splose_id).toBe('7001'); expect(liveIds()).toEqual(['7001']);
  });
  test('cancelled in Splose and the waiting cancellation dropped: booked again, once', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); cancelInSplose('7001'); await discard(a.id); await reinstate(a.id);
    expect(await publish()).toMatchObject({ failed: 0 }); expect(liveIds()).toEqual(['7002']);
  });
  test('“yes” to the old “cancelled in Splose” question, even one already open on screen, does not remove it', async () => {
    const a = await linked(); cancelInSplose('7001'); await watch({ auto: false }); const [c] = await openAlerts();
    await cancelHere(a.id); await publish(); expect((await reinstate(a.id)).splose).toBe('rebook_queued');
    expect(await shown()).toEqual([]);
    await q(`UPDATE splose_change_alerts SET acknowledged_at = NULL WHERE id = $1`, [c.id]);   // answered at the same moment
    await yes(c); expect((await eventOf(a.id)).is_deleted).not.toBe(true); expect(await liveRow(a.id)).not.toBeNull();
    await publish(); expect(liveIds()).toEqual(['7002']);
  });
  test('sent again, answer lost, then that one cancelled in Splose: not booked again without asking', async () => {
    const a = await lost(); await cancelHere(a.id); await reinstate(a.id);
    splose.onNext(POST, 'save+drop'); await publish(); expect(liveIds()).toEqual(['7001']);
    cancelInSplose('7001'); expect(await publish()).toMatchObject({ failed: 1 }); expect(liveIds()).toEqual([]);
  });
  test('a dropped cancellation, then moved while cancelled: still not booked twice', async () => {
    const a = await linked(); await cancelHere(a.id); await discard(a.id);
    await enqueue(a.id, 'update', { start: START, end: LATER }); await publish(); await reinstate(a.id); await publish();
    expect(liveIds()).toEqual(['7001']);
  });
  test('no question is left about one that is cancelled in Splose or that the portal is cancelling', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); await watch({ auto: false });
    cancelInSplose('7001'); await publish(); await reinstate(a.id); await publish(); await watch({ auto: false });
    expect(await shown()).toEqual([]); expect(liveIds()).toEqual(['7002']);
  });
  test('linked again, then deleted here: no order to cancel what the portal cancels itself', async () => {
    const a = await lost({ landed: true }); await cancelHere(a.id); await publish(); await watch({ auto: false }); await reinstate(a.id); await publish();
    await enqueue(a.id, 'cancel', { start: START, end: END }); await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [a.id]);
    expect(await shown()).toEqual([]); await publish(); expect(liveIds()).toEqual([]); expect(await shown()).toEqual([]);
  });
  test('an old “moved in Splose” question cannot move a session that has gone on to another appointment', async () => {
    const a = await linked();
    const { rows: [m] } = await q(`INSERT INTO splose_change_alerts (user_id, event_id, splose_appointment_id, kind, fingerprint, details)
      VALUES ($1, $2, '6999', 'moved', 'synthetic', $3) RETURNING *`, [user.id, a.id, JSON.stringify({ to: { start: LATER, end: '2026-09-08T05:00:00.000Z' } })]);
    const before = (await eventOf(a.id)).start_time; await yes(m); expect((await eventOf(a.id)).start_time).toEqual(before);
  });
});

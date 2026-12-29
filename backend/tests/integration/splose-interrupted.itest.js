'use strict';

/**
 * A Splose change interrupted while it is being sent. The queue row used to
 * stay 'publishing' for ever: never sent, never shown as waiting, and it
 * blocked every later edit to that booking. Sending it again could book the
 * client twice, because Splose may have saved it before the answer was lost.
 *
 * Real Postgres, real SIGKILL, the real splose-api.js, and a fake Splose on
 * 127.0.0.1 (fixtures/fake-splose.js). Synthetic people only.
 */

const path = require('path');
const { fork } = require('child_process');
const { createFakeSplose } = require('./fixtures/fake-splose');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const splose = createFakeSplose();
let S, api, user, spies;

const START = '2026-09-08T01:00:00.000Z', END = '2026-09-08T02:00:00.000Z';
const LATER = '2026-09-08T04:00:00.000Z', LATER_END = '2026-09-08T05:00:00.000Z';
const POST = 'POST /appointments';

beforeAll(async () => {
  process.env.SPLOSE_BASE_URL = await splose.start();   // before splose-api is loaded
  api = require('../../splose-api');
  S = require('../../splose-draft-sync');
});
beforeEach(async () => {
  await truncateAll();
  splose.reset(); api.setApiKey(null); api.setApiKey('synthetic-key'); // empties its caches
  process.env.ENABLE_SPLOSE_WRITE = 'true';
  spies = ['log', 'warn', 'error'].map(m => jest.spyOn(console, m).mockImplementation(() => {}));
  user = await seedUser({ name: 'Synthetic Therapist' });
  await db.pool.query(`INSERT INTO therapist_profiles (user_id, display_name, splose_practitioner_id) VALUES ($1, 'Synthetic Therapist', '88167')`, [user.id]);
});
afterEach(() => spies.forEach(s => s.mockRestore()));
afterAll(async () => { await splose.stop(); await closePool(); });

async function book({ start = START, end = END, sploseId = null } = {}) {
  const { rows: [e] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, event_type, status, client_id, client_name, created_by_source, splose_id)
     VALUES ($1, 'Synthetic session', $2, $3, 'therapy', 'confirmed', '41', 'Kim Synthetic', 'app', $4) RETURNING *`, [user.id, start, end, sploseId]);
  return e;
}
const enqueue = (eventId, action, payload = {}) => S.enqueueChange(db, { userId: user.id, eventId, action, payload });
const queueCreate = (eventId, extra = {}) => enqueue(eventId, 'create', { start: START, end: END, patientId: 41, serviceId: 5, ...extra });
const move = (eventId, start = LATER, end = LATER_END) => enqueue(eventId, 'update', { start, end });
const publisher = () => S.createPublisher({ db, sploseApi: api, gapMs: 0, sleep: async () => {}, settleMs: 0 });
const publish = () => publisher().publish(user.id);
const rowsOf = async (eventId) => (await db.pool.query(`SELECT * FROM splose_sync_queue WHERE event_id = $1 ORDER BY created_at, id`, [eventId])).rows;
const liveRow = async (eventId) => (await rowsOf(eventId)).find(r => ['pending', 'publishing', 'failed'].includes(r.status)) || null;
const sploseIdOf = async (eventId) => (await db.pool.query(`SELECT splose_id FROM events WHERE id = $1`, [eventId])).rows[0].splose_id;
const age = (minutes = 11) => db.pool.query(`UPDATE splose_sync_queue SET updated_at = NOW() - make_interval(mins => $1) WHERE status = 'publishing'`, [minutes]);
const times = (a) => [new Date(a.start).toISOString(), new Date(a.end).toISOString()];

/** Publish in another process, SIGKILL it once Splose has the request, then let enough time "pass". */
async function killDuring(key, how) {
  splose.onNext(key, how);
  const seen = splose.seen(key);
  const child = fork(path.join(__dirname, 'fixtures', 'splose-publish-child.js'), [], { env: { ...process.env, PUBLISH_USER: user.id }, silent: true });
  let err = ''; child.stderr.on('data', d => { err += d; });
  const ended = new Promise(r => child.once('exit', (code, signal) => r(signal || code)));
  const first = await Promise.race([seen.then(() => 'seen'), ended]);
  if (first !== 'seen') throw new Error(`child ended early (${first}): ${err}`);
  child.kill('SIGKILL');
  expect(await ended).toBe('SIGKILL');
  // The database notices the dead connection, and lets its send lock go, a moment later.
  for (let i = 0; i < 100; i++) {
    if (!(await db.pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`)).rows.length) break;
    await new Promise(r => setTimeout(r, 20));
  }
}
const restart = async () => { await age(); return S.recoverInterrupted(db); };

describe('the process is killed while sending', () => {
  test.each([
    ['before the booking was sent', 'GET /locations', 'hang', 0],
    ['before Splose saved it', POST, 'hang', 0],
    ['after Splose saved it', POST, 'save+hang', 1],
  ])('a new booking, killed %s: shown again, then in Splose exactly once', async (_n, key, how, inSplose) => {
    const ev = await book(); await queueCreate(ev.id);
    await killDuring(key, how);
    expect(splose.state.appointments).toHaveLength(inSplose);
    expect((await liveRow(ev.id)).status).toBe('publishing');

    expect(await restart()).toEqual({ recovered: 1, waiting: 0 });
    expect(await liveRow(ev.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/interrupted/i) });
    expect(splose.state.appointments).toHaveLength(inSplose); // recovery itself never writes to Splose

    expect(await publish()).toMatchObject({ total: 1, failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
    expect(await sploseIdOf(ev.id)).toBe('7001');
    expect(await liveRow(ev.id)).toBeNull();
  });

  test('a move, killed after Splose saved it: finished without a second write', async () => {
    const appt = splose.add({ start: START, end: END, patientId: 41 });
    const ev = await book({ sploseId: String(appt.id) }); await move(ev.id);
    await killDuring('PUT /appointments/:id', 'save+hang');
    await restart();
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.puts).toBe(1);
    expect(times(splose.state.appointments[0])).toEqual([LATER, LATER_END]);
    expect(await liveRow(ev.id)).toBeNull();
  });

  test('a cancellation, killed after Splose saved it: finished without a second write', async () => {
    const appt = splose.add({ start: START, end: END, patientId: 41 });
    const ev = await book({ sploseId: String(appt.id) }); await enqueue(ev.id, 'cancel');
    await killDuring('POST /appointments/:id/cancellation', 'save+hang');
    await restart();
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.cancels).toBe(1);
    expect(await liveRow(ev.id)).toBeNull();
  });
});

describe('Splose saved it but the answer was lost', () => {
  test.each(['save+drop', 'save+502'])('%s: sending again adopts it, never books twice', async (how) => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, how);
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
    expect(splose.state.posts).toBe(1);
    expect(await sploseIdOf(ev.id)).toBe('7001');
  });

  test('moved in the portal before it is sent again: the one Splose already has is moved', async () => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, 'save+drop'); await publish();
    await move(ev.id);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
    expect(times(splose.state.appointments[0])).toEqual([LATER, LATER_END]);
  });

  test('cancelled in the portal before it is sent again: the one Splose has is not forgotten — a person is asked, by its number', async () => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, 'save+drop'); await publish();
    await enqueue(ev.id, 'cancel');
    expect(await publish()).toMatchObject({ failed: 1 });
    expect((await liveRow(ev.id)).error).toMatch(/7001/); expect(splose.state.cancels).toBe(0);
    expect(splose.state.appointments).toHaveLength(1);
  });

  test('the watcher linked it first: sending again changes nothing', async () => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, 'save+drop'); await publish();
    await db.pool.query(`UPDATE events SET splose_id = '7001' WHERE id = $1`, [ev.id]);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
  });

  const unsure = [
    ['two appointments match', () => splose.add({ start: START, end: END, patientId: 41 })],
    ['the match is for another service', () => { splose.state.appointments[0].serviceId = 9; }],
    ['it was moved inside Splose', () => { Object.assign(splose.state.appointments[0], { start: LATER, end: LATER_END }); }],
    ['it was cancelled inside Splose', () => { splose.state.appointments[0].appointmentPatients[0].status = 'Cancelled'; }],
    ['Splose could not be read in full', () => { splose.state.truncated = true; }],
  ];
  test.each(unsure)('%s: nothing is sent and it is left for a person', async (_n, change) => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, 'save+drop'); await publish();
    change();
    const before = JSON.stringify(splose.state.appointments);
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(splose.state.posts).toBe(1);
    expect(JSON.stringify(splose.state.appointments)).toBe(before);
    expect(await liveRow(ev.id)).toMatchObject({ status: 'failed', action: 'create' });
  }, 60000);

  test('imported as a separate portal booking: left for a person, not booked again', async () => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, 'save+drop'); await publish();
    await book({ sploseId: '7001' });
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(splose.state.appointments).toHaveLength(1);
  });

  test('cancelled in Splose by the person: the waiting cancellation finishes, and the booking takes no number it was never told', async () => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, 'save+drop'); await publish();
    await enqueue(ev.id, 'cancel'); await publish();
    splose.state.appointments[0].appointmentPatients[0].status = 'Cancelled';
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(await sploseIdOf(ev.id)).toBeNull(); expect(await liveRow(ev.id)).toBeNull();
  });

  test('Splose saved it but the portal could not record that: nothing is half-recorded or sent twice', async () => {
    const ev = await book(); await queueCreate(ev.id);
    let release; splose.onNext(POST, { wait: new Promise(r => { release = r; }) });
    const seen = splose.seen(POST), run = publish();
    await seen;
    await book({ sploseId: '7001' });              // imported meanwhile: linking now breaks a unique rule
    release();
    expect(await run).toMatchObject({ failed: 1 });
    expect(await liveRow(ev.id)).toMatchObject({ status: 'failed' });
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(splose.state.appointments).toHaveLength(1);
  });

  test('a clear refusal is not "maybe sent": it can be retried or dropped as before', async () => {
    const ev = await book(); await queueCreate(ev.id);
    splose.onNext(POST, { status: 422 });
    expect(await publish()).toMatchObject({ failed: 1 });
    expect(await enqueue(ev.id, 'cancel')).toBeNull();   // never reached Splose: dropped
    expect(await liveRow(ev.id)).toBeNull();
  });
});

describe('edits made while a change is being sent', () => {
  async function during(ev, key, edit) {
    let release; const wait = new Promise(r => { release = r; });
    splose.onNext(key, { wait });
    const seen = splose.seen(key), run = publish();
    await seen;
    await edit();
    release();
    return run;
  }

  test('a move is kept and sent next', async () => {
    const ev = await book(); await queueCreate(ev.id);
    await during(ev, POST, () => move(ev.id));
    expect(await liveRow(ev.id)).toMatchObject({ status: 'pending', action: 'update', attempts: 0 });
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
    expect(times(splose.state.appointments[0])).toEqual([LATER, LATER_END]);
  });

  test('two moves then a cancellation: the cancellation wins', async () => {
    const ev = await book(); await queueCreate(ev.id);
    await during(ev, POST, async () => { await move(ev.id); await move(ev.id, START, END); await enqueue(ev.id, 'cancel'); });
    expect(await liveRow(ev.id)).toMatchObject({ action: 'cancel' });
    await publish();
    expect(splose.live()).toHaveLength(0);
  });

  test('a move made after a killed send is not lost, and lands on the one appointment', async () => {
    const ev = await book(); await queueCreate(ev.id);
    await killDuring(POST, 'save+hang');
    await move(ev.id);
    await restart();
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
    expect(times(splose.state.appointments[0])).toEqual([LATER, LATER_END]);
  });

  test('edits racing sends, 12 times over: never lost, never a second appointment', async () => {
    for (let n = 0; n < 12; n++) {
      const ev = await book(); await queueCreate(ev.id);
      const at = (h) => `2026-09-08T${String(h).padStart(2, '0')}:30:00.000Z`;
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const edits = (async () => { for (let h = 3; h < 8; h++) { await wait(n); await move(ev.id, at(h), at(h + 1)); } })();
      await Promise.all([publish(), publish(), edits]);
      await publish(); await publish();
      expect(await liveRow(ev.id)).toBeNull();
      expect(times(splose.state.appointments.find(a => String(a.id) === String(n + 7001)))).toEqual([at(7), at(8)]);
      expect(splose.state.appointments).toHaveLength(n + 1);
      await db.pool.query(`UPDATE events SET start_time = start_time - interval '40 days' WHERE id = $1`, [ev.id]);
    }
  }, 60000);

  test('an edit to a later row of a run already under way is what gets sent', async () => {
    const first = await book(), second = await book({ start: LATER, end: LATER_END });
    await queueCreate(first.id); await queueCreate(second.id, { start: LATER, end: LATER_END });
    const NEW = '2026-09-08T06:00:00.000Z', NEW_END = '2026-09-08T07:00:00.000Z';
    await during(first, POST, () => move(second.id, NEW, NEW_END));
    expect(splose.state.appointments.map(times)).toEqual([[START, END], [NEW, NEW_END]]);
  });
});

describe('more than one worker', () => {
  test('two instances publishing one queue together send it once', async () => {
    const ev = await book(); await queueCreate(ev.id);
    await Promise.all([publish(), publish()]);
    expect(splose.state.posts).toBe(1);
    expect(await sploseIdOf(ev.id)).toBe('7001');
  });

  test('a send still under way is not taken for a dead one; two recoveries together act once', async () => {
    const ev = await book(); await queueCreate(ev.id);
    await killDuring(POST, 'hang');
    expect(await S.recoverInterrupted(db)).toEqual({ recovered: 0, waiting: 0 });
    await age();
    const both = await Promise.all([S.recoverInterrupted(db), S.recoverInterrupted(db)]);
    expect(both.reduce((n, r) => n + r.recovered, 0)).toBe(1);
  });

  test('a worker frozen past the limit that then succeeds: linked, and sending again books nothing', async () => {
    const ev = await book(); await queueCreate(ev.id);
    let release; splose.onNext(POST, { wait: new Promise(r => { release = r; }) });
    const seen = splose.seen(POST), slow = publish();
    await seen;
    // Holding the send lock it cannot be overtaken; it is once its database connection has gone too.
    expect(await restart()).toEqual({ recovered: 0, waiting: 1 });
    await db.pool.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'idle in transaction'`);
    await new Promise(r => setTimeout(r, 100));
    expect(await restart()).toEqual({ recovered: 1, waiting: 0 });
    release(); await slow;
    expect(await sploseIdOf(ev.id)).toBe('7001');
    expect((await liveRow(ev.id)).status).toBe('failed'); // recovery owns the row now
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
    expect(await liveRow(ev.id)).toBeNull();
  });

  test('a worker that lost its row before sending does not send', async () => {
    const ev = await book(); await queueCreate(ev.id);
    let release; splose.onNext('GET /locations', { wait: new Promise(r => { release = r; }) });
    const seen = splose.seen('GET /locations'), slow = publish();
    await seen;
    await restart();
    release(); await slow;
    expect(splose.state.posts).toBe(0);
    expect(await publish()).toMatchObject({ failed: 0 });
    expect(splose.state.appointments).toHaveLength(1);
  });
});

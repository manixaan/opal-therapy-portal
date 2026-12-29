'use strict';

/**
 * RESTART REHEARSAL: the portal is stopped on purpose during a send to Splose
 * and during an overnight invoice-draft run. Nothing is lost, nothing doubled.
 *
 * Each job runs in its own node process, is SIGKILLed while frozen at an exact
 * point, and everything after that — the start-up recovery, the next Sync, the
 * next overnight tick — runs in further new processes that share nothing with
 * the dead one but the database. The queue holds more than the one booking (and
 * the night more than the one practice) so that what was finished before the
 * kill, and what was never reached, are checked as well.
 *
 * splose-interrupted and invoicing-nightly-retry cover the rules one by one.
 * Real Postgres; Splose is fixtures/fake-splose.js on 127.0.0.1; made-up people.
 */

const path = require('path');
const { spawn } = require('child_process');
const { createFakeSplose } = require('./fixtures/fake-splose');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const S = require('../../splose-draft-sync');
const RJ = require('../../billing/run-jobs');
const DR = require('../../billing/day-route');
const Profiles = require('../../billing/billing-profiles');

jest.setTimeout(60000);

const splose = createFakeSplose();
const APP = 'restart-kill-child';
const children = new Set();
let baseUrl;

beforeAll(async () => { baseUrl = await splose.start(); });
beforeEach(async () => { await truncateAll(); splose.reset(); });
afterEach(() => { for (const c of children) c.kill('SIGKILL'); });
afterAll(async () => { await splose.stop(); await closePool(); });

/** A new portal process doing one job. `next()` is the next thing it says; `ended` how it finished. */
function start(job, env = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'restart-kill-child.js')], {
    env: { ...process.env, SPLOSE_BASE_URL: baseUrl, SPLOSE_API_KEY: 'synthetic-key', ENABLE_SPLOSE_WRITE: 'true', PGAPPNAME: APP, JOB: job, KILL_AT: '', ...env },
    stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  let err = '', out = '';
  child.stderr.on('data', d => { err += d; });
  const ended = new Promise(r => child.once('close', (code, signal) => { children.delete(child); r(signal || code); }));
  const said = new Promise((resolve, reject) => {
    child.stdio[3].on('data', d => { out += d; if (out.includes('\n')) resolve(JSON.parse(out.split('\n')[0])); });
    ended.then(how => reject(new Error(`the ${job} process ended early (${how}): ${err}`)));
  });
  said.catch(() => {});
  return { child, said, ended };
}

/** A new process that does the job to the end. */
async function life(job, env) {
  const p = start(job, env);
  const { done } = await p.said;
  expect(await p.ended).toBe(0);
  return done;
}

/** SIGKILL, and wait until Postgres has seen the process go (it then lets its locks go and undoes what was not committed). */
async function kill(p) {
  expect(p.child.exitCode).toBeNull();
  p.child.kill('SIGKILL');
  expect(await p.ended).toBe('SIGKILL');
  for (let i = 0; i < 200; i++) {
    const { rows: [r] } = await db.pool.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1`, [APP]);
    if (!r.n) return;
    await new Promise(res => setTimeout(res, 25));
  }
  throw new Error('the killed process still holds a database connection');
}

// ── A send to Splose ─────────────────────────────────────────────────────────

describe('killed during a send to Splose', () => {
  // Three bookings, sent in this order; the kill always lands on the second. The
  // third is the same client later that day, the likeliest one to be mistaken for it.
  const BOOKINGS = [['first', 41, 1], ['second', 42, 3], ['third', 42, 6]];
  const at = (h) => `2026-09-08T0${h}:00:00.000Z`;
  let user, events;

  beforeEach(async () => {
    user = await seedUser({ name: 'Synthetic Therapist' });
    await db.pool.query(`INSERT INTO therapist_profiles (user_id, display_name, splose_practitioner_id) VALUES ($1, 'Synthetic Therapist', '88167')`, [user.id]);
    events = {};
    for (const [name, patientId, h] of BOOKINGS) {
      const { rows: [e] } = await db.pool.query(
        `INSERT INTO events (user_id, title, start_time, end_time, event_type, status, client_id, client_name, created_by_source)
         VALUES ($1, 'Synthetic session', $2, $3, 'therapy', 'confirmed', $4, 'Kim Synthetic', 'app') RETURNING id`, [user.id, at(h), at(h + 1), String(patientId)]);
      events[name] = e.id;
      await S.enqueueChange(db, { userId: user.id, eventId: e.id, action: 'create',
        payload: { start: at(h), end: at(h + 1), patientId, serviceId: 5, caseId: 300, note: name } });
    }
  });

  const rowOf = async (name) => (await db.pool.query(`SELECT * FROM splose_sync_queue WHERE event_id = $1`, [events[name]])).rows[0];
  const linkOf = async (name) => (await db.pool.query(`SELECT splose_id FROM events WHERE id = $1`, [events[name]])).rows[0].splose_id;
  const inSplose = (h) => splose.state.appointments.filter(a => new Date(a.start).toISOString() === at(h));
  const count = () => BOOKINGS.map(([, , h]) => inSplose(h).length);
  /** Eleven minutes go by: every time written so far, here and in Splose, is that much older. */
  async function elevenMinutesPass() {
    const back = (iso) => new Date(new Date(iso).getTime() - 11 * 60000).toISOString();
    for (const a of splose.state.appointments) a.createdAt = back(a.createdAt);
    for (const r of (await db.pool.query(`SELECT id, payload FROM splose_sync_queue`)).rows) {
      if (r.payload._sends) r.payload._sends.forEach(s => { s.at = back(s.at); });
      await db.pool.query(`UPDATE splose_sync_queue SET payload = $2::jsonb, updated_at = updated_at - interval '11 minutes' WHERE id = $1`, [r.id, JSON.stringify(r.payload)]);
    }
  }
  const send = (env) => life('send', { JOB_USER: user.id, ...env });

  test.each([
    ['before the request leaves', 'leaving', 0],
    ['after Splose saved it, before the answer', 'unanswered', 1],
    ['after the answer, before anything is saved here', 'answered', 1],
    ['after the answer, before that save is committed', 'saving', 1],
  ])('%s', async (_name, point, saved) => {
    const p = start('send', { JOB_USER: user.id, KILL_AT: point, KILL_ROW: 'second' });
    if (point === 'unanswered') {
      // Splose saves the second booking and never answers.
      const key = 'POST /appointments';
      await Promise.race([splose.seen(key), p.ended]);
      splose.onNext(key, 'save+hang');
      await Promise.race([splose.seen(key), p.ended]);
    } else expect(await p.said).toMatchObject({ at: point });
    await kill(p);

    // The moment after: the first is finished, the second in doubt, the third untouched.
    expect(count()).toEqual([1, saved, 0]);
    expect((await rowOf('first')).status).toBe('done');
    expect(await rowOf('second')).toMatchObject({ status: 'publishing', payload: { _sends: [expect.objectContaining({ start: at(3) })] } });
    expect(await linkOf('second')).toBeNull();
    expect((await rowOf('third')).status).toBe('pending');

    // The portal is back within ten minutes and somebody presses Sync: only the third goes.
    expect(await life('recover')).toEqual({ recovered: 0, waiting: 0 });
    expect(await send()).toEqual({ total: 1, failed: 0, errors: [] });
    expect(count()).toEqual([1, saved, 1]);

    // Later, the check made at start and every five minutes hands the second to a person. It sends nothing.
    await elevenMinutesPass();
    expect(await life('recover')).toEqual({ recovered: 1, waiting: 0 });
    const waiting = await S.listPending(db, user.id); // what the review list shows
    expect(waiting).toEqual([expect.objectContaining({ event_id: events.second, status: 'failed', error: expect.stringMatching(/interrupted/i) })]);
    expect(S.autoPublishable(waiting)).toEqual([]);   // and automatic sync leaves it to them
    expect(count()).toEqual([1, saved, 1]);

    // They press Sync.
    expect(await send()).toEqual({ total: 1, failed: 0, errors: [] });
    expect(count()).toEqual([1, 1, 1]);
    expect(splose.state.posts).toBe(3);               // one request each, over every process
    for (const [name, , h] of BOOKINGS) {
      expect(await linkOf(name)).toBe(String(inSplose(h)[0].id));
      expect((await rowOf(name)).status).toBe('done');
    }

    // Nothing is left to do, however often it is asked.
    expect(await life('recover')).toEqual({ recovered: 0, waiting: 0 });
    expect(await send()).toEqual({ total: 0, failed: 0, errors: [] });
    expect(count()).toEqual([1, 1, 1]);
  });
});

// ── The overnight drafts ─────────────────────────────────────────────────────

describe('killed during the overnight drafts', () => {
  // Wednesday 21:00 Perth of a week three weeks ago; ticks are 15 minutes apart.
  const MON = RJ.mondayOf(new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10));
  const day = n => new Date(Date.parse(`${MON}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const tick = n => ({ TICK_NOW: new Date(Date.parse(`${day(2)}T13:00:00Z`) + n * 15 * 60000).toISOString() });
  const MMM_VERSION = 'TEST-SYNTH-RESTART';

  beforeAll(async () => {
    await db.pool.query(`DELETE FROM mmm_datasets WHERE version = $1`, [MMM_VERSION]);
    await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
    const { rows: [ds] } = await db.pool.query(
      `INSERT INTO mmm_datasets (version, source, is_active) VALUES ($1, 'synthetic test square', TRUE) RETURNING id`, [MMM_VERSION]);
    const coords = Float64Array.from([102, -20, 102, -19, 103, -19, 103, -20, 102, -20]);
    await db.pool.query(
      `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords) VALUES ($1,1,0,102,-20,103,-19,$2)`,
      [ds.id, Buffer.from(coords.buffer)]);
  });
  afterAll(() => db.pool.query(`DELETE FROM mmm_datasets WHERE version = $1`, [MMM_VERSION]));

  /** One therapist, two clients, a session with each on Monday and on Tuesday. */
  async function seedPractice(name) {
    const org = await seedOrganisation(name);
    await db.pool.query(`INSERT INTO billing_settings (organisation_id) VALUES ($1) ON CONFLICT DO NOTHING`, [org.id]);
    const u = await seedUser({ role: 'therapist', organisation_id: org.id, name: `${name} Practitioner` });
    const schedule = {};
    for (const d of [day(0), day(1)]) { const wk = DR.weekKeyForDate(d); schedule[wk] = { ...schedule[wk], [DR.dayKeyForDate(d)]: 'home-1' }; }
    await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
      [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: 'Base, Zone MM1' }] }), JSON.stringify(schedule)]);
    for (const [id, who, ndis, hour] of [['k1', 'Kim Synthetic', '431793102', '01'], ['k2', 'Lee Synthetic', '431793103', '04']]) {
      await Profiles.upsertProfile(db.pool, org.id, id, null, {
        participantName: who, ndisNumber: ndis, managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
        payerName: 'Test Plan Manager', payerEmail: 'pm@pm.test', serviceAddress: `${who} home, Zone MM1`, dateOfBirth: '1980-01-01' });
      for (const d of [day(0), day(1)]) {
        await db.pool.query(
          `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
           VALUES ($1,$2,$3,$4,$5,'therapy','confirmed',$6,$2,$7,'{}')`,
          [u.id, who, `${d}T${hour}:00:00Z`, `${d}T${hour}:50:00Z`, `${who} home, Zone MM1`, id, org.id]);
      }
    }
    return org.id;
  }
  const invoicesOf = async org => (await db.pool.query(
    `SELECT id::text AS id, client_id, invoice_number, status, total FROM invoices WHERE organisation_id = $1 ORDER BY client_id, id`, [org])).rows;
  const linesOf = async org => (await db.pool.query(
    `SELECT i.client_id, l.component, l.service_date::text AS date, l.quantity::text AS quantity, l.amount::text AS amount
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.organisation_id = $1 AND l.line_status = 'ACTIVE' ORDER BY 1, 3, 2, 4, 5`, [org])).rows;
  const nightOf = async org => (await db.pool.query(
    `SELECT to_char(auto_drafts_last_date, 'YYYY-MM-DD') AS date, auto_drafts_last_at AS at, auto_drafts_last_error AS error FROM billing_settings WHERE organisation_id = $1`, [org])).rows[0];
  const locksHeld = async () => (await db.pool.query(
    `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`)).rows[0].n;

  test.each([
    ['midway: one client drafted, the next not yet', 'drafting', 0],
    ['every draft saved, the night not yet marked done', 'unrecorded', 2],
  ])('%s', async (_name, point, saved) => {
    const orgs = [await seedPractice('Practice A'), await seedPractice('Practice B')];
    const p = start('overnight', { ...tick(0), KILL_AT: point });
    const stopped = await p.said;
    expect(stopped.at).toBe(point);
    if (point === 'drafting') { expect(stopped.invoices).toBe(1); expect(stopped.lines).toBeGreaterThan(0); }
    await kill(p);
    const hit = stopped.org, other = orgs.find(o => o !== hit);
    expect(orgs).toContain(hit);

    // The moment after: the other practice's night is complete; this one has all of its drafts or none, and is still due.
    const finished = { invoices: await invoicesOf(other), lines: await linesOf(other), night: await nightOf(other) };
    expect(finished.invoices.map(i => i.client_id)).toEqual(['k1', 'k2']);
    expect(finished.lines.filter(l => l.component === 'SESSION')).toHaveLength(4);
    expect(finished.night).toMatchObject({ date: day(2), error: null });
    const before = await invoicesOf(hit);
    expect(before).toHaveLength(saved);
    expect(await nightOf(hit)).toMatchObject({ date: null, at: null });
    expect(await locksHeld()).toBe(0);

    // The restarted portal's next look, 15 minutes on: only the interrupted practice.
    expect(await life('overnight', tick(1))).toEqual([{ orgId: hit, from: day(0), to: day(2), ok: true }]);
    const after = await invoicesOf(hit);
    expect(after.map(i => [i.client_id, i.status, i.total])).toEqual(finished.invoices.map(i => [i.client_id, i.status, i.total]));
    if (saved) expect(after).toEqual(before);         // the same drafts, numbers and totals
    expect(await linesOf(hit)).toEqual(finished.lines); // what an uninterrupted night makes of the same calendar
    expect(await nightOf(hit)).toMatchObject({ date: day(2), error: null });

    // And the look after that does nothing, for either.
    expect(await life('overnight', tick(2))).toEqual([]);
    expect(await invoicesOf(hit)).toEqual(after);
    expect({ invoices: await invoicesOf(other), lines: await linesOf(other), night: await nightOf(other) }).toEqual(finished);
    expect(await locksHeld()).toBe(0);
  });
});

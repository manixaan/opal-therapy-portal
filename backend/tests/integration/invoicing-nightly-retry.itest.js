'use strict';

/**
 * Nightly invoice drafts survive a restart. The day used to be marked done
 * BEFORE the run, so a crash, a deploy or any failure lost that night's drafts.
 *
 *  - killed before the run, before its commit, or after it: the next tick the
 *    same night finishes the job, with no duplicate invoice or line
 *  - a failure is retried the same night; success runs once
 *  - two instances never run the same organisation at once
 *
 * Real Postgres, real SIGKILL, synthetic data; maps and Splose are faked.
 */

const path = require('path');
const { fork } = require('child_process');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const DR = require('../../billing/day-route');
const RJ = require('../../billing/run-jobs');
const Profiles = require('../../billing/billing-profiles');
require('./fixtures/nightly-drafts-child').installFakes();

// Wednesday 21:00 Perth of a week three weeks ago; ticks are 15 minutes apart.
const MON = RJ.mondayOf(new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10));
const day = n => new Date(Date.parse(`${MON}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const tickAt = n => new Date(Date.parse(`${day(2)}T13:00:00Z`) + n * 15 * 60000);

async function seedPractice(name) {
  const org = await seedOrganisation(name);
  await db.pool.query(`INSERT INTO billing_settings (organisation_id) VALUES ($1) ON CONFLICT DO NOTHING`, [org.id]);
  const u = await seedUser({ role: 'therapist', organisation_id: org.id, name: `${name} Practitioner` });
  const schedule = {};
  for (const d of [day(0), day(1)]) { const wk = DR.weekKeyForDate(d); schedule[wk] = { ...schedule[wk], [DR.dayKeyForDate(d)]: 'home-1' }; }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: 'Base, Zone MM1' }] }), JSON.stringify(schedule)]);
  await Profiles.upsertProfile(db.pool, org.id, 'k1', null, {
    participantName: 'Kim Synthetic', ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
    payerName: 'Test Plan Manager', payerEmail: 'pm@pm.test', serviceAddress: 'Kim home, Zone MM1', dateOfBirth: '1980-01-01' });
  for (const d of [day(0), day(1)]) {
    await db.pool.query(
      `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
       VALUES ($1,'Kim Synthetic',$2,$3,'Kim home, Zone MM1','therapy','confirmed','k1','Kim Synthetic',$4,'{}')`,
      [u.id, `${d}T01:00:00Z`, `${d}T02:00:00Z`, org.id]);
  }
  return org;
}

const settingsOf = async org => (await db.pool.query(
  `SELECT to_char(auto_drafts_last_date, 'YYYY-MM-DD') AS last_date, auto_drafts_last_at AS last_at, auto_drafts_last_error AS last_error
     FROM billing_settings WHERE organisation_id = $1`, [org.id])).rows[0];
const invoicesOf = async org => (await db.pool.query(`SELECT id::text AS id, total FROM invoices WHERE organisation_id = $1 ORDER BY id`, [org.id])).rows;
const linesOf = async org => (await db.pool.query(
  `SELECT l.component, l.service_date::text AS date, l.quantity::text AS quantity, l.amount::text AS amount
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
    WHERE i.organisation_id = $1 AND l.line_status = 'ACTIVE' ORDER BY 2, 1, 3, 4`, [org.id])).rows;
const locksHeld = async () => (await db.pool.query(
  `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`)).rows[0].n;
const ok = async () => ({ runId: null, summary: {} });

/** Start the nightly tick in its own process, SIGKILL it at `stage`, wait until Postgres has seen it go. */
async function killAt(stage, now) {
  const child = fork(path.join(__dirname, 'fixtures', 'nightly-drafts-child.js'), [], {
    env: { ...process.env, CRASH_AT: stage, TICK_NOW: now.toISOString(), PGAPPNAME: 'nightly-crash-child' }, silent: true });
  let err = '';
  child.stderr.on('data', d => { err += d; });
  await new Promise((resolve, reject) => {
    child.once('message', m => (m === stage ? resolve() : reject(new Error(`stopped at ${m}`))));
    child.once('exit', c => reject(new Error(`child exited early (${c}): ${err}`)));
  });
  const gone = new Promise(r => child.once('exit', (code, signal) => r(signal)));
  child.kill('SIGKILL');
  expect(await gone).toBe('SIGKILL');
  for (let i = 0; i < 100; i++) {
    const { rows: [r] } = await db.pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'nightly-crash-child'`);
    if (!r.n) return;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error('the killed process still holds a database connection');
}

let errorSpy;
beforeAll(async () => {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-NIGHTLY'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-NIGHTLY', 'synthetic test square', TRUE) RETURNING id`);
  const coords = Float64Array.from([102, -20, 102, -19, 103, -19, 103, -20, 102, -20]);
  await db.pool.query(
    `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords) VALUES ($1,1,0,102,-20,103,-19,$2)`,
    [ds.id, Buffer.from(coords.buffer)]);
});
beforeEach(async () => { await truncateAll(); errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => errorSpy.mockRestore());
afterAll(async () => { await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-NIGHTLY'`); await closePool(); });

describe('killed part-way through', () => {
  test.each([
    ['before-run', 0],
    ['before-commit', 0],
    ['after-commit', 1],
  ])('%s: the next tick the same night finishes it, once, with no duplicates', async (stage, savedBeforeKill) => {
    // What an uninterrupted night produces for the same calendar.
    const control = await seedPractice('Control');
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0) });
    const expected = await linesOf(control);
    expect(expected.length).toBeGreaterThan(0);

    const org = await seedPractice('Crashed');
    await killAt(stage, tickAt(0));
    const before = await invoicesOf(org);
    expect(before).toHaveLength(savedBeforeKill);
    expect((await settingsOf(org)).last_at).toBeNull();

    const retried = await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(1) });
    expect(retried).toEqual([{ orgId: org.id, from: day(0), to: day(2), ok: true }]);
    const after = await invoicesOf(org);
    expect(after).toHaveLength(1);
    if (savedBeforeKill) expect(after).toEqual(before); // the same draft, same total
    expect(await linesOf(org)).toEqual(expected);
    expect(await settingsOf(org)).toMatchObject({ last_date: day(2), last_error: null });

    expect(await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(2) })).toEqual([]); // done for the night
    expect(await locksHeld()).toBe(0);
  });
});

describe('a night that fails', () => {
  test('is tried again on the next tick, then runs once; the message clears', async () => {
    const org = await seedPractice('Flaky');
    let calls = 0;
    const run = async () => { calls++; if (calls < 3) throw new Error('synthetic failure'); return ok(); };
    for (const n of [0, 1]) {
      expect((await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(n), run }))[0]).toMatchObject({ ok: false });
      const s = await settingsOf(org);
      expect(s.last_error).toMatch(/could not finish/);
      expect(s.last_error).not.toMatch(/tomorrow|synthetic/);
    }
    expect((await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(2), run }))[0]).toMatchObject({ ok: true });
    expect((await settingsOf(org)).last_error).toBeNull();
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(3), run });
    expect(calls).toBe(3);
    expect(await locksHeld()).toBe(0);
  });

  test('does not stop another practice, and only the failed one is retried', async () => {
    const bad = await seedPractice('Bad'), good = await seedPractice('Good');
    const calls = [];
    const run = async o => { calls.push(o.orgId); if (o.orgId === bad.id && calls.filter(x => x === bad.id).length === 1) throw new Error('synthetic'); return ok(); };
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run });
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(1), run });
    expect(calls.filter(x => x === good.id)).toHaveLength(1);
    expect(calls.filter(x => x === bad.id)).toHaveLength(2);
  });

  test('drafts saved but the night not recorded: the retry changes nothing', async () => {
    const org = await seedPractice('Unrecorded');
    const flaky = { connect: () => db.pool.connect(), query: (sql, p) => (/auto_drafts_last_at = NOW\(\)/.test(sql)
      ? Promise.reject(new Error('synthetic connection loss')) : db.pool.query(sql, p)) };
    const run = o => require('../../billing/invoice-generation').runInvoicing({ ...o, pool: db.pool });
    expect((await RJ.autoDraftsTick({ pool: flaky, now: tickAt(0), run }))[0]).toMatchObject({ ok: false });
    const invoices = await invoicesOf(org), lines = await linesOf(org);
    expect(invoices).toHaveLength(1);
    expect((await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(1) }))[0]).toMatchObject({ ok: true });
    expect(await invoicesOf(org)).toEqual(invoices);
    expect(await linesOf(org)).toEqual(lines);
  });
});

describe('two instances', () => {
  test('ticking together: one runs, the other leaves it alone', async () => {
    await seedPractice('Shared');
    let calls = 0, release, started;
    const running = new Promise(r => { started = r; });
    const run = () => { calls++; started(); return new Promise(r => { release = () => r({ runId: null, summary: {} }); }); };
    const first = RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run });
    await running;
    const second = await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run: async () => { calls++; return ok(); } });
    expect(second).toEqual([]);
    release();
    expect(await first).toHaveLength(1);
    expect(calls).toBe(1);
  });

  test('one that looked before the other finished does not run it again', async () => {
    await seedPractice('Stale');
    let calls = 0;
    const run = async () => { calls++; return ok(); };
    let raced = false;
    // The other instance does the whole night between this one's look and its turn.
    const slow = { connect: () => db.pool.connect(), query: async (sql, p) => {
      const r = await db.pool.query(sql, p);
      if (!raced && /FROM billing_settings WHERE auto_drafts_enabled/.test(sql)) { raced = true; await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run }); }
      return r;
    } };
    expect(await RJ.autoDraftsTick({ pool: slow, now: tickAt(0), run })).toEqual([]);
    expect(calls).toBe(1);
    expect(await locksHeld()).toBe(0);
  });

  test('losing a database connection mid-run does not take the portal down or duplicate drafts', async () => {
    const org = await seedPractice('Dropped');
    const run = async (o) => {
      await db.pool.query(`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND pid <> pg_backend_pid()
                              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`);
      await new Promise(r => setTimeout(r, 100)); // let the drop reach this process
      return require('../../billing/invoice-generation').runInvoicing(o);
    };
    expect((await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run }))[0]).toMatchObject({ ok: true });
    expect(await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(1), run })).toEqual([]);
    expect(await invoicesOf(org)).toHaveLength(1);
    expect(await locksHeld()).toBe(0);
  });
});

describe('questions from the review', () => {
  // Same database, but only `max` connections and a short wait, like a busy portal.
  // pg hides the password from a spread; without it a server that asks for one refuses.
  const smallPool = (max) => { const { Pool } = require('pg'); const p = new Pool({ ...db.pool.options, password: db.pool.options.password, max, connectionTimeoutMillis: 300 }); p.on('error', () => {}); return p; };

  test('the lock is lost and another instance really runs beside it: one invoice, same lines', async () => {
    const control = await seedPractice('Control');
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0) });
    const expected = await linesOf(control);
    const org = await seedPractice('Two at once');
    // A practice's first ever run also creates its rate card, and two of those together
    // collide (one fails cleanly). An established practice has one: start from there.
    await require('../../billing/invoice-generation').runInvoicing({ pool: db.pool, orgId: org.id, userId: null, from: day(-7), to: day(-7), kind: 'NORMAL', now: tickAt(0) });
    let other;
    const run = async (o) => {
      await db.pool.query(`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND pid <> pg_backend_pid()
                              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`);
      await new Promise(r => setTimeout(r, 100)); // let the drop reach this process
      const Gen = require('../../billing/invoice-generation');
      other = RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run: Gen.runInvoicing });
      return Gen.runInvoicing(o);
    };
    expect((await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run }))[0]).toMatchObject({ ok: true });
    expect((await other)[0]).toMatchObject({ orgId: org.id, ok: true }); // it did run too
    expect(await invoicesOf(org)).toHaveLength(1);
    expect(await linesOf(org)).toEqual(expected);
    expect(await locksHeld()).toBe(0);
  });

  test('no spare connection: nothing hangs, the night is not marked done, and the next tick finishes it', async () => {
    const org = await seedPractice('Busy');
    const pool = smallPool(1); // the lock takes the only one
    try {
      expect(await RJ.autoDraftsTick({ pool, now: tickAt(0), run: ok })).toEqual([]);
      expect((await settingsOf(org)).last_at).toBeNull();
      expect(await locksHeld()).toBe(0);
      const hog = await pool.connect(); // not even one
      await expect(RJ.autoDraftsTick({ pool, now: tickAt(1), run: ok })).rejects.toThrow(/timeout/);
      hog.release();
      expect((await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(2) }))[0]).toMatchObject({ ok: true });
    } finally { await pool.end(); }
  });

  test('the older-items check fails after the night is marked done: the night stands, the item waits for the next night', async () => {
    const org = await seedPractice('Recheck');
    const { rows: [e] } = await db.pool.query(`SELECT id, user_id FROM events WHERE organisation_id = $1 LIMIT 1`, [org.id]);
    await db.pool.query(
      `INSERT INTO billing_issues (organisation_id, calendar_event_id, issue_type, severity, status, service_date, message, dedupe_key)
       VALUES ($1, $2, 'INVOICED_LINE_DIFFERS', 'WARNING', 'OPEN', $3, 'Synthetic', 'synthetic-recheck')`, [org.id, e.id, day(-7)]);
    const calls = [];
    const run = async (o) => { calls.push(o.from); if (calls.length === 2) throw new Error('synthetic'); return ok(); };
    expect((await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run }))[0]).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    expect((await settingsOf(org)).last_date).toBe(day(2));
    expect(await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(1), run })).toEqual([]);
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(96), run });
    expect(calls).toHaveLength(4); // the next night asks about it again
  });

  test('midnight: a run that starts before it is recorded for the night it started; a missed weekday is covered the next night', async () => {
    const org = await seedPractice('Midnight');
    const spans = [];
    const run = async (o) => { spans.push([o.from, o.to]); return ok(); };
    const failing = async () => { throw new Error('synthetic'); };
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(11), run: failing }); // 11:45 pm Wednesday
    expect(await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(12), run })).toEqual([]); // midnight: too late
    await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(96), run }); // Thursday 9 pm
    expect(spans).toEqual([[day(0), day(3)]]);
    expect((await settingsOf(org)).last_date).toBe(day(3));
  });

  describe('a missed Sunday is covered by the next night that works', () => {
    const at = n => new Date(Date.parse(`${day(n)}T13:00:00Z`));
    const fails = async () => { throw new Error('synthetic'); };
    const spans = []; const run = async (o) => { spans.push([o.from, o.to]); return ok(); };
    const tick = (n, how = run) => RJ.autoDraftsTick({ pool: db.pool, now: at(n), run: how });
    beforeEach(() => { spans.length = 0; });

    test('it failed until midnight', async () => {
      const org = await seedPractice('Sunday');
      await tick(5); await tick(6, fails);
      expect((await settingsOf(org)).last_error).toMatch(/tried again automatically/);
      await tick(7); await tick(8);
      expect(spans).toEqual([[day(0), day(5)], [day(0), day(7)], [day(7), day(8)]]);
      expect((await settingsOf(org)).last_error).toBeNull();
    });
    test('the portal was down, so nothing was even recorded; Monday failed too', async () => {
      await seedPractice('Down');
      await tick(5); await tick(7, fails); await tick(8);
      expect(spans).toEqual([[day(0), day(5)], [day(0), day(8)]]);
    });
    test('the very first night here was the Sunday that failed: left to a person, and said so', async () => {
      const org = await seedPractice('First');
      await tick(6, fails);
      expect((await settingsOf(org)).last_error).toMatch(/run last week, Monday to Sunday/);
      await tick(7); expect(spans).toEqual([[day(7), day(7)]]);
    });
    test('nothing was missed, or it never ran before: this week only', async () => {
      await seedPractice('Quiet');
      await tick(6); await tick(7);
      expect(spans).toEqual([[day(0), day(6)], [day(7), day(7)]]);
      await seedPractice('New'); spans.length = 0;
      await tick(9);
      expect(spans).toEqual([[day(7), day(9)], [day(7), day(9)]]);
    });
    test('for real: last week is drafted on Monday, once', async () => {
      const org = await seedPractice('Real');
      await db.pool.query(`UPDATE billing_settings SET auto_drafts_last_date = $2 WHERE organisation_id = $1`, [org.id, day(-1)]);
      expect((await RJ.autoDraftsTick({ pool: db.pool, now: at(7) }))[0]).toMatchObject({ ok: true });
      const lines = await linesOf(org);
      expect(lines.filter(l => l.component === 'SESSION').map(l => l.date)).toEqual([day(0), day(1)]);
      await RJ.autoDraftsTick({ pool: db.pool, now: at(8) });
      expect(await linesOf(org)).toEqual(lines);
    });
  });

  test('one practice with an unusable time zone does not stop the others', async () => {
    const bad = await seedPractice('Bad zone'), good = await seedPractice('Good zone');
    await db.pool.query(`UPDATE billing_settings SET timezone = 'Australia/Nowhere' WHERE organisation_id = $1`, [bad.id]);
    const done = await RJ.autoDraftsTick({ pool: db.pool, now: tickAt(0), run: ok });
    expect(done.map(d => d.orgId)).toEqual([good.id]);
  });
});

'use strict';

/**
 * Edits made while an invoicing run is in progress are kept. A run read the
 * calendar first and saved later without looking again, so an edit in between
 * — even one another run had already put on the draft — was replaced by the
 * older amount, unflagged and with nothing queued to correct it.
 *
 * The rule: what a run saves is true at the moment it saves. If anything it
 * read has changed it saves nothing and works it out again; if that keeps
 * happening it stops with a clear message. A person's own edit to a draft wins.
 *
 * Real Postgres, synthetic people, faked maps, no Splose.
 */

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const DR = require('../../billing/day-route');
const RJ = require('../../billing/run-jobs');
const Gen = require('../../billing/invoice-generation');
const Life = require('../../billing/invoice-lifecycle');
const Profiles = require('../../billing/billing-profiles');
const Maps = require('../../billing/maps-adapter');
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });

const MON = RJ.mondayOf(new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10));
const day = n => new Date(Date.parse(`${MON}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const q = (sql, p) => db.pool.query(sql, p);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let onRoute = null, routeCalls = 0;   // a maps lookup happens in the middle of the reading phase
Maps.setMapsProvider({
  async geocode(a) { const m = /Zone MM(\d)/.exec(a); return m ? { lng: 100.5 + 2 * Number(m[1]), lat: -19.5, precise: true, provider: 'test' } : null; },
  async route() { routeCalls++; const f = onRoute; onRoute = null; if (f) await f(); return { minutes: 10, km: 8, provider: 'test_routes' }; },
});

let org, user, ev, quiet, partWay;
async function session(n, hours = 1, extra = {}) {
  const { rows: [e] } = await q(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
     VALUES ($1,'Kim Synthetic',$2::timestamp,$2::timestamp + make_interval(hours => $3),'Kim home, Zone MM1',$5,'confirmed',$6,$7,$4,$8) RETURNING id`,
    [extra.user || user.id, `${day(n)} ${extra.at || '01:00'}:00`, hours, org.id, extra.type || 'therapy', extra.client || 'k1', extra.name || 'Kim Synthetic', JSON.stringify(extra.meta || {})]);
  return e.id;
}
async function profile(clientId, name) {
  await Profiles.upsertProfile(db.pool, org.id, clientId, null, { participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED',
    payerType: 'PLAN_MANAGER', payerName: 'Test Plan Manager', payerEmail: 'pm@pm.test', serviceAddress: 'Kim home, Zone MM1', dateOfBirth: '1980-01-01' });
}

beforeAll(async () => {
  await q(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-EDITS'`);
  await q(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await q(`INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-EDITS', 'synthetic test square', TRUE) RETURNING id`);
  await q(`INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords) VALUES ($1,1,0,102,-20,103,-19,$2)`,
    [ds.id, Buffer.from(Float64Array.from([102, -20, 102, -19, 103, -19, 103, -20, 102, -20]).buffer)]);
});
beforeEach(async () => {
  await truncateAll(); onRoute = null; routeCalls = 0;
  quiet = ['error', 'warn', 'log'].map(m => jest.spyOn(console, m).mockImplementation(() => {}));
  org = await seedOrganisation('Synthetic Practice');
  await q(`INSERT INTO billing_settings (organisation_id) VALUES ($1) ON CONFLICT DO NOTHING`, [org.id]);
  user = await seedUser({ role: 'therapist', organisation_id: org.id, name: 'Synthetic Practitioner' });
  const schedule = {};
  for (let n = 0; n < 5; n++) { const wk = DR.weekKeyForDate(day(n)); schedule[wk] = { ...schedule[wk], [DR.dayKeyForDate(day(n))]: 'home-1' }; }
  await q(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [user.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: 'Base, Zone MM1' }] }), JSON.stringify(schedule)]);
  await profile('k1', 'Kim Synthetic');
  ev = await session(0);
  await session(1);
});
afterEach(() => quiet.forEach(s => s.mockRestore()));
afterAll(async () => { await q(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-EDITS'`); await closePool(); });

const opts = (o = {}) => ({ pool: db.pool, orgId: org.id, userId: null, from: day(0), to: day(6), kind: 'NORMAL', ...o });
const run = o => Gen.runInvoicing(opts(o));
const lines = async () => (await q(
  `SELECT l.component, l.service_date::text AS date, l.client_id, l.quantity::text AS qty, l.unit_price::text AS price, l.amount::text AS amount, l.is_overridden
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.organisation_id = $1 AND l.line_status = 'ACTIVE' AND i.status <> 'VOID'
    ORDER BY 2, 1, 3, 4`, [org.id])).rows;
const sessionQty = async (id = ev) => (await q(
  `SELECT quantity::float AS n FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'SESSION' AND line_status = 'ACTIVE'`, [id])).rows.map(r => r.n);
const invoices = async () => (await q(`SELECT id, status, total::text AS total, is_stale, payer_name FROM invoices WHERE organisation_id = $1 ORDER BY created_at`, [org.id])).rows;
const sessionLine = async (id = ev) => (await q(`SELECT * FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'SESSION'`, [id])).rows[0];
const dirtyIds = async () => (await q(`SELECT event_id::text AS id FROM invoicing_dirty_events`)).rows.map(r => r.id);
const settle = () => RJ.dirtyTick({ pool: db.pool, now: new Date(Date.now() + 5000) });
const longer = (id = ev, hours = 2) => q(`UPDATE events SET end_time = start_time + make_interval(hours => $2), updated_at = NOW() WHERE id = $1`, [id, hours]);

/** The drafts are what a quiet run makes of the calendar as it is now, and their totals add up. */
async function expectTrue() {
  const now = await lines();
  await run();
  expect(await lines()).toEqual(now);
  const { rows } = await q(`SELECT i.total::text AS total, COALESCE(SUM(l.amount) FILTER (WHERE l.line_status = 'ACTIVE'), 0)::text AS sum
    FROM invoices i LEFT JOIN invoice_lines l ON l.invoice_id = i.id WHERE i.organisation_id = $1 GROUP BY i.id`, [org.id]);
  for (const r of rows) expect(Number(r.total)).toBeCloseTo(Number(r.sum), 2);
}

/** A pool whose transactions call `fn` once, just before the first statement matching `re`. */
function poolThat(re, fn, times = 1) {
  let left = times;
  return { query: (...a) => db.pool.query(...a), connect: async () => {
    const c = await db.pool.connect();
    return new Proxy(c, { get: (t, k) => {
      if (k === 'query') return async (sql, ...a) => { if (left > 0 && re.test(typeof sql === 'string' ? sql : sql.text)) { left--; await fn(); } return t.query(sql, ...a); };
      return typeof t[k] === 'function' ? t[k].bind(t) : t[k];
    } });
  } };
}

/** Run with `edit` landing at one point of it. */
const AT = {
  'while it is reading': async (edit) => { let hit = false; onRoute = async () => { hit = true; await edit(); }; await q(`DELETE FROM travel_route_facts`); await run(); expect(hit).toBe(true); },
  'after reading, before saving': (edit) => { let once = false; return run({ preparePhase: async () => { if (!once) { once = true; await edit(); } } }); },
  'while it waits for another run to finish saving': async (edit) => {
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN'); await c.query(`SELECT pg_advisory_xact_lock(hashtext('opal-invoicing:' || $1::text))`, [org.id]);
      const going = run();
      for (let i = 0; i < 200; i++) {
        if ((await q(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`)).rows.length) break;
        await sleep(10);
      }
      await edit();
      await c.query('COMMIT'); await going;
    } finally { c.release(); }
  },
  // An edit to a row the save is holding waits for it, then lands just after: the queue brings it in.
  'part-way through saving': async (edit) => {
    let landed = false, going;
    await run({ pool: poolThat(/UPDATE invoice_runs SET status = 'COMPLETED'/, async () => {
      going = Promise.resolve(edit()).then(() => { landed = true; });
      await Promise.race([going, sleep(300)]);
      partWay = landed ? 'landed' : 'waited';
    }) });
    await going;
    if (partWay === 'waited') await settle();
  },
};

describe.each(Object.keys(AT))('an edit %s', (when) => {
  test('a longer session is billed at its new length', async () => {
    await run(); await AT[when](() => longer());
    expect(await sessionQty()).toEqual([2]); await expectTrue();
  });
  test('the first draft is right too, not only later ones', async () => {
    await AT[when](() => longer());
    expect(await sessionQty()).toEqual([2]); await expectTrue();
  });
  test('a moved session is on its new day', async () => {
    await run(); await AT[when](() => q(`UPDATE events SET start_time = start_time + interval '2 days', end_time = end_time + interval '2 days' WHERE id = $1`, [ev]));
    expect((await lines()).filter(l => l.component === 'SESSION').map(l => l.date)).toEqual([day(1), day(2)]); await expectTrue();
  });
  test('a deleted session is not billed', async () => {
    await run(); await AT[when](() => q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [ev]));
    expect(await sessionQty()).toEqual([]); await expectTrue();
  });
  test('a new session is billed', async () => {
    let id; await run(); await AT[when](async () => { id = await session(2, 3); });
    expect(await sessionQty(id)).toEqual([3]); await expectTrue();
  });
});

describe('newer values another run has already saved', () => {
  test('are not put back to the older ones', async () => {
    await run();
    let newer;
    await AT['after reading, before saving'](async () => { await longer(); await settle(); newer = await lines(); });
    expect(newer.find(l => l.component === 'SESSION').qty).toBe('2.0000');
    expect(await lines()).toEqual(newer); await expectTrue();
  });
});

describe('everything else a run reads', () => {
  const nf2f = { group: 'nf2f', kind: 'emails', client: { id: 'k1', name: 'Kim Synthetic' }, clients: [{ id: 'k1', name: 'Kim Synthetic' }] };
  test.each([
    ['a client’s payer', () => Profiles.upsertProfile(db.pool, org.id, 'k1', null, { payerName: 'New Plan Manager' }), async () => expect((await invoices())[0].payer_name).toBe('New Plan Manager')],
    ['attendance', () => q(`INSERT INTO calendar_event_billing (event_id, organisation_id, attendance) VALUES ($1, $2, 'NOT_BILLABLE')`, [ev, org.id]), async () => expect(await sessionQty()).toEqual([])],
    ['the rates', () => q(`UPDATE billing_rate_rules SET session_hourly_rate = 100`), async () => expect((await sessionLine()).unit_price).toMatch(/^100/)],
    ['the billing settings', () => q(`UPDATE billing_settings SET session_description = 'Synthetic wording'`), async () => expect((await sessionLine()).description).toMatch(/Synthetic wording/)],
    ['the invoicing start date', () => q(`UPDATE billing_settings SET invoicing_starts_from = $1`, [day(1)]), async () => expect(await sessionQty()).toEqual([])],
    ['where the therapist works from', () => q(`UPDATE users SET work_location_schedule = '{}', default_work_location = NULL`), async () => {}],
    ['a drive time typed in by hand', () => q(`UPDATE travel_route_facts SET minutes = 25, provider = 'manual' WHERE TRUE`), async () => {}],
    ['a non-face-to-face block added', () => session(3, 1, { type: 'admin', meta: { booking: nf2f } }), async () => {}],
  ])('%s', async (_n, edit, check) => {
    await run();
    await AT['after reading, before saving'](edit);
    await check(); await expectTrue();
  });
});

describe('a person’s own edit to the draft wins', () => {
  const patch = { quantity: '5', reason: 'Synthetic' };
  const edit = async () => { const l = await sessionLine(); return Life.editLine({ pool: db.pool, orgId: org.id, userId: user.id, invoiceId: l.invoice_id, lineId: l.id, patch }); };

  test.each(Object.keys(AT).filter(k => k !== 'part-way through saving'))('typed %s', async (when) => {
    await run(); await AT[when](edit);
    expect(await sessionLine()).toMatchObject({ quantity: '5.0000', is_overridden: true }); await expectTrue();
  });

  test('typed at the very moment the run is writing that line', async () => {
    await run(); await longer();
    let typed;
    await run({ pool: poolThat(/UPDATE invoice_lines SET travel_allocation_id/, async () => { typed = edit(); await Promise.race([typed, sleep(300)]); }) });
    await typed;
    expect(await sessionLine()).toMatchObject({ quantity: '5.0000', is_overridden: true }); await expectTrue();
  });

  test('a line taken off stays off', async () => {
    await run(); const l = await sessionLine();
    await AT['after reading, before saving'](() => Life.setLineStatus({ pool: db.pool, orgId: org.id, userId: user.id, invoiceId: l.invoice_id, lineId: l.id, remove: true, reason: 'Synthetic' }));
    expect((await sessionLine()).line_status).toBe('REMOVED');
  });
});

describe('runs at the same time', () => {
  test('several together, with edits landing between them, end on the last edit with one invoice', async () => {
    await run();   // a practice's very first run also makes its rate card; two of those together collide
    for (let round = 0; round < 6; round++) {
      const edits = (async () => { for (const h of [2, 3, 1, 4]) { await longer(ev, h); await sleep(15 * round); } })();
      const all = await Promise.allSettled([run(), run({ practitionerIds: [user.id] }), run({ clientIds: ['k1'] }), edits]);
      for (const r of all) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'CHANGED_DURING_RUN' });
      await settle();
      expect(await sessionQty()).toEqual([4]);
      expect(await invoices()).toHaveLength(1);
    }
    await expectTrue();
  }, 60000);
});

describe('the queue of calendar changes', () => {
  test('an edit landing after the run’s last look is still queued, and the next pass bills it', async () => {
    await run(); await settle();
    let going;
    await run({ pool: poolThat(/^COMMIT$/, async () => { going = longer(); going.catch(() => {}); await sleep(200); }) });
    await going;
    expect(await dirtyIds()).toEqual([ev]);
    await settle();
    expect(await sessionQty()).toEqual([2]); await expectTrue();
  });

  test.each(['dirtyTick', 'repriceNow'])('an edit that was slow to save is not crossed off unread (%s)', async (how) => {
    await run(); await longer(ev, 2);                       // queued, and picked up below
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN'); await c.query('SELECT NOW()'); // begun now, saved only after the pass has read
      const during = async () => { await c.query(`UPDATE events SET end_time = start_time + interval '3 hours' WHERE id = $1`, [ev]); await c.query('COMMIT'); return { summary: {} }; };
      const now = new Date(Date.now() + 5000);
      if (how === 'dirtyTick') await RJ.dirtyTick({ pool: db.pool, now, run: during });
      else await RJ.repriceNow({ pool: db.pool, orgId: org.id, eventIds: [ev], now, run: during });
    } finally { c.release(); }
    expect(await dirtyIds()).toContain(ev);
    await settle();
    expect(await sessionQty()).toEqual([3]);
  });
});

describe('when it cannot settle, or something fails', () => {
  test('a calendar that never stops changing: nothing is saved, the message says so, and the next run works', async () => {
    await run();
    const before = await lines(), runs = (await q(`SELECT count(*)::int AS n FROM invoice_runs`)).rows[0].n;
    let h = 2;
    await expect(run({ preparePhase: () => longer(ev, h++) })).rejects.toMatchObject({ status: 409, code: 'CHANGED_DURING_RUN', message: expect.stringMatching(/nothing was saved/i) });
    expect(await lines()).toEqual(before);
    expect((await q(`SELECT count(*)::int AS n FROM invoice_runs`)).rows[0].n).toBe(runs);
    await settle();
    expect(await sessionQty()).toEqual([h - 1]); await expectTrue();
  });

  test.each([/UPDATE invoice_lines SET travel_allocation_id/, /UPDATE invoice_runs SET status = 'COMPLETED'/, /^COMMIT$/])('a database failure at %s saves nothing; running again is right', async (re) => {
    await run(); const before = await lines(); await longer();
    await expect(run({ pool: poolThat(re, async () => { throw new Error('synthetic failure'); }) })).rejects.toThrow(/synthetic/);
    expect(await lines()).toEqual(before);
    await run();
    expect(await sessionQty()).toEqual([2]); await expectTrue();
  });
});

test('a deadlock with another save is redone, not lost', async () => {
  await run(); await longer();
  await run({ pool: poolThat(/UPDATE invoice_runs SET status = 'COMPLETED'/, async () => { throw Object.assign(new Error('deadlock detected'), { code: '40P01' }); }) });
  expect(await sessionQty()).toEqual([2]); await expectTrue();
});

describe('a trip’s run', () => {
  const Trips = require('../../billing/trips');
  const makeTrip = async () => (await Trips.createTrip(db.pool, org.id, user.id, { name: 'Synthetic trip', startDate: day(0), endDate: day(1), mmmContext: 1, practitionerIds: [user.id] })).id;
  const go = (id) => Trips.generateTripInvoices({ pool: db.pool, orgId: org.id, userId: null, tripId: id });

  test('marking the trip invoiced is not taken for an edit', async () => {
    const id = await makeTrip();
    await q(`INSERT INTO trip_costs (organisation_id, trip_id, category, amount, billable_mode) VALUES ($2, $1, 'ACCOMMODATION', 300, 'SHARED_BILLABLE')`, [id, org.id]);
    await go(id);
    expect((await q(`SELECT status FROM trips WHERE id = $1`, [id])).rows[0].status).toBe('INVOICED');
    expect(console.warn.mock.calls.filter(c => /changed during a run/.test(String(c[0])))).toEqual([]);
    expect((await lines()).find(l => l.component === 'TRIP_COST').amount).toBe('300.00');
  });

  test('its dates and a session changed while it runs: the new ones are used', async () => {
    const id = await makeTrip(), extra = await session(2); let hit = false;
    onRoute = async () => { hit = true; await longer(); await Trips.updateTrip(db.pool, org.id, id, { endDate: day(2) }); };
    await go(id);
    expect(hit).toBe(true);
    expect(await sessionQty()).toEqual([2]); expect(await sessionQty(extra)).toEqual([1]);
  });
});

describe('nothing changed', () => {
  const counting = () => { let n = 0; return { preparePhase: async () => { n++; }, get n() { return n; } }; };

  test('a first run, and a run again, each read once and change nothing', async () => {
    const a = counting(); await run(a); expect(a.n).toBe(1);
    const made = await lines(), inv = await invoices(), calls = routeCalls;
    const b = counting(); await run(b); expect(b.n).toBe(1);
    expect(await lines()).toEqual(made); expect(await invoices()).toEqual(inv);
    expect(routeCalls).toBe(calls);
  });

  test('sync bookkeeping, work in another month and another practice do not make it start again', async () => {
    const other = await seedOrganisation('Another Practice'), them = await seedUser({ role: 'therapist', organisation_id: other.id });
    let n = 0;
    await run({ preparePhase: async () => {
      n++;
      await q(`UPDATE events SET updated_at = NOW(), synced_at = NOW(), last_synced_to_splose = NOW() WHERE id = $1`, [ev]);
      await q(`UPDATE billing_settings SET auto_drafts_last_at = NOW(), next_invoice_number = next_invoice_number + 1`);
      await q(`INSERT INTO events (user_id, title, start_time, end_time, event_type, status, organisation_id) VALUES ($1,'Later',NOW() + interval '60 days', NOW() + interval '61 days','therapy','confirmed',$2)`, [user.id, org.id]);
      await q(`INSERT INTO events (user_id, title, start_time, end_time, event_type, status, organisation_id) VALUES ($1,'Theirs',$2,$2,'therapy','confirmed',$3)`, [them.id, `${day(0)} 01:00:00`, other.id]);
    } });
    expect(n).toBe(1);
  });
});

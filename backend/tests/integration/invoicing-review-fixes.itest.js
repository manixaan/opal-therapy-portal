'use strict';

/**
 * Four faults an independent review found around an invoicing run (28 Dec 2026):
 *   - void & reissue said "nothing was saved" with the invoice already void
 *   - a payer saved while a client's first draft was being saved missed it,
 *     and the invoice could go to the old payer
 *   - a background update that had to stop was never tried again
 *   - recording a day's drives could fail when a run was fixing them
 *
 * Real Postgres, synthetic people, faked maps, no Splose, no Xero.
 */

const express = require('express');
const session_ = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const DR = require('../../billing/day-route');
const RJ = require('../../billing/run-jobs');
const Gen = require('../../billing/invoice-generation');
const Life = require('../../billing/invoice-lifecycle');
const Profiles = require('../../billing/billing-profiles');
const Maps = require('../../billing/maps-adapter');
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });

const PASSWORD = 'SyntheticPass1';
const MON = RJ.mondayOf(new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10));
const day = n => new Date(Date.parse(`${MON}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const q = (sql, p) => db.pool.query(sql, p);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let onRoute = null, routeCalls = 0;   // a maps lookup happens in the middle of the reading phase
Maps.setMapsProvider({
  async geocode(a) { const m = /Zone MM(\d)/.exec(a); return m ? { lng: 100.5 + 2 * Number(m[1]), lat: -19.5, precise: true, provider: 'test' } : null; },
  async route() { routeCalls++; const f = onRoute; onRoute = null; if (f) await f(); return { minutes: 10, km: 8, provider: 'test_routes' }; },
});

let org, user, ev, quiet, agent;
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
  await q(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-REVIEW'`);
  await q(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await q(`INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-REVIEW', 'synthetic test square', TRUE) RETURNING id`);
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
  const owner = await seedUser({ role: 'owner', organisation_id: org.id, name: 'Synthetic Owner', password_hash: await bcrypt.hash(PASSWORD, 4) });
  require('../../auth')._resetLoginRateLimit();
  const app = express(); app.use(express.json());
  app.use(session_({ secret: 'synthetic', resave: false, saveUninitialized: false }));
  app.use('/', require('../../auth')); app.use('/', require('../../invoicing-routes'));
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: owner.email, password: PASSWORD })).status).toBe(200);
  ev = await session(0);
  await session(1);
});
afterEach(() => quiet.forEach(s => s.mockRestore()));
afterAll(async () => { await q(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-REVIEW'`); await closePool(); });

const opts = (o = {}) => ({ pool: db.pool, orgId: org.id, userId: null, from: day(0), to: day(6), kind: 'NORMAL', ...o });
const run = o => Gen.runInvoicing(opts(o));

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

const invoices = async () => (await q(`SELECT id, invoice_number, status, payer_name, payer_email, reissue_of_invoice_id FROM invoices WHERE organisation_id = $1 ORDER BY created_at`, [org.id])).rows;
const notOnDraft = async () => (await q(`SELECT 1 FROM billing_issues WHERE organisation_id = $1 AND issue_type = $2 AND status = 'OPEN'`, [org.id, require('../../billing/voided-redraft').TYPE])).rows.length;
const changing = (() => { let rate = 100; return () => q(`UPDATE billing_rate_rules SET session_hourly_rate = $1`, [++rate]); })();
const until = async (what) => { for (let i = 0; i < 500; i++) { if (await what()) return; await sleep(10); } throw new Error('never happened'); };
/** Somebody is waiting for a lock (the practice's, or an invoice the run holds). */
const waitingForLock = async () => (await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows.length > 0;

describe('void & reissue when the replacement cannot be made', () => {
  const ready = async () => { await run(); const [old] = await invoices(); await q(`UPDATE invoices SET status = 'READY' WHERE id = $1`, [old.id]); return old; };
  const reissue = (invoiceId, pool) => Life.voidAndReissue({ pool, orgId: org.id, userId: user.id, invoiceId, reason: 'Synthetic' }).then(() => null, e => e);

  test('the calendar never settles: it says the invoice is void and how to make the new one, which then works', async () => {
    const old = await ready();
    const e = await reissue(old.id, poolThat(/pg_advisory_xact_lock\(hashtext\('opal-invoicing/, changing, 99));
    expect(e).toMatchObject({ status: 409, code: 'VOIDED_NOT_REISSUED' });
    expect(e.message).toContain(old.invoice_number); expect(e.message).toMatch(/is now void/); expect(e.message).toMatch(/Prepare selected period/);
    expect(e.message).not.toMatch(/nothing was saved/i);
    expect((await invoices()).map(i => i.status)).toEqual(['VOID']); expect(await notOnDraft()).toBe(1);
    await run();
    expect((await invoices()).map(i => i.status)).toEqual(['VOID', 'DRAFT']); expect(await notOnDraft()).toBe(0);
  });
  test('a database fault instead: the same, with no internal detail', async () => {
    const old = await ready();
    const e = await reissue(old.id, poolThat(/INSERT INTO invoice_runs/, () => { throw new Error('synthetic fault in relation secret_table'); }, 99));
    expect(e).toMatchObject({ status: 409, code: 'VOIDED_NOT_REISSUED' }); expect(e.message).not.toMatch(/secret_table/);
    expect((await invoices()).map(i => i.status)).toEqual(['VOID']);
  });
  test('saved, then a fault while it is worked out again: the new draft is still linked to the old invoice', async () => {
    const old = await ready(); let saves = 0;
    const e = await reissue(old.id, poolThat(/^COMMIT$|INSERT INTO invoice_runs/, async () => {
      saves++; if (saves === 3) await changing(); if (saves === 4) throw new Error('synthetic fault');
    }, 99));
    expect(e).toMatchObject({ status: 409 }); expect(e.message).toMatch(/new draft/i);
    const [, fresh] = await invoices();
    expect(fresh).toMatchObject({ status: 'DRAFT', reissue_of_invoice_id: old.id }); expect(e.message).toContain(fresh.invoice_number);
  });
  test('refused before anything is voided: the refusal is unchanged', async () => {
    const old = await ready(); await Life.voidInvoice({ pool: db.pool, orgId: org.id, userId: user.id, invoiceId: old.id, reason: 'Synthetic' });
    expect(await reissue(old.id, db.pool)).toMatchObject({ status: 409, message: 'Invoice is already void' });
  });
});

  /** `save` starts at the run's commit; its own commit is held until the run has committed (unless it is waiting for the run). */
  async function acrossTheCommit(save) {
    let saving, atCommit = false, open; const opened = new Promise(r => { open = r; });
    const real = db.pool.connect.bind(db.pool); let spy;
    const going = run({ pool: poolThat(/^COMMIT$/, async () => {
      spy = jest.spyOn(db.pool, 'connect').mockImplementation(async (...a) => {
        if (typeof a[0] === 'function') return real(...a);       // pool.query's own
        const c = await real();
        return new Proxy(c, { get: (t, k) => (k === 'query' ? async (sql, ...p) => { if (sql === 'COMMIT') { atCommit = true; await opened; } return t.query(sql, ...p); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
      });
      saving = save();
      await until(async () => atCommit || await waitingForLock());
      spy.mockRestore();
    }) });
    try { await going; } finally { open(); }
    return saving;
  }
describe('a payer saved while a run is saving the client’s first draft', () => {
  const NEW = { payerType: 'PLAN_MANAGER', payerName: 'New Plan Manager', payerEmail: 'new@pm.test' };
  const put = () => agent.put('/api/invoicing/clients/k1').send(NEW).then(r => r);

  test('it reaches that draft, so the invoice cannot be finalised to the old payer', async () => {
    expect((await acrossTheCommit(put)).status).toBe(200);
    const [d] = await invoices();
    expect(d).toMatchObject({ payer_name: 'New Plan Manager', payer_email: 'new@pm.test' });
    await Life.finalise({ pool: db.pool, orgId: org.id, userId: user.id, invoiceId: d.id }).catch(() => {});
    expect((await invoices())[0].payer_name).toBe('New Plan Manager');
  });
  describe('from an invoice of theirs that is already open (safe before too: it waits for the run)', () => {
    const older = async () => { const e = await session(-7); await Gen.runInvoicing(opts({ from: day(-7), to: day(-1) })); const [i] = await invoices(); expect(e && i.payer_name).toBe('Test Plan Manager'); return i; };
    test('remembered on the client: their one open draft has it', async () => {
      const i = await older();
      const r = await acrossTheCommit(() => agent.patch(`/api/invoicing/invoices/${i.id}`).send({ ...NEW, remember: true, reason: 'Synthetic' }).then(x => x));
      expect(r.status).toBe(200); expect((await invoices()).map(x => x.payer_name)).toEqual(['New Plan Manager']);
    });
    test('that undone: it goes back', async () => {
      const i = await older();
      expect((await agent.patch(`/api/invoicing/invoices/${i.id}`).send({ ...NEW, remember: true, reason: 'Synthetic' })).status).toBe(200);
      const r = await acrossTheCommit(() => agent.post(`/api/invoicing/invoices/${i.id}/undo`).send({}).then(x => x));
      expect(r.status).toBe(200); expect((await invoices()).map(x => x.payer_name)).toEqual(['Test Plan Manager']);
    });
  });
  test('saves and runs crossing each other many times: none fails, and every draft has the last payer', async () => {
    await run(); const [i] = await invoices();
    const answers = [];
    for (let n = 0; n < 6; n++) {
      const [r] = await Promise.all([
        agent.put('/api/invoicing/clients/k1').send({ ...NEW, payerName: 'Payer ' + n }).then(x => x.status),
        run().catch(e => { if (e.code !== 'CHANGED_DURING_RUN') throw e; }),
        agent.patch(`/api/invoicing/invoices/${i.id}`).send({ dueDate: day(30 + n) }).then(x => x.status),
      ]);
      answers.push(r);
    }
    expect(answers).toEqual(Array(6).fill(200));
    expect((await invoices()).map(x => x.payer_name)).toEqual(['Payer 5']);
  });
});

describe('a background update that had to stop because things kept changing', () => {
  const at = (mins) => new Date(Date.now() + mins * 60000);
  const stop = async () => { throw new Gen.ChangedDuringRun(['calendar']); };
  const tick = (mins, how) => RJ.liveDraftsTick({ pool: db.pool, now: at(mins), ...(how ? { run: how } : {}) });
  beforeEach(async () => {
    await q(`DELETE FROM events`); await q(`UPDATE billing_settings SET auto_drafts_enabled = TRUE`);
    await tick(-20, async () => {});                            // it has looked before
  });
  const justEnded = async () => { await q(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
     VALUES ($1,'Kim Synthetic',(NOW() AT TIME ZONE 'UTC') - interval '65 min',(NOW() AT TIME ZONE 'UTC') - interval '5 min','Kim home, Zone MM1','therapy','confirmed','k1','Kim Synthetic',$2,'{}')`, [user.id, org.id]);
    await q(`DELETE FROM invoicing_dirty_events`); };           // its own quick queue is not what is tested

  test('a session that has just ended is drafted on the next pass', async () => {
    await justEnded();
    expect((await tick(0, stop)).map(x => x.ok)).toEqual([false]); expect(await invoices()).toEqual([]);
    expect((await tick(3)).map(x => x.ok)).toEqual([true]); expect(await invoices()).toHaveLength(1);
    expect(await tick(6)).toEqual([]);                          // done: not again
  });
  test('a draft waiting to be brought up to date is tried again', async () => {
    await justEnded(); await tick(0); await q(`UPDATE invoices SET is_stale = TRUE, stale_reason = 'Synthetic'`);
    expect((await tick(3, stop)).map(x => x.ok)).toEqual([false]);
    expect((await tick(6)).map(x => x.ok)).toEqual([true]);
    expect((await q(`SELECT is_stale FROM invoices`)).rows).toEqual([{ is_stale: false }]);
  });
  test('it does not go on for ever, and another kind of failure is left to the nightly run as before', async () => {
    await justEnded(); let tries = 0;
    for (let n = 0; n < 9; n++) await tick(n * 3, async () => { tries++; return stop(); });
    expect(tries).toBe(5);
    await q(`UPDATE events SET end_time = end_time + interval '30 min'`); tries = 0;
    await tick(27 + 3, async () => { tries++; throw new Error('synthetic'); }); await tick(33, async () => { tries++; });
    expect(tries).toBe(1);
  });
});

test('recording a day’s drives that meets another save head-on is done again, not lost', async () => {
  const CTM = require('../../billing/calendar-travel-minutes');
  let left = 1, tries = 0;
  const pool = { query: (...a) => db.pool.query(...a), connect: async () => {
    const c = await db.pool.connect();
    return new Proxy(c, { get: (t, k) => (k === 'query' ? async (sql, ...p) => {
      if (/calendar_travel_legs/.test(sql) && /INSERT|DELETE/.test(sql)) { tries++; if (left-- > 0) throw Object.assign(new Error('deadlock detected'), { code: '40P01' }); }
      return t.query(sql, ...p);
    } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  } };
  const r = await CTM.recordDays(pool, user.id, [{ date: day(0), legs: [{ ownerEventId: ev, side: 'before', origin: 'Base, Zone MM1', destination: 'Kim home, Zone MM1', minutes: 33, km: 8, source: 'google' }] }]);
  expect(r.body.results).toEqual([expect.objectContaining({ status: 200 })]); expect(tries).toBeGreaterThan(1);
  expect((await q(`SELECT minutes::float AS m FROM calendar_travel_legs WHERE user_id = $1`, [user.id])).rows).toEqual([{ m: 33 }]);
});

// ── Second review (28 Dec 2026) ─────────────────────────────────────────────
describe('second review', () => {
  const PD = require('../../billing/payer-directory');
  const ready = async () => { await run(); const [old] = await invoices(); await q(`UPDATE invoices SET status = 'READY' WHERE id = $1`, [old.id]); return old; };
  const reissue = (invoiceId, pool) => Life.voidAndReissue({ pool, orgId: org.id, userId: user.id, invoiceId, reason: 'Synthetic' }).then(() => null, e => e);

  test('reissue saved, but with nothing for this client, as things kept changing: still told it is void', async () => {
    const old = await ready(); await q(`UPDATE events SET is_deleted = TRUE`);
    const e = await reissue(old.id, poolThat(/^COMMIT$/, changing, 99));
    expect(e).toMatchObject({ status: 409, code: 'VOIDED_NOT_REISSUED' }); expect(e.message).toContain(`${old.invoice_number} is now void`);
  });
  test('an invoice longer than a run may be: told to make it in parts', async () => {
    const old = await ready(); await q(`UPDATE invoices SET period_start = period_end - 119 WHERE id = $1`, [old.id]);
    const e = await reissue(old.id, poolThat(/pg_advisory_xact_lock\(hashtext\('opal-invoicing/, changing, 99));
    expect(e.message).toMatch(/is now void/); expect(e.message).toMatch(/up to three months at a time/);
  });

  describe('a payer edited in the directory', () => {
    let payer;
    const link = async () => {
      ({ rows: [payer] } = await q(`INSERT INTO billing_payers (organisation_id, name, name_key, payer_type, email) VALUES ($1, 'Directory PM', 'directory pm', 'PLAN_MANAGER', 'old@pm.test') RETURNING *`, [org.id]));
      expect((await agent.put('/api/invoicing/clients/k1').send({ payerId: payer.id })).status).toBe(200);
    };
    const edit = () => agent.put(`/api/invoicing/payers/${payer.id}`).send({ email: 'new@pm.test' }).then(r => r);
    test('reaches the drafts of the clients linked to it, not only their profiles', async () => {
      await link(); await run(); expect((await invoices())[0].payer_email).toBe('old@pm.test');
      expect((await edit()).status).toBe(200); expect((await invoices())[0].payer_email).toBe('new@pm.test');
    });
    test('and one being made at that moment', async () => {
      await link(); expect((await acrossTheCommit(edit)).status).toBe(200); expect((await invoices())[0].payer_email).toBe('new@pm.test');
    });
    test('archived, or saved as it was: a client’s own email and a recipient typed on the draft are left alone', async () => {
      await link(); await q(`UPDATE billing_profiles SET payer_email = 'own@pm.test' WHERE client_id = 'k1'`); await run();
      await q(`UPDATE invoices SET payer_name = 'Typed here'`);
      for (const body of [{ archived: true }, { archived: false, email: 'old@pm.test' }]) {
        expect((await agent.put(`/api/invoicing/payers/${payer.id}`).send(body)).status).toBe(200);
        expect((await invoices())[0]).toMatchObject({ payer_name: 'Typed here', payer_email: 'own@pm.test' });
        expect((await q(`SELECT payer_email FROM billing_profiles WHERE client_id = 'k1'`)).rows).toEqual([{ payer_email: 'own@pm.test' }]);
      }
    });
    test('one detail changed: only that one reaches the clients', async () => {
      await link(); await q(`UPDATE billing_profiles SET payer_email = 'own@pm.test' WHERE client_id = 'k1'`); await run();
      expect((await agent.put(`/api/invoicing/payers/${payer.id}`).send({ reference: 'REF-2' })).status).toBe(200);
      expect((await q(`SELECT payer_email, payer_reference FROM billing_profiles WHERE client_id = 'k1'`)).rows).toEqual([{ payer_email: 'own@pm.test', payer_reference: 'REF-2' }]);
      expect((await invoices())[0].payer_email).toBe('own@pm.test');
    });
    test('meeting another save head-on: done again, once', async () => {
      await link(); await run(); let left = 1;
      const real = PD.updatePayer, spy = jest.spyOn(PD, 'updatePayer').mockImplementation(async (...a) => { const r = await real(...a); if (left-- > 0) throw Object.assign(new Error('deadlock detected'), { code: '40P01' }); return r; });
      try { expect((await edit()).status).toBe(200); expect(spy).toHaveBeenCalledTimes(2); } finally { spy.mockRestore(); }
      expect((await invoices())[0].payer_email).toBe('new@pm.test');
      expect((await q(`SELECT 1 FROM billing_audit_events WHERE action = 'payer.updated'`)).rows).toHaveLength(1);
    });
    test('but never a finalised one', async () => {
      await link(); await ready(); await edit(); expect((await invoices())[0].payer_email).toBe('old@pm.test');
    });
  });

  describe('the background pass', () => {
    const at = (mins) => new Date(Date.now() + mins * 60000);
    const tick = (mins, how) => RJ.liveDraftsTick({ pool: db.pool, now: at(mins), ...(how ? { run: how } : {}) });
    const stop = async () => { throw new Gen.ChangedDuringRun(['calendar']); };
    const ended = async (ago) => { await q(
      `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
       VALUES ($1,'Kim Synthetic',(NOW() AT TIME ZONE 'UTC') + make_interval(mins => $3 - 30),(NOW() AT TIME ZONE 'UTC') + make_interval(mins => $3),'Kim home, Zone MM1','therapy','confirmed','k1','Kim Synthetic',$2,'{}')`, [user.id, org.id, ago]);
      await q(`DELETE FROM invoicing_dirty_events`); };
    beforeEach(async () => { await q(`DELETE FROM events`); await q(`UPDATE billing_settings SET auto_drafts_enabled = TRUE`); await tick(-20, async () => {}); });

    test('a session that ends while an older one is on its last try gets its own full number', async () => {
      await ended(-5); for (let n = 0; n < 4; n++) await tick(n, stop);
      await ended(4); expect((await tick(5, stop)).length).toBe(1);
      expect((await tick(6)).map(x => x.ok)).toEqual([true]); expect(await invoices()).toHaveLength(1);
    });
    test('a draft that was saved and then changed again is redone, though no longer marked out of date', async () => {
      await ended(-5); await tick(0); await q(`UPDATE invoices SET is_stale = TRUE, stale_reason = 'Synthetic'`);
      await tick(3, async (o) => { await Gen.runInvoicing(o); throw new Gen.ChangedDuringRun(['billing details']); });
      expect((await q(`SELECT is_stale FROM invoices`)).rows).toEqual([{ is_stale: false }]);
      expect((await tick(6)).map(x => x.ok)).toEqual([true]); expect(await tick(9)).toEqual([]);
    });
  });
});

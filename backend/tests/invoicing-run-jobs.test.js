'use strict';

// Background invoicing runs (billing/run-jobs.js): no database — the run is faked.
const RJ = require('../billing/run-jobs');

const tick = () => new Promise(r => setImmediate(r));

describe('background runs', () => {
  test('returns at once, reports its stage, then the result', async () => {
    let release;
    const run = (o) => new Promise(res => { o.progress('Checking Splose for what is already invoiced'); release = () => res({ runId: 'r1', summary: { invoicesCreated: 2 } }); });
    const j = RJ.startRun({ pool: {}, orgId: 'org-a', userId: 'u', from: '2026-11-16', to: '2026-11-20', run });
    expect(j.state).toBe('RUNNING');
    await tick();
    expect(RJ.getJob('org-a', j.jobId).stage).toBe('Checking Splose for what is already invoiced');
    release(); await tick(); await tick();
    expect(RJ.getJob('org-a', j.jobId)).toMatchObject({ state: 'DONE', result: { summary: { invoicesCreated: 2 } } });
  });

  test('a second press for the same period joins the running job; another organisation cannot see it', async () => {
    let release;
    const run = () => new Promise(res => { release = () => res({ summary: {} }); });
    const a = RJ.startRun({ pool: {}, orgId: 'org-b', userId: 'u', from: '2026-11-16', to: '2026-11-20', run });
    const b = RJ.startRun({ pool: {}, orgId: 'org-b', userId: 'u', from: '2026-11-16', to: '2026-11-20', run });
    expect(b.jobId).toBe(a.jobId);
    expect(RJ.getJob('org-other', a.jobId)).toBeNull();
    expect(RJ.latestJob('org-b').jobId).toBe(a.jobId);
    await tick(); release(); await tick();
  });

  test('an internal failure is reported without its details; a 4xx keeps its message', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const boom = RJ.startRun({ pool: {}, orgId: 'org-c', userId: 'u', from: '2026-11-01', to: '2026-11-02', run: async () => { throw new Error('relation "x" does not exist'); } });
    const bad = RJ.startRun({ pool: {}, orgId: 'org-c', userId: 'u', from: '2026-11-03', to: '2026-11-04', run: async () => { throw Object.assign(new Error('Choose a valid date range'), { status: 400 }); } });
    await tick(); await tick();
    expect(RJ.getJob('org-c', boom.jobId).error).not.toMatch(/relation/);
    expect(RJ.getJob('org-c', bad.jobId).error).toBe('Choose a valid date range');
    spy.mockRestore();
  });

  test('weeks start on Monday', () => {
    expect(RJ.mondayOf('2026-11-28')).toBe('2026-11-23'); // Saturday
    expect(RJ.mondayOf('2026-11-23')).toBe('2026-11-23');
    expect(RJ.mondayOf('2026-11-29')).toBe('2026-11-23'); // Sunday belongs to the week before
  });
});

describe('live drafts follow the calendar', () => {
  const fakePool = (changes) => {
    const calls = [];
    return { calls, query: async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM billing_settings/.test(sql)) return { rows: [{ organisation_id: 'org-live', tz: 'Australia/Perth' }] };
      if (/FROM events e/.test(sql)) return { rows: changes };
      return { rows: [] };
    } };
  };
  test('re-runs only the practitioners and dates that changed; nothing changed → no run', async () => {
    const runs = [];
    const run = async (o) => { runs.push(o); return {}; };
    const now = new Date('2026-11-29T04:00:00Z');
    const pool = fakePool([{ user_id: 'u1', from_date: '2026-11-24', to_date: '2026-11-26' }]);
    const out = await RJ.liveDraftsTick({ pool, now, run });
    expect(out).toEqual([{ orgId: 'org-live', userId: 'u1', from: '2026-11-24', to: '2026-11-26', ok: true }]);
    expect(runs[0]).toMatchObject({ orgId: 'org-live', from: '2026-11-24', to: '2026-11-26', practitionerIds: ['u1'], userId: null });
    // The next look starts where this one ended.
    const later = new Date(now.getTime() + 180000);
    const pool2 = fakePool([]);
    expect(await RJ.liveDraftsTick({ pool: pool2, now: later, run })).toEqual([]);
    const evq = pool2.calls.find(c => /FROM events e/.test(c.sql));
    expect(evq.params[1]).toEqual(now);
    expect(runs).toHaveLength(1);
  });
});

describe('calendar → invoice wake-ups (audit C302)', () => {
  afterEach(() => { jest.useRealTimers(); });

  test('nextDirtyWakeMs: a change still settling gets its own wake-up when it settles; none waiting → null', async () => {
    const now = new Date('2026-12-07T01:00:10.000Z');
    const q = jest.fn();
    q.mockResolvedValueOnce({ rows: [{ next: new Date('2026-12-07T01:00:09.500Z') }] });
    expect(await RJ.nextDirtyWakeMs({ pool: { query: q }, now })).toBe(Math.max(RJ.DIRTY_SETTLE_MS - 500 + 250, 250));
    expect(q.mock.calls[0][0]).toMatch(/changed_at > \$1/);
    q.mockResolvedValueOnce({ rows: [{ next: null }] });
    expect(await RJ.nextDirtyWakeMs({ pool: { query: q }, now })).toBeNull();
    // A database clock well ahead never schedules past the fallback.
    q.mockResolvedValueOnce({ rows: [{ next: new Date('2026-12-07T01:05:00.000Z') }] });
    expect(await RJ.nextDirtyWakeMs({ pool: { query: q }, now })).toBe(20000);
  });

  test('a change that arrives while a wake-up is already pending is re-priced within ~2 s, not after the 20 s fallback', async () => {
    jest.useFakeTimers();
    const listeners = {};
    const listener = { on: (ev, fn) => { listeners[ev] = fn; }, query: jest.fn().mockResolvedValue({}), release: jest.fn() };
    const worker = { query: jest.fn().mockResolvedValue({ rows: [{ ok: true }] }), release: jest.fn() };
    let connects = 0;
    // Queue state: one change made 1 s after the first notify — still settling when the first tick runs.
    let pending = [];
    const pool = {
      connect: async () => (connects++ === 0 ? listener : worker),
      query: async (sql, params) => {
        const settled = params[0];
        const left = pending.filter(t => t > settled);
        return { rows: [{ next: left.length ? new Date(Math.min(...left)) : null }] };
      },
    };
    const ticks = [];
    const S = RJ.DIRTY_SETTLE_MS;
    const tick = async () => { ticks.push(Date.now()); const settled = Date.now() - S; pending = pending.filter(t => t > settled); };
    const t0 = Date.now();
    RJ.startCalendarSync({ pool, tick, fallbackMs: 60000 });
    await Promise.resolve(); await Promise.resolve();
    // The start-up tick, then quiet.
    await jest.advanceTimersByTimeAsync(S + 500);
    expect(ticks).toHaveLength(1);
    // A change and its notify; a second one two thirds of a settle later (its notify finds the timer already set).
    const gap = Math.round(S * 2 / 3);
    pending.push(Date.now()); listeners.notification({ channel: 'invoicing_dirty' });
    await jest.advanceTimersByTimeAsync(gap);
    pending.push(Date.now()); listeners.notification({ channel: 'invoicing_dirty' });
    await jest.advanceTimersByTimeAsync(S + 250 - gap + 10);   // first wake-up: only the first change has settled
    expect(ticks).toHaveLength(2);
    expect(pending).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(S);                    // the second change settles → its own wake-up
    expect(ticks).toHaveLength(3);
    expect(pending).toHaveLength(0);
    expect(ticks[2] - t0).toBeLessThan(6000);
    jest.clearAllTimers();
  });
});

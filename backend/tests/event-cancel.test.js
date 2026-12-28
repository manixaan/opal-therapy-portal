'use strict';

/**
 * Cancel vs Delete (29 Nov 2026): the pure rules in event-cancel.js, the two
 * cores against fake dependencies, and how a cancellation reaches invoicing.
 */

const C = require('../event-cancel');
const S = require('../billing/session-billing');
const RC = require('../billing/rate-cards');
const { DEFAULT_RATE_CARD } = require('../billing/default-rate-card');

const CARD = { id: 'card-1', status: 'ACTIVE', ...DEFAULT_RATE_CARD, effectiveTo: null };

describe('cancellation rules', () => {
  test('notice is whole hours before the start; under 48 is short notice', () => {
    expect(C.noticeHours('2026-12-03T01:00:00Z', '2026-12-01T02:00:00Z')).toBe(47);
    expect(C.isShortNotice(47)).toBe(true);
    expect(C.isShortNotice(48)).toBe(false);
    expect(C.isShortNotice(-2)).toBe(true);      // cancelled after it began
    expect(C.isShortNotice(null)).toBe(false);
  });

  test('the Outlook title is prefixed once', () => {
    expect(C.outlookCancelledTitle('Jane Smith')).toBe('Cancelled: Jane Smith');
    expect(C.outlookCancelledTitle('Cancelled: Jane Smith')).toBe('Cancelled: Jane Smith');
  });

  test('charge follows the notice unless the therapist answered', () => {
    const base = { startTime: '2026-12-03T01:00:00Z', by: 'u1', clientId: '88' };
    expect(C.buildCancellation({ ...base, cancelledAt: '2026-12-02T01:00:00Z' }).charge).toBe(true);
    expect(C.buildCancellation({ ...base, cancelledAt: '2026-11-25T01:00:00Z' }).charge).toBe(false);
    expect(C.buildCancellation({ ...base, cancelledAt: '2026-12-02T01:00:00Z', charge: false }).charge).toBe(false);
    expect(C.buildCancellation({ ...base, cancelledAt: '2026-11-25T01:00:00Z', charge: true }).charge).toBe(true);
  });

  test('never a charge without a client', () => {
    expect(C.buildCancellation({ startTime: '2026-12-03T01:00:00Z', cancelledAt: '2026-12-02T01:00:00Z', charge: true }).charge).toBe(false);
  });

  test('travel and already-cancelled events are refused', () => {
    expect(C.cancelRefusal({ event_type: 'travel' })).toBe('travel');
    expect(C.cancelRefusal({ status: 'cancelled' })).toBe('already_cancelled');
    expect(C.cancelRefusal({ is_deleted: true })).toBe('not_found');
    expect(C.cancelRefusal({ event_type: 'therapy', status: 'confirmed' })).toBeNull();
  });
});

function fakeDeps({ queueRows = [], draftOn = true, outlookFails = false, lostRace = false } = {}) {
  const calls = { sql: [], enqueued: [], outlook: [], audit: [] };
  return {
    calls,
    db: {
      pool: { query: jest.fn(async (sql, params) => {
        calls.sql.push({ sql, params });
        if (/FROM splose_sync_queue/.test(sql) && /SELECT/.test(sql)) return { rows: queueRows };
        if (/SET status = 'cancelled'/.test(sql)) return { rows: lostRace ? [] : [{ id: params[0] }] };
        return { rows: [] };
      }) },
      getUser: async () => ({ id: 'u1' }),
      logAuditEvent: async (a) => { calls.audit.push(a); },
    },
    draftSync: { mayNeedCancel: require('../splose-draft-sync').mayNeedCancel, enqueueChange: async (_db, row) => { calls.enqueued.push(row); return { id: 'q1' }; } },
    flags: { isSploseDraftSyncEnabled: () => draftOn },
    prefs: { effectiveOrNull: async () => ({}), allowsLinked: () => true },
    outlook: { updateOutlookEvent: async (_t, id, fields) => { if (outlookFails) throw new Error('x'); calls.outlook.push({ id, fields }); } },
    token: async () => 'tok',
    notifyQueued: () => {},
  };
}

const EV = { id: 'e1', user_id: 'u1', title: 'Jane Smith', start_time: '2026-12-03T01:00:00Z', end_time: '2026-12-03T02:00:00Z',
  status: 'confirmed', event_type: 'therapy', outlook_id: 'ol1', splose_id: '555', client_id: '88', custom_metadata: {} };

describe('cancelEvent', () => {
  test('marks it cancelled, queues the Splose cancel with the reason, renames Outlook as free, audits', async () => {
    const d = fakeDeps();
    const r = await C.cancelEvent({ ev: EV, actorId: 'u1', body: { reasonId: 7 }, now: new Date('2026-12-02T01:00:00Z') }, d);
    expect(r.status).toBe(200);
    expect(r.body.cancellation).toMatchObject({ shortNotice: true, charge: true, reasonId: 7, sploseQueued: true });
    const upd = d.calls.sql.find(c => /SET status = 'cancelled'/.test(c.sql));
    expect(upd.params[0]).toBe('e1');
    expect(JSON.parse(upd.params[1]).charge).toBe(true);
    expect(d.calls.enqueued[0]).toMatchObject({ action: 'cancel', payload: { reasonId: 7 } });
    expect(d.calls.outlook[0]).toEqual({ id: 'ol1', fields: { title: 'Cancelled: Jane Smith', showAs: 'free' } });
    expect(d.calls.audit[0].action).toBe('calendar.event_cancelled');
  });

  test('an Outlook failure never blocks the local cancel', async () => {
    const d = fakeDeps({ outlookFails: true });
    const r = await C.cancelEvent({ ev: EV, actorId: 'u1', now: new Date('2026-12-02T01:00:00Z') }, d);
    expect(r.status).toBe(200);
    expect(r.body.outlookStatus).toBe('failed');
  });

  test('OWNERCAL-D1-1 the cancel UPDATE is a claim: it only matches a row not already cancelled or deleted', async () => {
    // Not in Splose yet, so whether to queue a cancel is looked up in the queue.
    const d = fakeDeps({ queueRows: [{ id: 'q9', status: 'pending', payload: {} }] });
    await C.cancelEvent({ ev: { ...EV, splose_id: null }, actorId: 'u1', now: new Date('2026-12-02T01:00:00Z') }, d);
    const upd = d.calls.sql.find(c => /SET status = 'cancelled'/.test(c.sql));
    expect(upd.sql).toMatch(/<> 'cancelled'/);
    expect(upd.sql).toMatch(/is_deleted IS NOT TRUE/);
    expect(upd.sql).toMatch(/RETURNING id/);
    // The claim comes before any Splose queue work.
    const claimAt = d.calls.sql.indexOf(upd);
    expect(d.calls.sql.findIndex(c => /splose_sync_queue/.test(c.sql))).toBeGreaterThan(claimAt);
  });

  test('OWNERCAL-D1-1 losing a concurrent cancel is 409 with no Splose queue, Outlook rename or audit row', async () => {
    const d = fakeDeps({ lostRace: true });
    const r = await C.cancelEvent({ ev: EV, actorId: 'u1', now: new Date('2026-12-02T01:00:00Z') }, d);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('already_cancelled');
    expect(d.calls.enqueued).toHaveLength(0);
    expect(d.calls.outlook).toHaveLength(0);
    expect(d.calls.audit).toHaveLength(0);
  });

  test('a second cancel is refused (409) and changes nothing', async () => {
    const d = fakeDeps();
    const r = await C.cancelEvent({ ev: { ...EV, status: 'cancelled' }, actorId: 'u1' }, d);
    expect(r.status).toBe(409);
    expect(d.calls.sql).toHaveLength(0);
  });
});

describe('reinstateEvent', () => {
  const cancelled = { ...EV, status: 'cancelled', custom_metadata: { cancellation: { sploseQueued: true } } };

  test('a cancel still waiting in the queue is dropped; Outlook gets its title back', async () => {
    const d = fakeDeps({ queueRows: [{ id: 'q9', action: 'cancel', status: 'pending' }] });
    const r = await C.reinstateEvent({ ev: cancelled, actorId: 'u1' }, d);
    expect(r.body.splose).toBe('cancel_dropped');
    expect(d.calls.sql.some(c => /DELETE FROM splose_sync_queue/.test(c.sql) && c.params[0] === 'q9')).toBe(true);
    expect(d.calls.sql.some(c => /SET status = 'confirmed'/.test(c.sql))).toBe(true);
    expect(d.calls.outlook[0].fields).toEqual({ title: 'Jane Smith', showAs: 'busy' });
    expect(d.calls.enqueued).toHaveLength(0);
  });

  test('a cancel already sent to Splose queues a new appointment', async () => {
    const d = fakeDeps({ queueRows: [] });
    const r = await C.reinstateEvent({ ev: cancelled, actorId: 'u1' }, d);
    expect(r.body.splose).toBe('rebook_queued');
    expect(d.calls.enqueued[0]).toMatchObject({ action: 'create', payload: { patientId: 88 } });
  });

  test('while the cancel is being sent, reinstating waits (409)', async () => {
    const d = fakeDeps({ queueRows: [{ id: 'q9', action: 'cancel', status: 'publishing' }] });
    expect((await C.reinstateEvent({ ev: cancelled, actorId: 'u1' }, d)).status).toBe(409);
  });

  test('a session that is not cancelled cannot be reinstated', async () => {
    expect((await C.reinstateEvent({ ev: EV, actorId: 'u1' }, fakeDeps())).status).toBe(409);
  });
});

describe('invoicing a cancellation', () => {
  const past = { start_time: '2026-09-25T01:00:00Z', end_time: '2026-09-25T02:00:00Z', event_type: 'therapy',
    client_id: '123', location: '1 Test St, Willetton WA', status: 'cancelled' };
  const now = new Date('2026-09-29T00:00:00Z');

  test('a cancellation not marked to charge is skipped', () => {
    expect(S.evaluateEvent({ ...past, custom_metadata: { cancellation: { charge: false } } }, { now }).reason).toBe('cancelled');
    expect(S.evaluateEvent(past, { now }).reason).toBe('cancelled');
  });

  test('a charged cancellation is billable and flagged as a cancellation', () => {
    expect(S.evaluateEvent({ ...past, custom_metadata: { cancellation: { charge: true } } }, { now }))
      .toMatchObject({ state: 'BILLABLE', minutes: 60, cancellation: true });
  });

  test('its line says Cancellation (Occupational Therapy), at the normal session rate', () => {
    const rate = RC.resolveRule([CARD], { serviceDate: '2026-09-25', mmm: 7 });
    const normal = S.buildSessionLine({ serviceDate: '2026-09-25', minutes: 60, rate, mmm: 7 });
    const line = S.buildSessionLine({ serviceDate: '2026-09-25', minutes: 60, rate, mmm: 7, cancellation: true });
    expect(line.description).toBe('25 Sep 2026, 60 minutes, Cancellation (Occupational Therapy)');
    expect(line.amountCents).toBe(normal.amountCents);
    expect(line.calculation.cancellation).toBe(true);
  });
});

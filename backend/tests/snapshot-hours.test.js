'use strict';

const SH = require('../billing/snapshot-hours');
const { IssueCollector } = require('../billing/billing-issues');

describe('perthWeek', () => {
  test('snaps any day to the Perth Monday–Sunday', () => {
    expect(SH.perthWeek('2026-11-18')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(SH.perthWeek('2026-11-22')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(SH.perthWeek('2026-11-16')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
  });
  test('no date: today in Perth, not UTC (Sunday 20:00 UTC is Monday in Perth)', () => {
    expect(SH.perthWeek('', new Date('2026-11-22T20:00:00Z'))).toEqual({ from: '2026-11-23', to: '2026-11-29' });
  });
  test('invalid dates are refused', () => {
    expect(SH.perthWeek('2026-02-31')).toBeNull();
    expect(SH.perthWeek('nope')).toBeNull();
  });
});

describe('summarisePlan buckets', () => {
  const U = 'u1';
  const ev = (id, extra = {}) => ({ id, user_id: U, local_date: '2026-11-16', title: id, start_time: '2026-11-16T01:00:00Z', end_time: '2026-11-16T02:00:00Z', ...extra });
  test('booked, cancelled, DNA, held, running timer and other practitioners', () => {
    const issues = new IssueCollector();
    issues.raise('BLOCK_AWAITING_REVIEW', { eventId: 'h', practitionerId: U, serviceDate: '2026-11-16', message: 'x' });
    issues.raise('NF2F_TIMER_RUNNING', { eventId: 'r', practitionerId: U, serviceDate: '2026-11-16', message: 'x' });
    issues.raise('REPORT_NOT_BILLED', { eventId: 'p', clientId: 'c', practitionerId: U, serviceDate: '2026-11-16', message: 'x', fixTarget: { minutes: 90 } });
    issues.raise('BLOCK_AWAITING_REVIEW', { eventId: 'o', practitionerId: 'other', serviceDate: '2026-11-16', message: 'x' });
    const plan = {
      settings: {}, sessions: [], nf2f: [], dayPlans: [], issues,
      skippedEvents: [{ ev: ev('f'), reason: 'not_yet_delivered' }, { ev: ev('c'), reason: 'cancelled' },
        { ev: ev('d'), reason: 'did_not_attend' }, { ev: ev('x', { user_id: 'other' }), reason: 'cancelled' }],
      notYet: [{ block: ev('b'), group: 'nf2f' }], skippedBlocks: [],
    };
    const s = SH.summarisePlan(plan, { userId: U, from: '2026-11-16', to: '2026-11-22', eventMinutes: new Map([['h', 60], ['r', 45]]) });
    expect(s.billable.total.hours).toBe('0.0000');
    expect(s.booked.sessions).toMatchObject({ count: 1, minutes: 60 });
    expect(s.booked.blocks).toMatchObject({ count: 1, minutes: 60 });
    expect(s.notCounted.cancelled).toMatchObject({ count: 1, minutes: 60 });
    expect(s.notCounted.didNotAttend).toMatchObject({ count: 1, minutes: 60 });
    expect(s.notCounted.heldForReview).toMatchObject({ count: 1, minutes: 60 });
    expect(s.notCounted.nf2fTimerRunning).toMatchObject({ count: 1, minutes: 45 });
    expect(s.notCounted.reportsAwaitingDecision).toMatchObject({ count: 1, minutes: 90 });
    expect(s.days['2026-11-16']).toMatchObject({ cancelledMin: 120, cancelledCount: 2, dnaCount: 1 });
  });
});

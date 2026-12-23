'use strict';

const A = require('../splose-activity-sync');
const T = require('../billing/nf2f-timer');

describe('activityGroup — what goes to Splose as a support activity', () => {
  const ev = (booking) => ({ custom_metadata: { booking } });
  test('reports with a client and non-face-to-face (not case noting) only', () => {
    expect(A.activityGroup(ev({ kind: 'fca', group: 'report', clientId: '41' }))).toBe('report');
    expect(A.activityGroup(ev({ kind: 'fca', group: 'report' }))).toBeNull();
    expect(A.activityGroup(ev({ kind: 'emails', group: 'nf2f' }))).toBe('nf2f');
    expect(A.activityGroup(ev({ kind: 'case-noting', group: 'nf2f', clientId: '41' }))).toBeNull();
    expect(A.activityGroup(ev({ kind: 'travel-block', group: 'travel', clientId: '41' }))).toBeNull();
    expect(A.activityGroup(ev({ kind: 'therapy', group: 'direct', clientId: '41' }))).toBeNull();
    expect(A.activityGroup(ev({ kind: 'pd', group: 'other' }))).toBeNull();
    expect(A.activityGroup({})).toBeNull();
  });
});

describe('serviceForKind — unique support-activity matches only', () => {
  const services = [
    { id: 1, title: 'FCA (Report Writing)', for: 'support activity' },
    { id: 2, title: 'Case Management', for: 'support activity' },
    { id: 3, title: 'Case Management', for: 'appointment' },
    { id: 4, title: 'Resource Preparation', for: 'support activity' },
    { id: 5, title: 'Resource Pack', for: 'support activity' },
    { id: 6, title: 'Progress Report', for: 'support activity', archived: true },
  ];
  test('picks the one support-activity service', () => {
    expect(A.serviceForKind('fca', services)).toBe(1);
    expect(A.serviceForKind('case-management', services)).toBe(2);   // never the appointment service
  });
  test('several or none → null, so the review asks', () => {
    expect(A.serviceForKind('resource-prep', services)).toBeNull();
    expect(A.serviceForKind('progress-report', services)).toBeNull(); // archived
    expect(A.serviceForKind('case-noting', services)).toBeNull();
  });
});

describe('nf2fParts — Splose gets the timed minutes, per client', () => {
  const ev = { start_time: '2026-10-12T05:00:00Z', end_time: '2026-10-12T06:00:00Z',
    custom_metadata: { booking: { group: 'nf2f', kind: 'emails', clients: [{ clientId: '41' }, { clientId: '42' }] } } };
  const row = (o) => ({ status: 'STOPPED', accumulated_seconds: 0, limit_seconds: 3600, ...o });
  test('running or never started → nothing to say yet', () => {
    expect(A.nf2fParts(ev, null, T)).toBeNull();
    expect(A.nf2fParts(ev, row({ status: 'RUNNING', run_started_at: new Date().toISOString() }), T)).toBeNull();
  });
  test('stopped: equal split of the timed minutes', () => {
    expect(A.nf2fParts(ev, row({ accumulated_seconds: 2400 }), T)).toEqual([
      { patientId: '41', minutes: 20 }, { patientId: '42', minutes: 20 }]);
  });
  test('an accidental tap or "did not happen" → zero (remove what was queued)', () => {
    expect(A.nf2fParts(ev, row({ accumulated_seconds: 20 }), T).every(p => p.minutes === 0)).toBe(true);
    expect(A.nf2fParts(ev, row({ resolution: 'DID_NOT_HAPPEN' }), T).every(p => p.minutes === 0)).toBe(true);
  });
});

describe('isByHand — published activities cannot be moved or removed through the API', () => {
  const row = (action, payload) => ({ action, payload: { target: 'activity', patientId: 41, ...payload } });
  test('an update or cancel of a published activity is a by-hand item', () => {
    expect(A.isByHand(row('update', { sploseActivityId: '8801' }))).toBe(true);
    expect(A.isByHand(row('cancel', { sploseActivityId: '8801' }))).toBe(true);
  });
  test('a create, an unpublished row or an appointment row is not', () => {
    expect(A.isByHand(row('create', {}))).toBe(false);
    expect(A.isByHand(row('cancel', {}))).toBe(false);
    expect(A.isByHand({ action: 'update', payload: { sploseActivityId: '1' } })).toBe(false);
    expect(A.isByHand(null)).toBe(false);
  });
  test('the message says what to do by hand', () => {
    expect(A.byHandMessage('cancel')).toMatch(/delete it in Splose by hand/);
    expect(A.byHandMessage('update')).toMatch(/change its time in Splose by hand/);
  });
});

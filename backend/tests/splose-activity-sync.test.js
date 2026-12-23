'use strict';

const A = require('../splose-activity-sync');
const T = require('../billing/nf2f-timer');

describe('activityGroup — what is copied to Splose', () => {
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

describe('serviceForKind — the practice\'s appointment services (23 Dec 2026)', () => {
  const svc = (id, title, code, o) => ({ id, title, code: '15_617_' + code, for: 'appointment', ...o });
  const EI = ' (Early Intervention - Under 9)';
  const services = [
    svc(125320, 'Therapy Session', '0128_1_3'), svc(131003, 'Assessment Session', '0128_1_3'),
    svc(586419, 'Support Letter', '0128_1_3_RR'), svc(586431, 'Support Letter' + EI, '0118_1_3_RR'),
    svc(586421, 'Functional Capacity Assessment', '0128_1_3_RR'), svc(586430, 'Functional Capacity Assessment' + EI, '0118_1_3_RR'),
    svc(586424, 'Case Management', '0128_1_3_NF'), svc(586426, 'Case Management' + EI, '0118_1_3_NF'),
    svc(586427, 'Assistive Technology Report', '0128_1_3_RR'),
    svc(586428, 'Progress Report', '0128_1_3_RR'), svc(586429, 'Progress Report' + EI, '0118_1_3_RR'),
    svc(586432, 'Assessment Report', '0128_1_3_RR'),
    svc(586435, 'Resource Preparation', '0128_1_3_NF'), svc(586437, 'Resource Preparation', '0118_1_3_NF'),
  ];
  test.each([
    ['fca', 586421, 586430], ['support-letter', 586419, 586431], ['progress-report', 586428, 586429],
    ['case-management', 586424, 586426],
    ['resource-prep', 586435, 586437],      // same name in Splose: told apart by the item code
    ['emails', 586424, 586426], ['phone-calls', 586424, 586426],   // no service of their own
    ['at-report', 586427, 586427],          // only one exists
  ])('%s → standard or early intervention by age', (kind, standard, early) => {
    expect(A.serviceForKind(kind, services, false)).toBe(standard);
    expect(A.serviceForKind(kind, services, true)).toBe(early);
  });
  test('age unknown and both exist → null, so the person chooses; one → that one', () => {
    expect(A.serviceForKind('fca', services, null)).toBeNull();
    expect(A.serviceForKind('at-report', services, null)).toBe(586427);
  });
  test('support-activity and archived services are never used; case noting has none', () => {
    expect(A.serviceForKind('fca', [svc(1, 'FCA (Report Writing)', '0128_1_3_RR', { for: 'support activity' })], false)).toBeNull();
    expect(A.serviceForKind('fca', [svc(1, 'FCA', '0128_1_3_RR', { archived: true })], false)).toBeNull();
    expect(A.serviceForKind('case-noting', services, false)).toBeNull();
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

describe('isByHand — support activities made before 23 Dec 2026 cannot be moved or removed through the API', () => {
  const row = (action, payload) => ({ action, payload: { target: 'activity', patientId: 41, ...payload } });
  test('an update or cancel of a published activity is a by-hand item', () => {
    expect(A.isByHand(row('update', { sploseActivityId: '8801' }))).toBe(true);
    expect(A.isByHand(row('cancel', { sploseActivityId: '8801' }))).toBe(true);
  });
  test('a create, an unpublished row or an appointment row is not', () => {
    expect(A.isByHand(row('create', {}))).toBe(false);
    expect(A.isByHand(row('cancel', {}))).toBe(false);
    expect(A.isByHand(row('update', { sploseAppointmentId: '7001' }))).toBe(false);   // an appointment copy: the API moves it
    expect(A.isByHand({ action: 'update', payload: { sploseActivityId: '1' } })).toBe(false);
    expect(A.isByHand(null)).toBe(false);
  });
  test('the message says what to do by hand', () => {
    expect(A.byHandMessage('cancel')).toMatch(/delete it in Splose by hand/);
    expect(A.byHandMessage('update')).toMatch(/change its time in Splose by hand/);
  });
});

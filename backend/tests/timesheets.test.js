'use strict';

/**
 * Contractor timesheets — the pure rules (spec 3 Dec 2026, §4–§6).
 * Database behaviour (workflow, switch, guards) is in
 * tests/integration/timesheets.itest.js.
 */

const fs = require('fs');
const path = require('path');
const TS = require('../timesheets');
const FRONT = require('../../frontend/current/timesheets.js');

const WEEK = '2026-11-30'; // a Monday
// Perth is UTC+8: 01:00Z = 09:00 Perth on the same date.
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00Z`);
const ev = (o) => ({ id: o.id || Math.random().toString(36).slice(2), status: 'confirmed', event_type: 'therapy', custom_metadata: {}, ...o });

describe('hours format (T5, T6)', () => {
  test('35 minutes is 0.58', () => expect(TS.minutesToHours(35)).toBe(0.58));
  test.each([[15, 0.25], [30, 0.5], [45, 0.75], [60, 1], [90, 1.5]])('%i minutes is %s', (m, h) => {
    expect(TS.minutesToHours(m)).toBe(h);
    expect(FRONT.fmt(TS.minutesToHours(m))).toBe(h.toFixed(2));
  });
});

describe('hours entry (T13)', () => {
  test.each(['abc', '-1', '-0.5', '', '1h', '25', '1,5', null, undefined, NaN, Infinity])('%p is refused', (v) => {
    expect(TS.parseHours(v)).toBeNull();
    expect(FRONT.parseHours(v)).toBeNull();
  });
  test.each([['1.5', 1.5], [2, 2], ['0', 0], ['.25', 0.25], ['0.583', 0.58]])('%p → %s', (v, h) => {
    expect(TS.parseHours(v)).toBe(h);
  });
});

describe('week', () => {
  test('any day maps to its Monday (Perth)', () => {
    expect(TS.weekStartOf('2026-12-03')).toBe(WEEK);
    expect(TS.weekStartOf('2026-12-06')).toBe(WEEK); // Sunday
    expect(TS.weekStartOf('2026-11-30')).toBe(WEEK);
    expect(TS.weekStartOf('2026-13-01')).toBeNull();
    expect(TS.weekStartOf('nope')).toBeNull();
    // Year 0 parses in JS but Postgres DATE rejects it (TIMESHEETS-2).
    expect(TS.weekStartOf('0000-01-05')).toBeNull();
    expect(TS.weekStartOf('0000-12-31')).toBeNull();
    expect(TS.weekStartOf('0001-01-01')).toBe('0001-01-01'); // a Monday
    expect(TS.weekStartOf('0001-01-07')).toBe('0001-01-01');
  });

  test('TIMESHEETS-4: "this week" is the Perth week — the Monday turns at 00:00 Perth (16:00 UTC Sunday)', () => {
    const sunLate = new Date('2026-12-06T15:59:00Z'); // Sunday 23:59 in Perth
    const monEarly = new Date('2026-12-06T16:00:00Z'); // Monday 00:00 in Perth, still Sunday in UTC
    expect(TS.currentWeekStart(sunLate)).toBe('2026-11-30');
    expect(TS.currentWeekStart(monEarly)).toBe('2026-12-07');
    expect(TS.isFutureWeek('2026-12-07', sunLate)).toBe(true);
    expect(TS.isFutureWeek('2026-12-07', monEarly)).toBe(false);
    expect(TS.isFutureWeek('2026-11-30', sunLate)).toBe(false);
    expect(TS.isFutureWeek('2999-01-07', monEarly)).toBe(true);
    expect(TS.futureWeekError('2026-12-14', 'opened')).toEqual({ status: 400, code: 'future_week',
      error: 'Only this week and past weeks can be opened — the week of 14 Dec 2026 has not started yet' });
    const shaped = TS.shapeSheet({ id: 'x', user_id: 'u', week_start: '2026-12-07', status: 'draft' }, [], sunLate);
    expect(shaped.future).toBe(true);
    expect(TS.submitProblem(shaped, sunLate)).toMatchObject({ code: 'future_week' });
  });

  test('TIMESHEETS-5 / -3: submitProblem names the first day over 24 h, then refuses an empty sheet; the front end says the same', () => {
    const now = new Date('2026-12-07T04:00:00Z');
    const line = (id, hours) => ({ id, client_id: null, activity: 'Admin', source: 'manual', hours, edited: [] });
    const over = TS.shapeSheet({ id: 'x', user_id: 'u', week_start: WEEK, status: 'draft' },
      [line('a', [0, 0, 20, 0, 0, 0, 25]), line('b', [0, 0, 4.01, 0, 0, 0, 0])], now);
    const p = TS.submitProblem(over, now);
    expect(p).toEqual({ status: 400, code: 'day_over_24', error: 'Wednesday 2 Dec 2026 totals 24.01 h — a day cannot be more than 24 hours' });
    expect(FRONT.submitProblem(over)).toBe(p.error);
    const full = TS.shapeSheet({ id: 'x', user_id: 'u', week_start: WEEK, status: 'draft' }, [line('a', [24, 24, 0, 0, 0, 0, 0])], now);
    expect(TS.submitProblem(full, now)).toBeNull();
    const empty = TS.shapeSheet({ id: 'x', user_id: 'u', week_start: WEEK, status: 'draft' }, [], now);
    expect(TS.submitProblem(empty, now)).toMatchObject({ code: 'empty_timesheet' });
    expect(FRONT.submitProblem(empty)).toBe(TS.submitProblem(empty, now).error);
  });
});

describe('auto-fill (T1, T2)', () => {
  test('sessions, case noting and travel land under the right client, activity and day', () => {
    const session = ev({ id: 'e1', start_time: at('2026-11-30', '01:00'), end_time: at('2026-11-30', '02:30'),
      custom_metadata: { booking: { kind: 'assessment', group: 'direct', clientId: '111', clientName: 'Client A' } } });
    const noting = ev({ id: 'e2', event_type: 'report', start_time: at('2026-11-30', '03:00'), end_time: at('2026-11-30', '03:35'),
      custom_metadata: { booking: { kind: 'case-noting', group: 'nf2f', clients: [{ clientId: '111', clientName: 'Client A' }], clientId: '111' } } });
    const direct = ev({ id: 'e3', start_time: at('2026-12-01', '01:00'), end_time: at('2026-12-01', '02:00'),
      custom_metadata: { booking: { kind: 'therapy', group: 'direct', clientId: '222', clientName: 'Client B' } } });
    const admin = ev({ id: 'e4', event_type: 'admin', start_time: at('2026-12-02', '01:00'), end_time: at('2026-12-02', '02:00') });
    const lunch = ev({ id: 'e5', event_type: 'lunch', start_time: at('2026-12-02', '04:00'), end_time: at('2026-12-02', '04:30'),
      custom_metadata: { booking: { kind: 'lunch', group: 'other' } } });
    const cancelled = ev({ id: 'e6', status: 'cancelled', start_time: at('2026-12-03', '01:00'), end_time: at('2026-12-03', '02:00'),
      custom_metadata: { booking: { kind: 'therapy', clientId: '222' } } });
    const mirror = ev({ id: 'e7', event_type: 'travel', start_time: at('2026-11-30', '00:30'), end_time: at('2026-11-30', '01:00'),
      custom_metadata: { travelMirror: true } });
    const legs = [
      { local_date: '2026-11-30', minutes: 30, owner_event_id: 'e1' },
      { local_date: '2026-12-02', minutes: 15, owner_event_id: null },
    ];
    const lines = TS.buildAutoLines([session, noting, direct, admin, lunch, cancelled, mirror], legs, WEEK);
    const find = (c, a) => lines.find(l => l.clientId === c && l.activity === a);
    expect(find('111', 'Assessment').hours).toEqual([1.5, 0, 0, 0, 0, 0, 0]);
    expect(find('111', 'Case noting').hours).toEqual([0.58, 0, 0, 0, 0, 0, 0]);
    expect(find('111', 'Travel').hours).toEqual([0.5, 0, 0, 0, 0, 0, 0]);
    expect(find('222', 'Direct session').hours).toEqual([0, 1, 0, 0, 0, 0, 0]);
    expect(find(null, 'Admin').hours).toEqual([0, 0, 1, 0, 0, 0, 0]);
    expect(find(null, 'Travel').hours).toEqual([0, 0, 0.25, 0, 0, 0, 0]);
    expect(lines).toHaveLength(6); // lunch, the cancelled session and the travel mirror are not counted
  });

  test('a Perth-evening block counts on its Perth date, not its UTC date', () => {
    // 2026-11-30 17:00Z = 1 Dec 01:00 Perth
    const late = ev({ start_time: at('2026-11-30', '17:00'), end_time: at('2026-11-30', '18:00'), event_type: 'admin' });
    expect(TS.buildAutoLines([late], [], WEEK)[0].hours).toEqual([0, 1, 0, 0, 0, 0, 0]);
  });

  test('a non-face-to-face block for two clients is split equally', () => {
    const block = ev({ event_type: 'report', start_time: at('2026-11-30', '01:00'), end_time: at('2026-11-30', '02:00'),
      custom_metadata: { booking: { kind: 'resource-prep', group: 'nf2f', clients: [{ clientId: '1' }, { clientId: '2' }] } } });
    const lines = TS.buildAutoLines([block], [], WEEK);
    expect(lines.map(l => l.hours[0])).toEqual([0.5, 0.5]);
  });

  test('resource preparation without a client sits under Overheads', () => {
    const block = ev({ event_type: 'report', start_time: at('2026-11-30', '01:00'), end_time: at('2026-11-30', '01:30'),
      custom_metadata: { booking: { kind: 'resource-prep', group: 'nf2f', clients: [] } } });
    expect(TS.buildAutoLines([block], [], WEEK)).toEqual([expect.objectContaining({ clientId: null, activity: 'Resource preparation' })]);
  });

  test('nothing logged → no lines, and the shaped sheet totals 0.00 (T2)', () => {
    expect(TS.buildAutoLines([], [], WEEK)).toEqual([]);
    const s = TS.shapeSheet({ id: 'x', user_id: 'u', week_start: WEEK, status: 'draft' }, []);
    expect(s.totals).toEqual({ days: [0, 0, 0, 0, 0, 0, 0], week: 0 });
    expect(FRONT.fmt(s.totals.week)).toBe('0.00');
  });
});

describe('the grid shape (T3, T4, T12)', () => {
  const lines = [
    { id: 'o1', client_id: null, client_name: null, activity: 'Admin', source: 'manual', hours: [0, 0, 1, 0, 0, 0, 0], edited: [] },
    { id: 'b1', client_id: '2', client_name: 'Client B', activity: 'Resource preparation', source: 'auto', hours: [0, 0.5, 0, 0, 0, 0, 0], edited: [] },
    { id: 'b2', client_id: '2', client_name: 'Client B', activity: 'Direct session', source: 'auto', hours: [0, 1, 0, 0, 1, 0, 0], edited: [] },
    { id: 'a1', client_id: '1', client_name: 'Client A', activity: 'Travel', source: 'auto', hours: [0.5, 0, 0, 0.5, 0, 0, 0], edited: [] },
    { id: 'a2', client_id: '1', client_name: 'Client A', activity: 'Assessment', source: 'auto', hours: [1, 0, 0, 1.5, 0, 0, 0], edited: [] },
    { id: 'a3', client_id: '1', client_name: 'Client A', activity: 'Case noting', source: 'auto', hours: [0.25, 0, 0, 0.58, 0, 0, 0], edited: [] },
  ];
  const s = TS.shapeSheet({ id: 'x', user_id: 'u', week_start: WEEK, status: 'draft' }, lines);

  test('columns: Monday to Sunday with dates (T3)', () => {
    expect(s.days.map(d => d.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(s.days[0].date).toBe(WEEK);
    expect(s.days[6].date).toBe('2026-12-06');
  });

  test('client headings with activities beneath, then Overheads (T4)', () => {
    expect(s.clients.map(c => c.clientName)).toEqual(['Client A', 'Client B']);
    expect(s.clients[0].lines.map(l => l.activity)).toEqual(['Assessment', 'Case noting', 'Travel']);
    expect(s.overheads.map(l => l.activity)).toEqual(['Admin']);
  });

  test('the spec example totals: day totals are their columns, week is the sum of days (T12)', () => {
    expect(s.totals.days).toEqual([1.75, 1.5, 1, 2.58, 1, 0, 0]);
    expect(s.totals.week).toBe(7.83);
    const all = [...s.clients.flatMap(c => c.lines), ...s.overheads];
    s.totals.days.forEach((t, i) => expect(t).toBeCloseTo(all.reduce((a, l) => a + l.hours[i], 0), 10));
    expect(FRONT.totals(s)).toEqual(s.totals);
  });

  test('only lines she added can be deleted', () => {
    expect(s.overheads[0].deletable).toBe(true);
    expect(s.clients[0].lines.every(l => !l.deletable)).toBe(true);
  });
});

describe('no dollar amounts anywhere (T7)', () => {
  test('the shaped sheet carries no money field', () => {
    const s = TS.shapeSheet({ id: 'x', user_id: 'u', week_start: WEEK, status: 'pending' },
      [{ id: 'l', client_id: '1', client_name: 'A', activity: 'Admin', source: 'auto', hours: [1, 0, 0, 0, 0, 0, 0], edited: [] }]);
    expect(JSON.stringify(s)).not.toMatch(/rate|price|amount|cost|\$|dollar|gst|invoice/i);
  });
  test('the screen and the engine never mention rates or dollars', () => {
    const src = ['../timesheets.js', '../timesheet-routes.js', '../../frontend/current/timesheets.js']
      .map(f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''));
    for (const s of src) expect(s).not.toMatch(/['"`]\$['"`]?\s*\+|\$\d+\.\d\d|currency|rate_card|rateCard|unit_price|unitPrice|money/i);
  });
});

describe('workflow table (§5)', () => {
  test('exactly the transitions in the spec', () => {
    expect(TS.TRANSITIONS).toEqual({
      submit: { from: ['draft', 'rejected', 'revoked'], to: 'pending', by: 'therapist' },
      revoke: { from: ['pending'], to: 'revoked', by: 'therapist' },
      approve: { from: ['pending'], to: 'approved', by: 'owner' },
      reject: { from: ['pending'], to: 'rejected', by: 'owner' },
      unapprove: { from: ['approved'], to: 'pending', by: 'owner' },
    });
    expect([...TS.EDITABLE].sort()).toEqual(['draft', 'rejected', 'revoked']);
  });
});

describe('the Contractor / Full time switch (§6)', () => {
  test('contractor → full; full time → only while a sheet is open (pending/rejected/revoked); owner never', () => {
    expect(TS.OPEN_STATUSES).toEqual(['pending', 'rejected', 'revoked']);
    expect(TS.accessLevel({ role: 'therapist', employment_type: 'contractor' }, 0)).toBe('full');
    expect(TS.accessLevel({ role: 'therapist', employment_type: 'full_time' }, 1)).toBe('pending-only');
    expect(TS.accessLevel({ role: 'therapist', employment_type: 'full_time' }, 0)).toBe('none');
    expect(TS.accessLevel({ role: 'owner', employment_type: 'contractor' }, 3)).toBe('none');
    expect(TS.accessLevel({ role: 'pre_employee', employment_type: 'contractor' }, 0)).toBe('none');
    expect(TS.accessLevel(null, 0)).toBe('none');
  });
});

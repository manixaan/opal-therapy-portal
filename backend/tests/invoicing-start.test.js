'use strict';

/** "Invoicing starts from" (migration 121) — the pure parts. The rest is in invoicing-addons-g4.itest.js. */

const Start = require('../billing/invoicing-start');

describe('parseDate — a real day or no start date, nothing else', () => {
  test('a real day passes; empty means no start date', () => {
    expect(Start.parseDate('2026-11-01')).toBe('2026-11-01');
    expect(Start.parseDate(null)).toBeNull();
    expect(Start.parseDate('')).toBeNull();
    expect(Start.parseDate(undefined)).toBeNull();
  });
  test('anything else is refused with a 400', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '1/11/2026', '2026-11-1', 'yesterday', '1999-12-31', 20261101]) {
      expect(() => Start.parseDate(bad)).toThrow(expect.objectContaining({ status: 400, code: 'INVALID_DATE' }));
    }
  });
});

describe('dayBefore', () => {
  test('across month and year ends', () => {
    expect(Start.dayBefore('2026-11-01')).toBe('2026-10-31');
    expect(Start.dayBefore('2027-01-01')).toBe('2026-12-31');
    expect(Start.dayBefore('2028-03-01')).toBe('2028-02-29');
  });
});

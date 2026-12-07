'use strict';

/**
 * A session whose address is not in the MMM data is billed at the client's own
 * zone (owner rule, 30 Nov 2026) — and since 6 Dec 2026 that is flagged with a
 * non-blocking SESSION_MMM_ASSUMED warning the owner can confirm or dismiss.
 */
const Gen = require('../billing/invoice-generation');
const { ISSUE_TYPES } = require('../billing/billing-issues');

const ev = { user_id: 'u1', local_date: '2026-12-02', mmm_set_zone: null };
const inPerson = { telehealth: false };
const work = () => 1;

test('an MM1 client at an address not in the MMM data: MM1, marked assumed', () => {
  const z = Gen.pricedZone(ev, inPerson, { mmm_zone: 1, mmm_confidence: 'CONFIDENT' }, { mmm: null, lookup: { zones: [] } }, work);
  expect(z.mmm).toBe(1);
  expect(z.assumed).toBe(true);
});

test('every candidate zone at or above the client\'s: capped at the client\'s zone, marked assumed', () => {
  const z = Gen.pricedZone(ev, inPerson, { mmm_zone: 3, mmm_confidence: 'CONFIDENT' }, { mmm: null, lookup: { zones: [3, 5] } }, work);
  expect(z.mmm).toBe(3);
  expect(z.assumed).toBe(true);
  expect(z.lookup.zones).toEqual([3, 5]);
});

test('a recognised address is not assumed; an address that could be below the client\'s zone still asks', () => {
  expect(Gen.pricedZone(ev, inPerson, { mmm_zone: 2, mmm_confidence: 'CONFIDENT' }, { mmm: 2, snapshot: { zone: 2 } }, work).assumed).toBeUndefined();
  expect(Gen.pricedZone(ev, inPerson, { mmm_zone: 3, mmm_confidence: 'CONFIDENT' }, { mmm: null, lookup: { zones: [1, 3] } }, work).mmm).toBeNull();
});

test('the warning never holds an invoice', () => {
  expect(ISSUE_TYPES.SESSION_MMM_ASSUMED.severity).toBe('WARNING');
});

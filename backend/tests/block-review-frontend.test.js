'use strict';

/**
 * Calendar Sync › To check (frontend/current/block-review.js), 1 Dec 2026:
 * the category list is Smart Booking's BOOKING_LEAVES (no second copy), travel
 * defaults to "as the day runs", travel kinds ask for their route, a client
 * to be added is held, and the calendar tab carries an unresolved badge.
 */
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/current/block-review.js'), 'utf8');

function load(leaves) {
  const window = { BOOKING_LEAVES: leaves };
  const document = { readyState: 'complete', getElementById: () => null };
  new Function('window', 'document', 'setTimeout', SRC)(window, document, () => {});
  return window.BlockReview;
}
const LEAVES = { therapy: { group: 'direct', serviceId: 1 }, 'case-noting': { group: 'nf2f' }, 'travel-block': { group: 'travel' }, lunch: { group: 'other' } };
const base = { clientId: '', location: '', before: { mode: 'route' }, after: { mode: 'route' }, extraClients: [], outcome: 'happened', routeFrom: '', routeTo: '', flightNo: '', flightDep: '' };

test('no hard-coded category list: groups come from BOOKING_LEAVES', () => {
  expect(SRC).not.toMatch(/var GROUPS = \[/);
  expect(SRC).toMatch(/window\.BOOKING_LEAVES/);
});

test('a physical block is ready with the default "as the day runs" travel', () => {
  const o = load(LEAVES)._outcome({ guess: {} }, { ...base, kind: 'therapy', clientId: '9', location: '1 Main St, Perth' });
  expect(o).toMatchObject({ travel: true, missing: [] });
});

test('travel block needs from and to; a client to be added stands in for the client', () => {
  const br = load(LEAVES);
  expect(br._outcome({ guess: {} }, { ...base, kind: 'travel-block', routeTo: '2 B St' }).missing).toEqual(['route']);
  expect(br._outcome({ guess: {} }, { ...base, kind: 'therapy', location: '1 Main St, Perth', pending: true, pendingName: 'New Person' })).toMatchObject({ missing: [], billable: 'pending' });
});

test('calendar tab badge and cheap count poll', () => {
  expect(SRC).toMatch(/br-nav-badge/);
  expect(SRC).toMatch(/\/api\/block-review\/count/);
  expect(SRC).toMatch(/confirm-day/);
});

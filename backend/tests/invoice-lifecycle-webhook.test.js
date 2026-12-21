'use strict';
// Xero webhook → payment sync (migration 098 lifecycle): INVOICE events trigger a
// read-only payment sync for each organisation on that tenant; others are ignored.
jest.mock('pg');
const { queueXeroPaymentSync } = require('../accounting-routes');

test('INVOICE events sync each org on the tenant once; other categories do nothing', async () => {
  const pool = { query: jest.fn(async (_sql, [t]) => ({ rows: t === 'ten-1' ? [{ organisation_id: 'org-a' }, { organisation_id: 'org-b' }] : [] })) };
  const RJ = { syncPaymentsFor: jest.fn(async () => ({})) };
  await queueXeroPaymentSync({ events: [
    { eventCategory: 'INVOICE', tenantId: 'ten-1' }, { eventCategory: 'INVOICE', tenantId: 'ten-1' },
    { eventCategory: 'CONTACT', tenantId: 'ten-2' }] }, { pool, RJ });
  expect(pool.query).toHaveBeenCalledTimes(1);
  expect(RJ.syncPaymentsFor.mock.calls.map(c => c[0])).toEqual(['org-a', 'org-b']);
  expect(RJ.syncPaymentsFor.mock.calls[0][1].minGapMs).toBe(0);
});

test('a failing sync is contained', async () => {
  const pool = { query: jest.fn(async () => { throw new Error('db down'); }) };
  await expect(queueXeroPaymentSync({ events: [{ eventCategory: 'INVOICE', tenantId: 't' }] }, { pool, RJ: {} })).resolves.toBeUndefined();
});

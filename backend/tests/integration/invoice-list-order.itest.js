'use strict';

/**
 * The invoice list orders invoice numbers as numbers (6 Dec 2026): INV-10 comes
 * after INV-9, not between INV-1 and INV-2 as text order put it.
 */
const { db, truncateAll, seedOrganisation, closePool } = require('./helpers');
const Life = require('../../billing/invoice-lifecycle');

beforeEach(async () => { await truncateAll(); });
afterAll(async () => { await closePool(); });

async function invoice(orgId, number, issueDate = '2026-12-01') {
  await db.pool.query(
    `INSERT INTO invoices (organisation_id, invoice_number, client_id, payer_key, issue_date) VALUES ($1, $2, 'c1', 'p1', $3)`,
    [orgId, number, issueDate]);
}

test('same issue date: newest number first, in number order', async () => {
  const org = await seedOrganisation();
  for (const n of ['INV-1', 'INV-2', 'INV-9', 'INV-10', 'INV-11', 'INV-100']) await invoice(org.id, n);
  const { invoices } = await Life.listInvoices(db.pool, org.id, {});
  expect(invoices.map((i) => i.invoice_number)).toEqual(['INV-100', 'INV-11', 'INV-10', 'INV-9', 'INV-2', 'INV-1']);
});

test('sorting by number, both ways, is numeric', async () => {
  const org = await seedOrganisation();
  for (const n of ['INV-9', 'INV-10', 'INV-2135', 'INV-1']) await invoice(org.id, n);
  const asc = await Life.listInvoices(db.pool, org.id, { sort: 'number', dir: 'asc' });
  expect(asc.invoices.map((i) => i.invoice_number)).toEqual(['INV-1', 'INV-9', 'INV-10', 'INV-2135']);
  const desc = await Life.listInvoices(db.pool, org.id, { sort: 'number', dir: 'desc' });
  expect(desc.invoices.map((i) => i.invoice_number)).toEqual(['INV-2135', 'INV-10', 'INV-9', 'INV-1']);
});

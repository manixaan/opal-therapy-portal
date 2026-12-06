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

test('audit E6: Bulk send candidates are in number order too', async () => {
  const org = await seedOrganisation();
  for (const n of ['INV-1', 'INV-11', 'INV-2', 'INV-3']) await invoice(org.id, n);
  await db.pool.query(`UPDATE invoices SET status = 'READY' WHERE organisation_id = $1`, [org.id]);
  const D = require('../../billing/invoice-delivery');
  for (let t = 0; t < 3; t++) expect((await D.unsentFinal(db.pool, org.id)).map(i => i.invoice_number)).toEqual(['INV-1', 'INV-2', 'INV-3', 'INV-11']);
});

test('audit E7: % _ and backslash are searched literally, in the search box and the plan manager filter', async () => {
  const org = await seedOrganisation();
  for (const n of ['INV-1', 'INV-2', 'INV_3']) await invoice(org.id, n);
  await db.pool.query(`UPDATE invoices SET payer_name = 'Plan Co' WHERE organisation_id = $1`, [org.id]);
  expect((await Life.listInvoices(db.pool, org.id, { q: '%' })).total).toBe(0);
  expect((await Life.listInvoices(db.pool, org.id, { q: '\\' })).total).toBe(0);
  expect((await Life.listInvoices(db.pool, org.id, { q: '_' })).invoices.map(i => i.invoice_number)).toEqual(['INV_3']);
  expect((await Life.listInvoices(db.pool, org.id, { payer: '%' })).total).toBe(0);
  expect((await Life.listInvoices(db.pool, org.id, { q: 'inv-' })).total).toBe(2);
});

test('audit E2: pages reach every invoice, and the total is right on any page', async () => {
  const org = await seedOrganisation();
  for (let n = 1; n <= 7; n++) await invoice(org.id, `INV-${n}`);
  const p1 = await Life.listInvoices(db.pool, org.id, { sort: 'number', dir: 'asc', limit: 3, offset: 0 });
  const p3 = await Life.listInvoices(db.pool, org.id, { sort: 'number', dir: 'asc', limit: 3, offset: 6 });
  expect(p1).toMatchObject({ total: 7 });
  expect(p1.invoices.map(i => i.invoice_number)).toEqual(['INV-1', 'INV-2', 'INV-3']);
  expect(p3.invoices.map(i => i.invoice_number)).toEqual(['INV-7']);
  expect((await Life.listInvoices(db.pool, org.id, { limit: 3, offset: 1000000 })).total).toBe(7);
});

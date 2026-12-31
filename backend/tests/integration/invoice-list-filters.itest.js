'use strict';

/**
 * Invoices list filters (owner, 7 Dec 2026): session date (the date the work was
 * done, from live lines), due date, payer type, sent, Xero and amount — alongside
 * the existing issue-date filter. "Prepare selected period" lands on the list
 * filtered by session date, so that filter must find exactly that period's work.
 */
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const Life = require('../../billing/invoice-lifecycle');

beforeEach(async () => { await truncateAll(); });
afterAll(async () => { await closePool(); });

async function invoice(orgId, number, { issue = '2026-12-01', due = '2026-12-08', total = 100, payerType = 'PLAN_MANAGER', sent = 'NOT_SENT' } = {}) {
  const { rows: [i] } = await db.pool.query(
    `INSERT INTO invoices (organisation_id, invoice_number, client_id, payer_key, issue_date, due_date, total, payer_type, sent_status)
     VALUES ($1, $2, 'c1', 'p1', $3, $4, $5, $6, $7) RETURNING id`,
    [orgId, number, issue, due, total, payerType, sent]);
  return i.id;
}
async function line(orgId, invoiceId, serviceDate, status = 'ACTIVE') {
  await db.pool.query(
    `INSERT INTO invoice_lines (invoice_id, organisation_id, component, line_status, service_date, description, quantity, unit_price, amount)
     VALUES ($1, $2, 'MANUAL', $3, $4, 'Work', 1, 100, 100)`, [invoiceId, orgId, status, serviceDate]);
}
const numbers = r => r.invoices.map(i => i.invoice_number).sort();

test('session date finds invoices with live work in the range, whatever their issue date', async () => {
  const org = await seedOrganisation();
  const a = await invoice(org.id, 'INV-1', { issue: '2026-12-07' });
  const b = await invoice(org.id, 'INV-2', { issue: '2026-11-20' });
  const c = await invoice(org.id, 'INV-3', { issue: '2026-12-07' });
  await line(org.id, a, '2026-11-30');
  await line(org.id, b, '2026-12-04');
  await line(org.id, c, '2026-11-23');
  await line(org.id, c, '2026-12-01', 'VOIDED');   // a voided line is not work on this invoice
  const r = await Life.listInvoices(db.pool, org.id, { sessionFrom: '2026-11-30', sessionTo: '2026-12-04' });
  expect(numbers(r)).toEqual(['INV-1', 'INV-2']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { sessionFrom: '2026-12-02' }))).toEqual(['INV-2']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { sessionTo: '2026-11-29' }))).toEqual(['INV-3']);
  // Issue date is a separate filter and combines with it.
  expect(numbers(await Life.listInvoices(db.pool, org.id, { sessionFrom: '2026-11-30', sessionTo: '2026-12-04', from: '2026-12-01' }))).toEqual(['INV-1']);
});

test('due date, payer type, sent, Xero and amount filters', async () => {
  const org = await seedOrganisation();
  const a = await invoice(org.id, 'INV-1', { due: '2026-12-08', total: 50, payerType: 'PLAN_MANAGER', sent: 'SENT' });
  await invoice(org.id, 'INV-2', { due: '2026-12-20', total: 250, payerType: 'PARTICIPANT' });
  await invoice(org.id, 'INV-3', { due: '2026-12-10', total: 900, payerType: 'PLAN_MANAGER', sent: 'FAILED' });
  await db.pool.query(`INSERT INTO xero_invoice_links (organisation_id, invoice_id, xero_tenant_id, invoice_number, idempotency_key, state) VALUES ($1, $2, 't1', 'INV-1', 'k1', 'PUSHED')`, [org.id, a]);

  expect(numbers(await Life.listInvoices(db.pool, org.id, { dueFrom: '2026-12-09', dueTo: '2026-12-15' }))).toEqual(['INV-3']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { payerType: 'PARTICIPANT' }))).toEqual(['INV-2']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { payerType: 'NOT_A_TYPE' }))).toEqual(['INV-1', 'INV-2', 'INV-3']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { sent: 'sent' }))).toEqual(['INV-1']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { sent: 'unsent' }))).toEqual(['INV-2', 'INV-3']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { sent: 'failed' }))).toEqual(['INV-3']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { xero: 'pushed' }))).toEqual(['INV-1']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { xero: 'none' }))).toEqual(['INV-2', 'INV-3']);
  expect(numbers(await Life.listInvoices(db.pool, org.id, { minTotal: '100', maxTotal: '500' }))).toEqual(['INV-2']);
});

test('each row says why its Xero copy failed, and whether a send or copy started and never finished', async () => {
  const org = await seedOrganisation();
  const link = (id, n, state, error, age) => db.pool.query(
    `INSERT INTO xero_invoice_links (organisation_id, invoice_id, xero_tenant_id, invoice_number, idempotency_key, state, last_error, updated_at)
     VALUES ($1, $2, 't1', $3, $3, $4, $5, NOW() - $6::interval)`, [org.id, id, n, state, error, age]);
  const sending = (id, age) => db.pool.query(`UPDATE invoices SET email_attempted_at = NOW() - $2::interval WHERE id = $1`, [id, age]);
  await link(await invoice(org.id, 'INV-1'), 'INV-1', 'FAILED', 'Set the code', '1 minute');
  await link(await invoice(org.id, 'INV-2'), 'INV-2', 'PENDING', null, '1 minute');
  await link(await invoice(org.id, 'INV-3'), 'INV-3', 'PENDING', null, '6 minutes');
  await sending(await invoice(org.id, 'INV-4', { sent: 'SENDING' }), '1 minute');
  await sending(await invoice(org.id, 'INV-5', { sent: 'SENDING' }), '11 minutes');
  await invoice(org.id, 'INV-6', { sent: 'SENT' });
  const r = await Life.listInvoices(db.pool, org.id, {});
  const by = Object.fromEntries(r.invoices.map(i => [i.invoice_number, [i.xero_error, i.xero_unfinished, i.send_unfinished]]));
  expect(by).toEqual({
    'INV-1': ['Set the code', false, false], 'INV-2': [null, false, false], 'INV-3': [null, true, false],
    'INV-4': [null, false, false], 'INV-5': [null, false, true], 'INV-6': [null, false, false],
  });
});

describe('route', () => {
  function buildApp() {
    const app = express();
    app.use(bodyParser.json());
    app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
    app.use('/', require('../../auth'));
    app.use('/', require('../../invoicing-routes'));
    return app;
  }
  async function login(app, role, orgId) {
    const user = await seedUser({ password_hash: await bcrypt.hash('InvPass1!', 4), role, organisation_id: orgId });
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password: 'InvPass1!' })).status).toBe(200);
    return agent;
  }

  test('owner filters by session date; bad dates and amounts are refused; a therapist is refused', async () => {
    const org = await seedOrganisation();
    const a = await invoice(org.id, 'INV-1');
    await line(org.id, a, '2026-11-30');
    await invoice(org.id, 'INV-2');
    const app = buildApp();
    const owner = await login(app, 'owner', org.id);
    const ok = await owner.get('/api/invoicing/invoices?sessionFrom=2026-11-30&sessionTo=2026-12-04');
    expect(ok.status).toBe(200);
    expect(ok.body.invoices.map(i => i.invoice_number)).toEqual(['INV-1']);
    expect((await owner.get('/api/invoicing/invoices?sessionFrom=2026-02-30')).status).toBe(400);
    expect((await owner.get('/api/invoicing/invoices?dueTo=nope')).status).toBe(400);
    expect((await owner.get('/api/invoicing/invoices?minTotal=1;drop')).status).toBe(400);
    const therapist = await login(app, 'therapist', org.id);
    expect((await therapist.get('/api/invoicing/invoices?sessionFrom=2026-11-30')).status).toBe(403);
  });
});

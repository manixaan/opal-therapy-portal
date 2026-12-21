'use strict';

let mockUser = null;
jest.mock('../database', () => ({ pool: { query: jest.fn() } }));
jest.mock('../permissions', () => {
  const actual = jest.requireActual('../permissions');
  return { ...actual, requireAuth: (req, res, next) => {
    if (!mockUser) return res.status(401).json({ error: 'Not authenticated' });
    req.user = mockUser; next();
  } };
});

const request = require('supertest');
const express = require('express');
const { pool } = require('../database');
const router = require('../event-billing-status-routes');
const { mapInvoiceStatus, summarise } = router;

const app = express(); app.use(router);
const URL = '/api/invoicing/event-billing-status?from=2026-11-30&to=2026-12-06';
const owner = { id: 'u1', role: 'owner', organisation_id: 'org1' };

beforeEach(() => { pool.query.mockReset(); mockUser = null; });

test('401 signed out, 403 without manage_billing, and no query runs', async () => {
  expect((await request(app).get(URL)).status).toBe(401);
  mockUser = { id: 'u2', role: 'therapist', organisation_id: 'org1' };
  expect((await request(app).get(URL)).status).toBe(403);
  expect(pool.query).not.toHaveBeenCalled();
});

test('400 on bad or too-wide ranges', async () => {
  mockUser = owner;
  expect((await request(app).get('/api/invoicing/event-billing-status?from=x&to=2026-12-01')).status).toBe(400);
  expect((await request(app).get('/api/invoicing/event-billing-status?from=2026-12-06&to=2026-12-01')).status).toBe(400);
  expect((await request(app).get('/api/invoicing/event-billing-status?from=2026-01-01&to=2026-12-01')).status).toBe(400);
});

test('billable events map to none/draft/sent; non-billable without lines are absent', async () => {
  mockUser = owner;
  pool.query.mockResolvedValueOnce({ rows: [{ timezone: 'Australia/Perth' }] }).mockResolvedValueOnce({ rows: [
    { event_id: 'a', billable: true, invoices: null },
    { event_id: 'b', billable: true, invoices: [{ invoiceNumber: 'INV-1', status: 'DRAFT', sentStatus: 'NOT_SENT' }] },
    { event_id: 'c', billable: true, invoices: [{ invoiceNumber: 'INV-2', status: 'SENT', sentStatus: 'SENT' }] },
    { event_id: 'd', billable: false, invoices: null },
  ] });
  const res = await request(app).get(URL);
  expect(res.status).toBe(200);
  expect(res.body.events).toEqual([
    { eventId: 'a', status: 'none', invoiceNumber: null },
    { eventId: 'b', status: 'draft', invoiceNumber: 'INV-1' },
    { eventId: 'c', status: 'sent', invoiceNumber: 'INV-2' },
  ]);
  const [sql, params] = pool.query.mock.calls[1];
  expect(params).toEqual(['org1', '2026-11-30', '2026-12-06', 'Australia/Perth']);
  expect(sql).toMatch(/event_block_reviews/);
  expect(sql).toMatch(/line_status = 'ACTIVE'/);
  expect(sql).not.toMatch(/INSERT|UPDATE|DELETE/);
});

test('status mapping covers today\'s and future lifecycle values', () => {
  expect(mapInvoiceStatus('DRAFT')).toBe('draft');
  expect(mapInvoiceStatus('NEEDS_ATTENTION')).toBe('draft');
  expect(mapInvoiceStatus('READY', 'NOT_SENT')).toBe('finalised');
  expect(mapInvoiceStatus('FINALISED')).toBe('finalised');
  expect(mapInvoiceStatus('READY', 'SENT')).toBe('sent');
  expect(mapInvoiceStatus('PART_PAID')).toBe('sent');
  expect(mapInvoiceStatus('PAID')).toBe('paid');
  expect(mapInvoiceStatus('VOID')).toBeNull();
  expect(summarise([{ status: 'VOID', invoiceNumber: 'X' }, { status: 'DRAFT', invoiceNumber: 'Y' }]))
    .toEqual({ status: 'draft', invoiceNumber: 'Y' });
});

describe('calendar-bill-icon.js', () => {
  const { JSDOM } = require('jsdom');
  const JS = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/current/calendar-bill-icon.js'), 'utf8');
  test('icons are added, recoloured in place, and removed only for non-billable tiles', () => {
    const dom = new JSDOM('<div class="cal-grid"><div class="session" data-id="E-a"><span class="s-title">A</span></div>' +
      '<div class="session" data-id="E-b"></div><div class="session" data-id="S-MON-x"></div></div>', { runScripts: 'outside-only' });
    dom.window.fetch = () => new Promise(() => {});
    dom.window.eval(JS);
    const { _paint } = dom.window.CalendarBillIcon;
    const doc = dom.window.document;
    _paint({ __complete: true, a: { status: 'draft', invoiceNumber: 'INV-7' } });
    const ico = doc.querySelector('[data-id="E-a"] > .bill-ico');
    expect(ico.dataset.tone).toBe('draft');
    expect(ico.title).toBe('In a draft invoice · INV-7');
    expect(doc.querySelector('[data-id="E-b"] > .bill-ico')).toBeNull();
    expect(doc.querySelector('[data-id="E-a"] .s-title').textContent).toBe('A');
    _paint({ __complete: true, a: { status: 'paid', invoiceNumber: 'INV-7' } });
    expect(doc.querySelector('[data-id="E-a"] > .bill-ico')).toBe(ico);       // same node, no flicker
    expect(ico.dataset.tone).toBe('sent');
    expect(ico.title).toBe('Invoice paid · INV-7');
  });
});

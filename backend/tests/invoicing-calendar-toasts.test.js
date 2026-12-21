'use strict';

/**
 * Calendar toasts (owner, 7 Dec 2026): a draft quietly following the calendar
 * says nothing on the Calendar; "no longer matches the calendar" still warns.
 * Loads the real invoicing.js in jsdom and calls its live-update handler.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');

function load() {
  const dom = new JSDOM('<!doctype html><body><section class="view active" id="view-calendar"></section><section class="view" id="view-invoicing"></section></body>',
    { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  const toasts = [];
  w.showToast = (title, body, kind) => toasts.push({ title, body, kind });
  w.fetch = () => new Promise(() => {});   // nothing answers: no request matters here
  w.eval(SRC);
  return { w, toasts };
}

test('a calendar change that updated a draft shows no "Invoice updated" toast on the Calendar', () => {
  const { w, toasts } = load();
  w.InvoicingLive.onUpdated({ invoices: [{ id: 'i1', invoice_number: 'INV-2101', total: '193.99' }], flagged: [] });
  expect(toasts).toEqual([]);
});

test('a finalised or hand-edited line that no longer matches still warns, in red', () => {
  const { w, toasts } = load();
  w.InvoicingLive.onUpdated({ invoices: [{ id: 'i1', invoice_number: 'INV-2101', total: '193.99' }],
    flagged: [{ id: 'b1', issue_type: 'INVOICED_LINE_DIFFERS', invoice_id: 'i2', invoice_number: 'INV-2090' }] });
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toMatchObject({ title: 'INV-2090 no longer matches the calendar', kind: 'warn' });
});

test('fix12 G1-4: one change flagged twice (two rows, then the live poll again) is one red toast, not two', () => {
  const { w, toasts } = load();
  const a = { id: 'b1', issue_type: 'INVOICED_LINE_DIFFERS', invoice_id: 'i2', invoice_number: 'INV-2090' };
  const b = { id: 'b2', issue_type: 'INVOICED_LINE_DIFFERS', invoice_id: 'i2', invoice_number: 'INV-2090' };
  w.InvoicingLive.onUpdated({ invoices: [], flagged: [a, b, a] });
  w.InvoicingLive.onUpdated({ invoices: [], flagged: [a] });
  expect(toasts).toHaveLength(1);
  // Another invoice is its own warning.
  w.InvoicingLive.onUpdated({ invoices: [], flagged: [{ ...a, id: 'b3', invoice_id: 'i3', invoice_number: 'INV-2091' }] });
  expect(toasts.map(t => t.title)).toEqual(['INV-2090 no longer matches the calendar', 'INV-2091 no longer matches the calendar']);
});

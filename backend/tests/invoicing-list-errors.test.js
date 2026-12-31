'use strict';

/**
 * The invoice list's Errors column (31 Dec 2026): a sent invoice that never
 * reached Xero used to read "Sent" under "Sent / Xero". The column now flags
 * only what went wrong. Runs invoicing.js in jsdom; synthetic data only.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const JS = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');

const opened = [];
afterEach(() => { while (opened.length) opened.pop().close(); });
const ID = '11111111-1111-4111-8111-111111111111';
const BASE = { id: ID, invoice_number: 'INV-1', client_name: 'ZZ One', payer_name: 'ZZ Payer', payer_email: 'one@example.test', total: '10.00', amount_paid: '0.00', blocking_issues: 0 };
const READY = { status: 'READY', display_status: 'READY', sent_status: 'NOT_SENT' };
const SENT = { status: 'SENT', display_status: 'OVERDUE', sent_status: 'SENT' };

async function cell(inv) {
  const dom = new JSDOM('<body><div class="tab" data-tab="invoicing"></div><section id="view-invoicing" class="view active"><div class="inv-page" id="inv-root"></div></section><div id="calendar-toolbar"></div></body>',
    { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.APP_USER = { role: 'owner', permissions: [] };
  opened.push(w);
  w.fetch = async (url) => {
    const out = /\/invoices\?/.test(String(url)) ? { invoices: [{ ...BASE, ...inv }], total: 1 } : /\/live/.test(String(url)) ? { seq: 0, pushes: [] } : {};
    return { ok: true, status: 200, json: async () => out, clone() { return this; } };
  };
  w.showToast = () => {};
  w.eval(JS);
  await new Promise((r) => setTimeout(r, 450));
  expect(w.document.querySelector('#inv-list thead th:last-child').textContent).toBe('Errors');
  const td = w.document.querySelector('#inv-list tbody tr td:last-child');
  return { text: td.textContent, flags: [...td.querySelectorAll('.inv-pill.BLOCKING')].map((p) => [p.textContent, p.title]), images: td.querySelectorAll('img').length };
}

test.each([
  ['a draft', { status: 'DRAFT', display_status: 'DRAFT', sent_status: 'NOT_SENT' }],
  ['a draft reverted after a failed copy', { status: 'DRAFT', display_status: 'DRAFT', sent_status: 'NOT_SENT', xero_state: 'FAILED', xero_error: 'x' }],
  ['finalised, not sent yet', READY],
  ['sent and in Xero', { ...SENT, xero_state: 'PUSHED' }],
  ['paid and in Xero', { ...SENT, status: 'PAID', display_status: 'PAID', amount_paid: '10.00', xero_state: 'PUSHED' }],
  ['being sent right now', { ...READY, sent_status: 'SENDING', xero_state: 'PENDING' }],
  ['voided', { status: 'VOID', display_status: 'VOID', sent_status: 'SENT', xero_state: 'VOIDED' }],
])('%s: No errors', async (_n, inv) => {
  const c = await cell(inv);
  expect(c.text).toBe('No errors');
  expect(c.flags).toEqual([]);
});

test.each([
  ['sent, never copied to Xero', SENT, [['Not in Xero', /press Copy to Xero/]]],
  ['paid here, never copied', { ...SENT, status: 'PAID', amount_paid: '10.00' }, [['Not in Xero', /by hand/]]],
  ['Xero refused the copy', { ...READY, xero_state: 'FAILED', xero_error: 'Set the code' }, [['Xero copy failed', /Set the code/]]],
  ['a failed copy Xero may hold', { ...READY, xero_state: 'FAILED', xero_held: true, xero_error: 'No answer' }, [['Check Xero', /No answer/]]],
  ['a copy that never finished', { ...READY, xero_state: 'PENDING', xero_unfinished: true }, [['Check Xero', /did not finish/]]],
  ['in Xero with a problem', { ...SENT, xero_state: 'PUSHED', xero_error: 'Voided in Xero but not in Opal' }, [['Check Xero', /not in Opal/]]],
  ['voided only in Xero', { ...SENT, xero_state: 'VOIDED' }, [['Voided in Xero', /not/]]],
  ['email failed', { ...READY, sent_status: 'FAILED', email_last_error: 'Mailbox refused', xero_state: 'PUSHED' }, [['Email failed', /Mailbox refused/]]],
  ['email never confirmed', { ...READY, sent_status: 'SENDING', send_unfinished: true, xero_state: 'PUSHED' }, [['Email not confirmed', /may or may not/]]],
  ['email and Xero both failed', { ...READY, sent_status: 'FAILED', xero_state: 'FAILED' }, [['Email failed', /./], ['Xero copy failed', /./]]],
])('%s: flagged', async (_n, inv, want) => {
  const c = await cell(inv);
  expect(c.flags.map((f) => f[0])).toEqual(want.map((f) => f[0]));
  want.forEach((f, k) => expect(c.flags[k][1]).toMatch(f[1]));
  expect(c.text).not.toContain('No errors');
});

test('an error from Xero is escaped', async () => {
  const c = await cell({ ...READY, xero_state: 'FAILED', xero_error: '"><img src=x>' });
  expect(c.images).toBe(0);
  expect(c.flags).toEqual([['Xero copy failed', '"><img src=x>']]);
});

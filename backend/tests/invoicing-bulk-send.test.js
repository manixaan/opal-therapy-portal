'use strict';

/**
 * Bulk send on the Invoicing screen (31 Dec 2026). Its "Send ticked" button
 * shared the action name "bulk-go" with the ticked-list Finalise / Void /
 * Delete popup, so pressing it ran that popup's code and sent nothing.
 * Runs invoicing.js in jsdom against a scripted server; synthetic data only.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const JS = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');

const opened = [];
afterEach(() => { while (opened.length) opened.pop().close(); });   // stops the screen's timers
const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const CANDIDATES = [
  { id: A, invoice_number: 'INV-1', client_name: 'ZZ One', payer_email: 'one@example.test', total: '10.00', held: false },
  { id: B, invoice_number: 'INV-2', client_name: 'ZZ Two', payer_email: 'two@example.test', total: '20.00', held: false },
  { id: C, invoice_number: 'INV-3', client_name: 'ZZ Three', payer_email: null, total: '30.00', held: false },
];
const DRAFT = { id: A, invoice_number: 'INV-1', client_name: 'ZZ One', payer_email: 'one@example.test', total: '10.00', status: 'DRAFT', display_status: 'DRAFT', sent_status: 'NOT_SENT', blocking_issues: 0 };

async function page() {
  const dom = new JSDOM('<body><div class="tab" data-tab="invoicing"></div><section id="view-invoicing" class="view active"><div class="inv-page" id="inv-root"></div></section><div id="calendar-toolbar"></div></body>',
    { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.APP_USER = { role: 'owner', permissions: [] };
  opened.push(w);
  const calls = [];
  w.fetch = async (url, opt) => {
    const method = (opt && opt.method) || 'GET';
    url = String(url);
    const body = opt && opt.body ? JSON.parse(opt.body) : null;
    calls.push({ method, url, body });
    let out = {};
    if (/\/bulk-send\/candidates$/.test(url)) out = { invoices: CANDIDATES };
    else if (/\/invoices\/send-batch$/.test(url)) out = { sent: body.ids.length, skipped: 0, failed: 0, results: body.ids.map((id) => ({ id, number: 'INV-1', outcome: 'sent', to: 'one@example.test' })) };
    else if (/\/invoices\/bulk$/.test(url)) out = { done: body.ids.length, failed: 0, results: body.ids.map((id) => ({ id, number: 'INV-1', ok: true })) };
    else if (/\/invoices\?/.test(url)) out = { invoices: [DRAFT], total: 1 };
    else if (/\/live/.test(url)) out = { seq: 0, pushes: [] };
    return { ok: true, status: 200, json: async () => out, clone() { return this; } };
  };
  w.showToast = () => {};
  w.eval(JS);
  const q = (sel) => w.document.querySelector(sel);
  const click = async (sel) => { q(sel).dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await flush(20); };
  await flush(450);
  return { w, q, click, posts: () => calls.filter((c) => c.method !== 'GET') };
}
const SEND = '#inv-modal-foot .btn.primary';

test('Bulk send opens a popup and sends nothing until Send ticked is pressed; Cancel sends nothing', async () => {
  const t = await page();
  await t.click('[data-inv="bulk-send"]');
  expect(t.q(SEND).textContent).toBe('Send ticked');
  expect(t.q(`[data-bulk="${C}"]`).disabled).toBe(true);   // no email address
  await t.click('#inv-modal-foot [data-inv="close-modal"]');
  expect(t.q('#inv-backdrop')).toBeNull();
  expect(t.posts()).toHaveLength(0);
});

test('Send ticked sends exactly the ticked invoices, once, and shows the outcome', async () => {
  const t = await page();
  await t.click('[data-inv="bulk-send"]');
  t.q(`[data-bulk="${B}"]`).checked = false;
  await t.click(SEND);
  expect(t.posts().map((c) => [c.url.replace(/^.*\/invoices/, ''), c.body])).toEqual([['/send-batch', { ids: [A] }]]);
  expect(t.q('#inv-send-result').textContent).toContain('1 sent');
});

test('nothing ticked: says so and sends nothing', async () => {
  const t = await page();
  await t.click('[data-inv="bulk-send"]');
  [A, B].forEach((id) => { t.q(`[data-bulk="${id}"]`).checked = false; });
  await t.click(SEND);
  expect(t.posts()).toHaveLength(0);
  expect(t.q('#inv-send-result').textContent).toContain('Tick at least one invoice to send.');
});

test('the ticked-list Finalise popup still finalises and never sends', async () => {
  const t = await page();
  const box = t.q('#inv-list .inv-sel-row');
  box.checked = true;
  box.dispatchEvent(new t.w.Event('change', { bubbles: true }));
  await flush(10);
  await t.click('[data-inv="bulk-open"][data-kind="finalise"]');
  await t.click('#inv-bulk-go');
  expect(t.posts().map((c) => [c.url.replace(/^.*\/invoices/, ''), c.body])).toEqual([['/bulk', { action: 'finalise', ids: [A] }]]);
});

test('no action name is handled twice in the click switch (the second would never run)', () => {
  const from = JS.indexOf('switch (a) {');
  expect(from).toBeGreaterThan(-1);
  const names = JS.slice(from).split('\n').filter((l) => /^ {8}case '/.test(l))
    .flatMap((l) => [...l.matchAll(/case '([^']+)':/g)].map((m) => m[1]));
  expect(names.length).toBeGreaterThan(50);
  expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
});

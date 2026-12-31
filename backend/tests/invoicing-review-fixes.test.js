'use strict';

/**
 * Faults found by the 31 Dec 2026 review of the Invoicing page, each clicked
 * through in jsdom: a typed search had no way to be cleared, "Update payments
 * from Xero" gave no answer, tall pop-ups slid under the top menu, and three
 * messages said a voided invoice's work goes back on a draft by itself.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');
const JS = read('frontend/current/invoicing.js');

const opened = [];
afterEach(() => { while (opened.length) opened.pop().close(); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function page({ invoices = [], sync = {} } = {}) {
  const dom = new JSDOM('<body><nav class="tabs"><div class="tab" data-tab="invoicing"></div></nav><section id="view-invoicing" class="view active"><div class="inv-page" id="inv-root"></div></section><div id="calendar-toolbar"></div></body>',
    { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.APP_USER = { role: 'owner', permissions: [] };
  opened.push(w);
  w.fetch = async (url) => {
    const u = String(url);
    const out = /\/invoices\?/.test(u) ? { invoices, total: invoices.length } : /sync-payments/.test(u) ? sync : /\/live/.test(u) ? { seq: 0, pushes: [] } : {};
    return { ok: true, status: 200, json: async () => out, clone() { return this; } };
  };
  w.showToast = () => {};
  w.eval(JS);
  await wait(450);
  return { w, $: (s) => w.document.querySelector(s), type: (s, v) => { const el = w.document.querySelector(s); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); } };
}

test('a typed search can be cleared, and a search with no match says so', async () => {
  const { $, type } = await page();
  expect($('#inv-list').textContent).toMatch(/No invoices here yet.*Complete invoicing/);
  expect($('#inv-filterbar [data-inv="clear-filters"]')).toBeNull();
  const box = $('#inv-f-q');
  type('#inv-f-q', 'zzzz');
  expect($('#inv-f-q')).toBe(box);   // same box: the cursor stays in it
  expect($('#inv-filterbar [data-inv="clear-filters"]')).not.toBeNull();
  await wait(350);
  expect($('#inv-list').textContent).toMatch(/No invoices match these filters/);
  $('#inv-list [data-inv="clear-filters"]').click();
  await wait(100);
  expect($('#inv-f-q').value).toBe('');
  expect($('#inv-filterbar [data-inv="clear-filters"]')).toBeNull();
});

test.each([
  [{ checked: 3, updated: 1 }, '1 updated from Xero'],
  [{ checked: 3, updated: 0 }, 'Checked 3 — no changes'],
  [{ checked: 0, updated: 0 }, 'No invoices to check'],
])('Update payments from Xero answers on the button: %j', async (sync, words) => {
  const { $ } = await page({ sync });
  $('[data-inv="xero-payments"]').click();
  await wait(60);
  expect($('[data-inv="xero-payments"]').textContent).toBe(words);
  expect($('[data-inv="xero-payments"]').disabled).toBe(false);
});

test('a pop-up is kept below the top menu', async () => {
  const { w, $ } = await page();
  $('.tabs').getBoundingClientRect = () => ({ bottom: 101 });
  $('[data-inv="complete"]').click();
  await wait(30);
  expect(w.document.getElementById('inv-backdrop').style.getPropertyValue('--inv-under')).toBe('101px');
  const css = read('frontend/current/invoicing.css');
  expect(css).toMatch(/\.inv-backdrop \{[^}]*padding: calc\(var\(--inv-under, 0px\) \+ 16px\)/);
  expect(css).toMatch(/\.inv-modal \{[^}]*max-height: 100%/);
});

test('no message promises that Void puts the work back on a draft by itself (owner: Restore or Complete invoicing does)', () => {
  for (const src of [JS, read('backend/billing/invoice-delivery.js')]) {
    expect(src).not.toMatch(/its work goes back on a draft/);
    expect(src).toMatch(/then press Restore in Voided \(or run Complete invoicing\)/);
  }
});

test('Save profile brings its answer into view (it sits at the end of a long form)', () => {
  const fn = JS.slice(JS.indexOf('async function saveClient('), JS.indexOf('// ── Payer directory'));
  expect(fn).toMatch(/inv-ok[\s\S]*inv-error[\s\S]*msg\.scrollIntoView\(/);
});

test('following a line to the calendar moves to its week even when the event is already loaded', async () => {
  const { w } = await page();
  const src = JS.slice(JS.indexOf('    function showWeekOf('), JS.indexOf('    function mark(hit, o)'));
  const el = { isConnected: false };
  const run = new Function('went', 'marked', 'el', 'window', `var on = true, pickedEvent, pickedTravel;
    function sessionFor() { return { s: { element: el } }; }
    function mark(h) { marked.push(h); }
    ${src}
    return selectEvent;`);
  const went = [], marked = [];
  run(went, marked, el, { gotoWeekOf: (d) => { went.push(d); el.isConnected = true; } })('ev-1', '2026-12-16');
  expect(went).toEqual(['2026-12-16']);
  expect(marked).toHaveLength(1);
  w.close();
});

test('an organisation is greeted by its whole name, a person by first name', () => {
  const { defaultEmail } = require('../billing/invoice-delivery');
  const hi = (payer_name, payer_type) => defaultEmail({ payer_name, payer_type, client_name: 'Zed Client', invoice_number: 'INV-1', total: '10.00', amount_paid: '0' }, { name: 'Opal' }).body.split('\n')[0];
  expect(hi('24 Seven Plan Management', 'PLAN_MANAGER')).toBe('Hi 24 Seven Plan Management,');
  expect(hi('Mia Robinson', 'PARTICIPANT')).toBe('Hi Mia,');
  expect(hi('', 'PARTICIPANT')).toBe('Hi Zed,');
});

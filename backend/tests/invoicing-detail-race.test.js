'use strict';

/**
 * The invoice page after an action shows the invoice as it is AFTER the action
 * (6 Dec 2026). On production, Finalise succeeded ("Invoice finalised") but the
 * page drew the pre-finalise draft: a read the live updates had started while
 * the long finalise POST was running was handed to the refresh that followed,
 * and older answers could land on top of newer ones.
 *
 * Runs invoicing.js in jsdom with a scripted server: every request waits until
 * the test answers it, so the exact interleaving is reproduced.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const JS = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const ID = '11111111-1111-4111-8111-111111111111';

function detail(status) {
  return {
    invoice: { id: ID, invoice_number: 'INV-2135', status, total: '193.99', subtotal: '193.99', amount_paid: '0', sent_status: 'NOT_SENT',
      payer_name: 'ZZ Test Payer', payer_email: 'test@example.test', client_id: 'c1', client_name: 'Client Ann',
      issue_date: '2026-12-06', due_date: '2026-12-20', finalised_at: status === 'DRAFT' ? null : '2026-12-06T07:00:00Z' },
    business: {}, lines: [], issues: [],
  };
}

function page() {
  const dom = new JSDOM('<body><div class="tab" data-tab="invoicing"></div><section id="view-invoicing" class="view active"><div class="inv-page" id="inv-root"></div></section><div id="calendar-toolbar"></div></body>',
    { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  const pending = [];   // { method, url, resolve }
  w.fetch = (url, opt) => new Promise((resolve) => {
    const method = (opt && opt.method) || 'GET';
    const reply = (body, status = 200) => resolve({ ok: status < 400, status, json: async () => body, clone() { return this; } });
    url = String(url);
    if (/\/invoices\/[0-9a-f-]{36}(\?|$)/.test(url) || /\/finalise$|\/revert$/.test(url)) pending.push({ method, url, reply });
    else if (/\/live/.test(url)) reply({ seq: 0, pushes: [] });
    else reply({});
  });
  w.portalConfirm = async () => true;
  w.portalPrompt = async () => 'test';
  w.showToast = () => {};
  w.eval(JS);
  const take = (re, method = 'GET') => {
    const i = pending.findIndex((p) => p.method === method && re.test(p.url));
    if (i < 0) throw new Error(`no pending ${method} ${re} (pending: ${pending.map((p) => p.method + ' ' + p.url).join(', ')})`);
    return pending.splice(i, 1)[0];
  };
  const click = (sel) => w.document.querySelector(sel).dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const buttons = () => Array.from(w.document.querySelectorAll('#inv-section .btn')).map((b) => b.textContent.trim());
  return { w, take, click, buttons, pending };
}

async function openDraft(t) {
  await flush(450);   // past the load-time boot
  const opener = t.w.document.createElement('button');
  opener.setAttribute('data-inv', 'open'); opener.setAttribute('data-id', ID); opener.id = 'opener';
  t.w.document.getElementById('inv-root').appendChild(opener);
  t.click('#opener');
  await flush();
  t.take(new RegExp(`/invoices/${ID}$`)).reply(detail('DRAFT'));
  await flush();
  expect(t.buttons()).toContain('Finalise');
}

test('Finalise → a read started during the POST answers last with the old draft → the page still shows it finalised', async () => {
  const t = page();
  await openDraft(t);

  t.click('#inv-section [data-inv="finalise"]');
  await flush();
  const fin = t.take(/\/finalise$/, 'POST');
  expect(t.buttons()).toContain('Finalising…');

  // A live update for this invoice arrives mid-finalise: it must not redraw (and reset "Finalising…") now.
  t.w.InvoicingLive.onUpdated({ invoices: [{ id: ID, invoice_number: 'INV-2135' }] });
  await flush();
  expect(t.buttons()).toContain('Finalising…');

  fin.reply({ status: 'READY' });
  // Every read of the invoice that was started before Finalise committed answers DRAFT (it read
  // the row before the commit); every read started after answers READY. Answer them in order.
  const startedBefore = t.pending.filter((p) => p.method === 'GET' && p.url.includes(ID));
  await flush();
  const startedAfter = t.pending.filter((p) => p.method === 'GET' && p.url.includes(ID) && !startedBefore.includes(p));
  startedAfter.forEach((r) => r.reply(detail('READY')));
  await flush();
  startedBefore.forEach((r) => r.reply(detail('DRAFT')));
  await flush(20);
  t.pending.filter((p) => p.method === 'GET' && p.url.includes(ID)).forEach((r) => r.reply(detail('READY')));
  await flush(20);

  const b = t.buttons();
  expect(b).not.toContain('Finalise');
  expect(b).not.toContain('Finalising…');
  expect(b).toEqual(expect.arrayContaining(['Revert', 'Email invoice', 'Send SMS']));
});

test('an older read answering after a newer one never overwrites the page', async () => {
  const t = page();
  await openDraft(t);
  // Two refreshes in a row (e.g. two live updates): the first read is slow.
  t.w.InvoicingLive.onUpdated({ invoices: [{ id: ID, invoice_number: 'INV-2135' }] });
  await flush();
  const first = t.take(new RegExp(`/invoices/${ID}$`));
  t.w.InvoicingLive.onUpdated({ invoices: [{ id: ID, invoice_number: 'INV-2135' }] });
  await flush();
  const second = t.take(new RegExp(`/invoices/${ID}$`));   // a new read, not the slow one reused
  second.reply(detail('READY'));
  await flush();
  first.reply(detail('DRAFT'));
  await flush(20);
  expect(t.buttons()).toEqual(expect.arrayContaining(['Revert', 'Email invoice']));
  expect(t.buttons()).not.toContain('Finalise');
});

test('a live update that arrived during an action is caught up when the action ends', async () => {
  const t = page();
  await openDraft(t);
  t.w.portalConfirm = async () => false;   // the owner cancels the Finalise confirm…
  t.click('#inv-section [data-inv="finalise"]');
  // …while a live update for this invoice arrives
  t.w.InvoicingLive.onUpdated({ invoices: [{ id: ID, invoice_number: 'INV-2135' }] });
  await flush(10);
  expect(t.pending.some((p) => p.method === 'GET' && p.url.includes(ID))).toBe(true);
});

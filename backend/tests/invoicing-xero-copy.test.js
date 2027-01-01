'use strict';

/**
 * Copy to Xero and Billing settings on the Invoicing screen (23 Dec 2026).
 * Runs invoicing.js in jsdom against a scripted server; synthetic data only.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const JS = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');

const opened = [];
afterEach(() => { while (opened.length) opened.pop().close(); });   // stops the screen's timers
const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const ID = '11111111-1111-4111-8111-111111111111';
const SETTINGS = { invoicePrefix: 'INV-', nextInvoiceNumber: 7, invoiceNumberPadding: 0, businessName: null, abn: '49 699 791 958',
  paymentDetails: 'Line 1\r\nLine 2', sessionDescription: 'Session', defaultTaxTreatment: 'GST_FREE', defaultTripAllocationMethod: 'EQUAL_PER_CLIENT',
  completionRule: 'PAST_CONFIRMED', timezone: 'Australia/Perth', autoDraftsEnabled: true, sploseInvoiceCheck: true,
  xeroSalesAccountCode: null, xeroTaxTypeGstFree: 'EXEMPTOUTPUT', xeroTaxTypeGst: 'OUTPUT' };

async function page(inv = {}, user = { role: 'owner', permissions: [] }) {
  const dom = new JSDOM('<body><div class="tab" data-tab="invoicing"></div><section id="view-invoicing" class="view active"><div class="inv-page" id="inv-root"></div></section><div id="calendar-toolbar"></div></body>',
    { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.APP_USER = user;
  opened.push(w);
  const calls = [], held = [];
  const t = { w, calls, held, settings: { ...SETTINGS }, putReply: [{}, 200] };
  w.fetch = (url, opt) => new Promise((resolve, reject) => {
    const method = (opt && opt.method) || 'GET';
    url = String(url);
    const reply = (body, status = 200) => resolve({ ok: status < 400, status, json: async () => body, clone() { return this; } });
    calls.push({ method, url, body: opt && opt.body ? JSON.parse(opt.body) : null });
    if (/\/xero$/.test(url)) held.push({ reply, reject });
    else if (/\/settings$/.test(url) && method === 'PUT') reply(...t.putReply);
    else if (/\/settings$/.test(url)) reply({ settings: t.settings, organisation: {}, rateCards: [], mmmDataset: null, nextInvoiceNumberPreview: 'INV-7' });
    else if (url.endsWith('/invoices/' + ID)) {
      reply({ invoice: { id: ID, invoice_number: 'INV-6', status: 'SENT', total: '193.99', subtotal: '193.99', amount_paid: '0', sent_status: 'SENT', sent_via: 'email',
        sent_at: '2026-12-20T01:00:00Z', payer_name: 'ZZ <b>Payer</b>', payer_email: 'test@example.test', client_name: 'ZZ Client', issue_date: '2026-12-20',
        due_date: '2026-12-27', finalised_at: '2026-12-20T01:00:00Z', ...inv }, business: {}, lines: [], issues: [] });
    } else if (/\/live/.test(url)) reply({ seq: 0, pushes: [] });
    else reply({});
  });
  w.portalConfirm = async () => true;
  t.toasts = []; w.showToast = (...a) => t.toasts.push(a);
  w.eval(JS);
  t.q = (sel) => w.document.querySelector(sel);
  t.click = async (sel) => { t.q(sel).dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await flush(10); };
  t.posts = (re) => calls.filter((c) => c.method !== 'GET' && re.test(c.url));
  await flush(450);
  return t;
}
async function open(t) {
  const b = t.w.document.createElement('button');
  b.setAttribute('data-inv', 'open'); b.setAttribute('data-id', ID); b.id = 'opener';
  t.q('#inv-root').appendChild(b);
  await t.click('#opener'); await flush(20);
}
const COPY = '#inv-section [data-inv="xero-copy"]', GO = '#inv-backdrop [data-inv="xero-push"]';

describe('Copy to Xero button', () => {
  test.each([
    ['sent, never copied', {}, true],
    ['sent, an earlier copy failed', { xero_state: 'FAILED', xero_held: true }, true],
    ['already in Xero', { xero_state: 'PUSHED', xero_held: true }, false],
    ['voided in Xero', { xero_state: 'VOIDED' }, false],
    ['not sent yet', { status: 'READY', sent_status: 'NOT_SENT', sent_at: null }, false],
    ['a send in progress', { sent_status: 'SENDING' }, false],
    ['payments recorded here', { status: 'PART_PAID', amount_paid: '10.00' }, false],
    ['a draft', { status: 'DRAFT', sent_status: 'NOT_SENT', sent_at: null, finalised_at: null }, false],
  ])('%s', async (_n, inv, shown) => {
    const t = await page(inv); await open(t);
    expect(!!t.q(COPY)).toBe(shown);
  });

  test('asks first; a double click makes one request; no email or SMS request is ever made', async () => {
    const t = await page(); await open(t);
    await t.click(COPY);
    expect(t.held).toHaveLength(0);                                     // opening the question copies nothing
    expect(t.q('#inv-modal-body').textContent).toMatch(/INV-6 \(\$193\.99, .*Nothing is emailed.*different number/s);
    expect(t.q('#inv-modal-body').innerHTML).toContain('ZZ &lt;b&gt;Payer&lt;/b&gt;');
    const go = t.q(GO);
    go.click(); go.click(); await flush(10);
    expect(t.posts(/\/xero$/)).toHaveLength(1);
    expect(go.disabled).toBe(true);
    t.held[0].reply({ state: 'PUSHED' }); await flush(20);
    expect(t.q('#inv-backdrop')).toBeNull();
    expect(t.posts(/./).map((c) => c.url.replace(/^.*\/invoices/, ''))).toEqual([`/${ID}/xero`]);
  });

  test('Cancel copies nothing, and the dialog is the only way to the copy request', async () => {
    const t = await page(); await open(t);
    expect(t.q('[data-inv="xero-push"]')).toBeNull();
    await t.click(COPY);
    await t.click('#inv-backdrop .btn[data-inv="close-modal"]');
    expect(t.q('#inv-backdrop')).toBeNull();
    expect(t.posts(/./)).toHaveLength(0);
    expect(JS.match(/data-inv="xero-push"/g)).toHaveLength(1);
    expect(JS.match(/\/xero'/g)).toHaveLength(1);
  });

  test('no account code: says so in the pop-up and opens Billing settings', async () => {
    const t = await page(); await open(t);
    await t.click(COPY); await t.click(GO);
    t.held[0].reply({ error: 'Set the Xero sales account code in Billing settings first', code: 'XERO_NOT_SET_UP' }, 409); await flush(20);
    expect(t.q('#inv-xero-msg [role="alert"]').textContent).toMatch(/sales account code in Billing settings first\. Nothing was emailed\./);
    expect(t.q(GO).disabled).toBe(false);
    await t.click('#inv-xero-msg [data-inv="goto"]'); await flush(20);
    expect(t.q('#inv-settings-form [name="xeroSalesAccountCode"]')).toBeTruthy();
  });

  test('no answer: says trying again is safe', async () => {
    const t = await page(); await open(t);
    await t.click(COPY); await t.click(GO);
    t.held[0].reject(Object.assign(new Error('x'), { name: 'TimeoutError' })); await flush(20);
    expect(t.q('#inv-xero-msg').textContent).toMatch(/may still be finishing.*never makes a second invoice/);
  });
});

describe('Billing settings', () => {
  async function settings() { const t = await page(); await t.click('#inv-subnav [data-sec="settings"]'); await flush(20); return t; }

  test('saving the account code sends only that field and what it was — never the next invoice number', async () => {
    const t = await settings();
    t.q('[name="xeroSalesAccountCode"]').value = '260';
    await t.click('[data-inv="save-settings"]');
    expect(t.posts(/\/settings$/).map((c) => c.body)).toEqual([{ xeroSalesAccountCode: '260', expected: { xeroSalesAccountCode: null } }]);
    await flush(20);
    expect(t.q('#inv-settings-msg').textContent).toBe('Saved.');
  });

  test('nothing changed: nothing is sent', async () => {
    const t = await settings();
    await t.click('[data-inv="save-settings"]');
    expect(t.posts(/\/settings$/)).toHaveLength(0);
  });

  test('a number typed on purpose goes with the number it was based on; a refusal keeps the typing and offers a reload', async () => {
    const t = await settings();
    t.putReply = [{ error: 'Changed since this page was opened: Next invoice number. Nothing was saved.', code: 'SETTINGS_CHANGED' }, 409];
    t.q('[name="nextInvoiceNumber"]').value = '50';
    await t.click('[data-inv="save-settings"]');
    expect(t.posts(/\/settings$/)[0].body).toEqual({ nextInvoiceNumber: '50', expected: { nextInvoiceNumber: 7 } });
    expect(t.q('#inv-settings-msg').textContent).toMatch(/Nothing was saved/);
    expect(t.q('[name="nextInvoiceNumber"]').value).toBe('50');
    t.settings = { ...SETTINGS, nextInvoiceNumber: 9 };
    await t.click('#inv-settings-msg [data-inv="goto"]'); await flush(20);
    expect(t.q('[name="nextInvoiceNumber"]').value).toBe('9');
  });
});

describe('Billing settings: short form, nothing lost (1 Jan 2027)', () => {
  const HIDDEN = { returnTravelPayable: true, paymentTermsDays: 21, defaultTripAllocationMethod: 'PER_SESSION' };
  async function settings(over = {}) {
    const t = await page(); t.settings = { ...SETTINGS, ...HIDDEN, ...over };
    await t.click('#inv-subnav [data-sec="settings"]'); await flush(20); return t;
  }
  const bodies = (t) => t.posts(/\/settings$/).map((c) => c.body);

  test('settings taken off the screen are not on the form and never sent', async () => {
    const t = await settings();
    Object.keys(HIDDEN).forEach((k) => expect(t.q(`#inv-settings-form [name="${k}"]`)).toBeNull());
    t.q('[name="businessPhone"]').value = '08 0000 0000';
    await t.click('[data-inv="save-settings"]');
    expect(bodies(t)).toEqual([{ businessPhone: '08 0000 0000', expected: { businessPhone: null } }]);
  });

  test('a setting under a closed Advanced keeps its value, and is saved when changed', async () => {
    const t = await settings({ sessionDescription: 'OT session' });
    expect(t.q('#inv-set-advanced').open).toBe(false);
    expect(t.q('#inv-set-advanced [name="sessionDescription"]').value).toBe('OT session');
    t.q('[name="timezone"]').value = 'Australia/Sydney';
    await t.click('[data-inv="save-settings"]');
    expect(bodies(t)).toEqual([{ timezone: 'Australia/Sydney', expected: { timezone: 'Australia/Perth' } }]);
  });

  test('a stored time zone outside the list is kept', async () => {
    const t = await settings({ timezone: 'Pacific/Auckland' });
    expect(t.q('[name="timezone"]').value).toBe('Pacific/Auckland');
  });

  test.each([['PAST_CONFIRMED', true, 'EXPLICIT_ONLY'], ['EXPLICIT_ONLY', false, 'PAST_CONFIRMED']])(
    'the "once they have happened" switch saves the rule itself (%s)', async (rule, on, flipped) => {
      const t = await settings({ completionRule: rule });
      const sw = t.q('[name="completionRule"]');
      expect(sw.checked).toBe(on);
      sw.checked = !on;
      await t.click('[data-inv="save-settings"]');
      expect(bodies(t)).toEqual([{ completionRule: flipped, expected: { completionRule: rule } }]);
    });

  test('a wrong number is pointed at under Advanced, and nothing is sent', async () => {
    const t = await settings();
    t.q('[name="nextInvoiceNumber"]').value = '';
    await t.click('[data-inv="save-settings"]');
    expect(bodies(t)).toEqual([]);
    expect(t.q('#inv-set-advanced').open).toBe(true);
  });
});

describe('Billing settings are the owner\'s screen', () => {
  const settingsReads = (t) => t.calls.filter((c) => /\/settings$/.test(c.url));

  test('the owner has the tab', async () => {
    const t = await page();
    expect(t.q('#inv-subnav [data-sec="settings"]')).toBeTruthy();
  });

  test.each([
    ['an admin granted manage_billing', { role: 'admin', permissions: ['manage_billing'] }],
    ['a therapist granted manage_billing', { role: 'therapist', permissions: ['manage_billing'] }],
    ['nobody known yet', null],
  ])('%s: no tab, no side door, nothing loaded', async (_n, user) => {
    const t = await page({}, user);
    expect(t.q('#inv-subnav [data-sec="settings"]')).toBeNull();
    expect(t.q('#inv-subnav [data-sec="invoices"]')).toBeTruthy();
    t.w.invoicingOpen('settings'); await flush(150);
    expect(t.q('#inv-settings-form')).toBeNull();
    const b = t.w.document.createElement('button');
    b.id = 'side'; b.setAttribute('data-inv', 'goto'); b.setAttribute('data-sec', 'settings');
    t.q('#inv-root').appendChild(b);
    await t.click('#side'); await flush(20);
    expect(t.q('#inv-settings-form')).toBeNull();
    expect(settingsReads(t)).toHaveLength(0);
  });

  test('a missing account code sends a non-owner to the owner, not to the settings', async () => {
    const t = await page({}, { role: 'admin', permissions: ['manage_billing'] }); await open(t);
    await t.click(COPY); await t.click(GO);
    t.held[0].reply({ error: 'Set the Xero sales account code in Billing settings first', code: 'XERO_NOT_SET_UP' }, 409); await flush(20);
    expect(t.q('#inv-xero-msg').textContent).toMatch(/Nothing was emailed\. Ask the practice owner to set it\./);
    expect(t.q('#inv-xero-msg button')).toBeNull();
  });
});

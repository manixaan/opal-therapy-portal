'use strict';

/**
 * Calendar → Finalize (migration 128): the round's arithmetic, the therapist's
 * dialog and notice, and Invoicing's Practitioner filter and Finalized hours.
 * Synthetic data; the real frontend files run in jsdom against a scripted server.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const Fin = require('../billing/finalisation');
const { ROLE_PERMISSIONS, hasPermission } = require('../permissions');
const FE = path.join(__dirname, '../../frontend/current');
const read = f => fs.readFileSync(path.join(FE, f), 'utf8');
const windows = [];
afterEach(() => { while (windows.length) windows.pop().close(); });   // stop the page's timers
const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));

describe('one round (pure)', () => {
  const range = { from: '2026-11-16', to: '2026-11-22' };
  const w = (id, seconds, date = '2026-11-16', clientId = 'A') => ({ eventId: id, clientId, clientName: clientId, kind: 'SESSION', date, seconds });
  const key = i => `${i.eventId}|${i.clientId}|${i.kind}`;
  const ledger = (...items) => new Map(items.map(i => [key(i), { change: 'NEW', ...i }]));
  const diff = (items, led = new Map(), sent = new Map(), held = []) => Fin.diffWork({ items, held }, led, sent, range);

  test('work held for a fix is not reported as removed; work finalised outside the range is left alone', () => {
    expect(diff([], ledger(w('e1', 3600)), new Map(), [{ eventId: 'e1' }]).items).toEqual([]);
    expect(diff([], ledger(w('e1', 3600, '2026-11-09'))).items).toEqual([]);
    expect(diff([], ledger(w('e1', 3600))).items).toEqual([expect.objectContaining({ change: 'REMOVED', seconds: 0, previousSeconds: 3600 })]);
  });
  test('an invoice\'s 4-decimal hours match the minutes they came from', () => {
    const sent = new Map([['e1|A|SESSION', { quantity: 0.8333, date: '2026-11-16', overridden: false }]]);
    expect(diff([w('e1', 3000)], new Map(), sent)).toMatchObject({ items: [], alreadyInvoiced: 1 });
    expect(diff([w('e1', 3060)], new Map(), sent).items[0]).toMatchObject({ change: 'CHANGED', alreadyInvoiced: true });
  });
  test('net hours by client; corrections are kept out of the hours to invoice', () => {
    const s = Fin.summarise([{ ...w('1', 5400), change: 'CHANGED', previousSeconds: 3600 }, { ...w('2', 0, undefined, 'B'), change: 'REMOVED', previousSeconds: 3600, alreadyInvoiced: true }]);
    expect(s.total).toMatchObject({ hours: '0.50', correctionHours: '-1.00', corrections: 1 });
  });
  test('the token covers what was reviewed', () => {
    const a = [{ ...w('1', 3600), change: 'NEW' }];
    expect(Fin.tokenFor(range.from, range.to, a)).toBe(Fin.tokenFor(range.from, range.to, a.map(x => ({ ...x }))));
    expect(Fin.tokenFor(range.from, range.to, a)).not.toBe(Fin.tokenFor(range.from, range.to, [{ ...a[0], seconds: 1800 }]));
  });
});

test('a hidden toolbar button is really hidden (its own display would win otherwise)', () => {
  expect(read('mockup_v3.html')).toMatch(/\.cal-legend-btn\[hidden\] \{ display: none; \}/);
});

test('finalising is a therapist permission; reading the practice\'s is manage_billing', () => {
  expect(Object.keys(ROLE_PERMISSIONS).filter(r => ROLE_PERMISSIONS[r].includes('finalise_own_sessions'))).toEqual(['therapist']);
  expect(hasPermission({ role: 'therapist' }, 'manage_billing')).toBe(false);
});

const item = (o = {}) => ({ eventId: 'e1', clientId: 'A', clientName: 'Ann <b>Test</b>', kind: 'SESSION', change: 'NEW', date: '2026-11-16', seconds: 5400, previousSeconds: 0, previousDate: null, alreadyInvoiced: false, ...o });
const summary = (items, o = {}) => ({ from: '2026-11-16', to: '2026-11-22', startsFrom: null, items, ...Fin.summarise(items), held: [], notOver: 0, unchanged: 0, alreadyInvoiced: 0, token: 'tok-1', ...o });

describe('the therapist\'s dialog', () => {
  async function page(replies = {}, perms = ['finalise_own_sessions']) {
    const dom = new JSDOM('<body><div id="cal-finalise-warn" hidden></div><button id="cal-finalise" data-fin="open" hidden></button></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    const w = dom.window, calls = [];
    windows.push(w);
    w.APP_USER = { role: 'therapist' };
    w.currentUserCan = p => perms.includes(p);
    w.DAY_DATES = { mon: '2026-11-16', tue: '2026-11-17' };
    w.fetch = async (url, opt = {}) => {
      calls.push({ url, body: opt.body && JSON.parse(opt.body) });
      const k = ['/status', '/preview', '/submit', '/history'].find(x => url.includes(x));
      const r = await (typeof replies[k] === 'function' ? replies[k](url) : replies[k] || { weeks: [] });
      return { ok: !r.http, status: r.http || 200, json: async () => r };
    };
    w.eval(read('calendar-finalise.js'));
    await wait();
    const $ = s => w.document.querySelector(s);
    return { w, $, calls, click: async s => { (typeof s === 'string' ? $(s) : s).click(); await wait(); }, text: () => $('#fin-body').textContent };
  }

  test('only an account that may finalise gets the button and the notice', async () => {
    const no = await page({}, []);
    expect(no.$('#cal-finalise').hidden).toBe(true);
    expect(no.calls).toEqual([]);
    const yes = await page();
    expect(yes.$('#cal-finalise').hidden).toBe(false);
    expect(yes.$('#cal-finalise-warn').hidden).toBe(true);
  });

  test('an overdue week warns, opens on that week, and clears once submitted', async () => {
    let done = false;
    const t = await page({ '/status': () => ({ weeks: done ? [] : [{ from: '2026-11-09', to: '2026-11-15', items: 2 }] }), '/preview': summary([item()]),
      '/submit': () => { done = true; return summary([item()]); } });
    expect(t.$('#cal-finalise-warn').hidden).toBe(false);
    expect(t.$('#cal-finalise-warn').textContent).toMatch(/Your sessions have not yet been finalized\. Please do so before continuing\./);
    await t.click('#cal-finalise-warn button');
    expect(t.calls.at(-1).url).toContain('from=2026-11-09&to=2026-11-15');
    await t.click('[data-fin="submit"]');
    expect(t.text()).toMatch(/Submitted to the practice owner/);
    await wait();
    expect(t.$('#cal-finalise-warn').hidden).toBe(true);
  });

  test('reviews the week on screen, shows hours by client, and submits exactly that review', async () => {
    const t = await page({ '/preview': summary([item(), item({ eventId: 'e2', change: 'CHANGED', seconds: 3600, previousSeconds: 1800, previousDate: '2026-11-17' })], { unchanged: 3, held: [{ eventId: 'h', date: '2026-11-18', clientName: 'Bo', reason: 'EVENT_NO_LOCATION' }] }), '/submit': summary([item()]) });
    await t.click('#cal-finalise');
    expect(t.calls.at(-1).url).toContain('from=2026-11-16&to=2026-11-22');
    expect(t.calls.some(c => c.url.includes('/submit'))).toBe(false);          // opening only reviews
    expect(t.$('.fin-table tfoot').textContent).toContain('2.00');
    expect(t.text()).toMatch(/was 0\.50 h, Tue 17 Nov/);
    expect(t.text()).toMatch(/3 items already finalized and unchanged/);
    expect(t.text()).toMatch(/Bo — no location/);
    expect(t.$('#fin-body b')).toBeNull();                                    // names are escaped
    await t.click('[data-fin="submit"]');
    expect(t.calls.find(c => c.url.includes('/submit')).body).toEqual({ from: '2026-11-16', to: '2026-11-22', token: 'tok-1' });
  });

  test('nothing to finalize cannot be submitted; a changed calendar is reviewed again', async () => {
    const none = await page({ '/preview': summary([], { unchanged: 2 }) });
    await none.click('#cal-finalise');
    expect(none.$('[data-fin="submit"]').disabled).toBe(true);
    const t = await page({ '/preview': summary([item()]), '/submit': { http: 409, code: 'CHANGED_SINCE_REVIEW', error: 'Your calendar changed since you reviewed it.' } });
    await t.click('#cal-finalise');
    await t.click('[data-fin="submit"]');
    await wait();
    expect(t.$('[role="alert"].bad').textContent).toMatch(/changed since you reviewed/);
    expect(t.calls.filter(c => c.url.includes('/preview'))).toHaveLength(2);
    expect(t.$('[data-fin="submit"]').disabled).toBe(false);
  });

  test('a slow answer for an earlier range never replaces the newer one', async () => {
    const held = [];
    const t = await page({ '/preview': url => new Promise(r => held.push({ url, r })) });
    await t.click('#cal-finalise');
    const from = t.$('#fin-from'); from.value = '2026-11-20';
    from.dispatchEvent(new t.w.Event('change', { bubbles: true })); await wait();
    held[1].r(summary([item({ clientName: 'Newer' })])); await wait();
    held[0].r(summary([item({ clientName: 'Older' })])); await wait();
    expect(t.text()).toMatch(/Newer/);
    expect(t.text()).not.toMatch(/Older/);
  });
});

describe('Invoicing', () => {
  const P1 = '11111111-1111-4111-8111-111111111111', P2 = '22222222-2222-4222-8222-222222222222';
  async function page() {
    const dom = new JSDOM('<body><section id="view-invoicing" class="view active"><div class="inv-page" id="inv-root"></div></section></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    const w = dom.window, urls = [], overviews = [];
    windows.push(w);
    const round = { id: P1, practitionerId: P1, practitionerName: 'Pat One', submittedAt: '2026-11-23T01:00:00Z', from: '2026-11-16', to: '2026-11-22', ...Fin.summarise([item()]) };
    w.showToast = () => {};
    w.fetch = (url) => new Promise(resolve => {
      const reply = body => resolve({ ok: true, status: 200, json: async () => body });
      urls.push(url);
      if (/\/overview/.test(url)) overviews.push(reply);
      else if (/\/live/.test(url)) reply({ seq: 0, pushes: [] });
      else if (/\/finalisations\//.test(url)) reply({ ...round, items: [{ ...item(), invoice: { id: P2, number: 'SYN-1', status: 'DRAFT' } }] });
      else if (/\/finalisations/.test(url)) reply({ total: 1, finalisations: [round] });
      else if (/\/invoices/.test(url)) reply({ total: 0, invoices: [] });
      else reply({});
    });
    w.eval(read('invoicing.js'));
    await wait(450);
    const $ = s => w.document.querySelector(s);
    return { w, $, urls, overviews, options: s => Array.from($(s).options).map(o => o.textContent), click: async s => { $(s).click(); await wait(); } };
  }
  const people = (...p) => ({ counts: {}, practitioners: p.map(([id, name]) => ({ id, name })) });

  test('the Practitioner filter is drawn before its list arrives, then fills, filters, and keeps the choice as people are added', async () => {
    const t = await page();
    expect(t.options('#inv-f-prac')).toEqual(['All practitioners']);           // the reported fault: it used to stay like this
    t.overviews.shift()(people([P1, 'Pat One'])); await wait();
    expect(t.options('#inv-f-prac')).toEqual(['All practitioners', 'Pat One']);
    const sel = t.$('#inv-f-prac'); sel.value = P1;
    sel.dispatchEvent(new t.w.Event('change', { bubbles: true })); await wait();
    expect(t.urls.filter(u => /\/invoices\?/.test(u)).at(-1)).toContain(`practitionerId=${P1}`);
    await wait(450);                                                          // past the double-boot guard
    t.w.document.getElementById('view-invoicing').classList.remove('active');
    t.w.document.getElementById('view-invoicing').classList.add('active'); await wait(80);
    t.overviews.shift()(people([P1, 'Pat One'], [P2, 'Quinn Two'])); await wait();
    expect(t.options('#inv-f-prac')).toEqual(['All practitioners', 'Pat One', 'Quinn Two']);
    expect(t.$('#inv-f-prac').value).toBe(P1);
  });

  test('Finalized hours lists submissions, filters by practitioner, and leads to the invoices for those dates', async () => {
    const t = await page();
    t.overviews.shift()(people([P1, 'Pat One'])); await wait();
    await t.click('#inv-subnav [data-sec="finalised"]');
    expect(t.options('#inv-fin-prac')).toEqual(['All practitioners', 'Pat One']);
    expect(t.$('#inv-fin-list').textContent).toMatch(/Pat One.*16 Nov 2026.*1\.50/);
    expect(t.$('#inv-fin-list b')).toBeNull();
    await t.click('#inv-fin-list [data-inv="fin-open"]');
    expect(t.$('#inv-modal-body').textContent).toMatch(/SYN-1/);
    await t.click('[data-inv="fin-show"]');
    expect(t.urls.at(-1)).toMatch(new RegExp(`/invoices\\?practitionerId=${P1}&sessionFrom=2026-11-16&sessionTo=2026-11-22`));
  });
});

'use strict';

/**
 * Right-click › Categorise (owner, 7 Dec 2026). Loads the real
 * calendar-categorise.js in jsdom with stand-ins for the shell's legend
 * helpers: the menu item, the list with a tick per category, a pick saved to
 * PATCH /api/events/:dbId/categories (put back when the save fails), and a
 * new category kept in settings and put on the event.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/current/calendar-categorise.js'), 'utf8');

function load({ fail = false } = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  const calls = [], toasts = [];
  w.OUTLOOK_PRESET_COLOURS = { preset0: { name: 'Red', bg: '#f00', border: '#a00', text: '#000' }, preset4: { name: 'Green', bg: '#0f0', border: '#0a0', text: '#000' }, preset12: { name: 'Gray', bg: '#ddd', border: '#777', text: '#000' } };
  w.APP_SETTINGS = {};
  w.legendEntries = () => [{ name: 'Case management', key: 'case management', preset: 'preset4' }, { name: 'Admin', key: 'admin', preset: 'preset0' }]
    .concat((w.APP_SETTINGS.calendarCustomCategories || []).map(c => ({ name: c.name, key: c.name.toLowerCase(), preset: c.preset })));
  w.colourForCategoryName = () => null;
  w.recolourOutlookEvents = () => calls.push(['recolour']);
  w.renderCalLegend = () => calls.push(['legend']);
  w.rebuildCategoryColours = () => {};
  w.showToast = (t, s, k) => toasts.push({ t, s, k });
  w.fetch = (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push([init && init.method, url, body]);
    if (fail) return Promise.resolve({ ok: false, json: () => Promise.resolve({ error: 'Nope' }) });
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body && body.categories ? { ok: true, categories: body.categories } : { ok: true }) });
  };
  const el = w.document.createElement('div'); w.document.body.appendChild(el);
  w.SESSIONS = {
    s1: { id: 's1', dbId: '11111111-1111-4111-8111-111111111111', categories: ['Admin'], element: el, type: 'therapy' },
    s2: { id: 's2', categories: [], element: el, type: 'therapy' },   // not saved in the portal
  };
  w.eval(SRC);
  return { w, calls, toasts };
}
const flush = () => new Promise(r => setTimeout(r, 0));

test('the menu item opens the list; an unsaved event shows it greyed out', () => {
  const { w } = load();
  expect(w.CalCategorise.menuItem(w.SESSIONS.s1, 's1')).toMatch(/data-ccat-open="s1"/);
  expect(w.CalCategorise.menuItem(w.SESSIONS.s2, 's2')).toMatch(/ccat-off/);
  w.CalCategorise.open('s1', null);
  const rows = [...w.document.querySelectorAll('#cal-cat-menu [data-ccat-name]')];
  expect(rows.map(r => [r.getAttribute('data-ccat-name'), r.getAttribute('aria-checked')])).toEqual([['Case management', 'false'], ['Admin', 'true']]);
  expect(w.document.querySelector('#cal-cat-menu').textContent).toMatch(/New category.*Clear all categories.*Manage categories/);
});

test('picking a category saves it on the event and recolours at once; picking a ticked one takes it off', async () => {
  const { w, calls } = load();
  w.CalCategorise.open('s1', null);
  w.document.querySelector('[data-ccat-name="Case management"]').click();
  expect(w.SESSIONS.s1.categories).toEqual(['Admin', 'Case management']);   // straight away
  await flush(); await flush();
  expect(calls).toContainEqual(['PATCH', '/api/events/11111111-1111-4111-8111-111111111111/categories', { categories: ['Admin', 'Case management'] }]);
  expect(w.document.getElementById('cal-cat-menu')).toBeNull();
  w.CalCategorise.open('s1', null);
  w.document.querySelector('[data-ccat-name="Admin"]').click();
  await flush(); await flush();
  expect(w.SESSIONS.s1.categories).toEqual(['Case management']);
});

test('a failed save puts the categories back and says so in red', async () => {
  const { w, toasts } = load({ fail: true });
  w.CalCategorise.open('s1', null);
  w.document.querySelector('[data-ccat-name="Case management"]').click();
  await flush(); await flush();
  expect(w.SESSIONS.s1.categories).toEqual(['Admin']);
  expect(toasts).toEqual([{ t: 'Category not saved', s: 'Nope', k: 'warn' }]);
});

test('New category: kept in settings (so it joins the legend) and put on the event', async () => {
  const { w, calls } = load();
  w.CalCategorise.open('s1', null);
  w.document.querySelector('[data-ccat-act="new"]').click();
  w.document.querySelector('[data-ccat-preset="preset4"]').click();
  w.document.getElementById('ccat-new-name').value = '  Supervision ';
  w.document.getElementById('ccat-new-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await flush(); await flush(); await flush();
  expect(calls).toContainEqual(['PATCH', '/api/settings', { calendarCustomCategories: [{ name: 'Supervision', preset: 'preset4' }] }]);
  expect(calls).toContainEqual(['legend']);
  expect(w.SESSIONS.s1.categories).toEqual(['Admin', 'Supervision']);
});

test('search narrows the list', () => {
  const { w } = load();
  w.CalCategorise.open('s1', null);
  const q = w.document.getElementById('ccat-q');
  q.value = 'case';
  q.dispatchEvent(new w.Event('input', { bubbles: true }));
  expect([...w.document.querySelectorAll('#cal-cat-menu [data-ccat-name]')].map(r => r.getAttribute('data-ccat-name'))).toEqual(['Case management']);
});

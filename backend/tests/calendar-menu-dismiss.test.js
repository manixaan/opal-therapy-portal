'use strict';

/**
 * The calendar's right-click menu and its Categorise list (23 Dec 2026): a
 * click outside closes both and does nothing else; the list stays attached to
 * the menu. Runs the shell's own menu code and the real calendar-categorise.js
 * in jsdom over synthetic tiles. fetch is a stub, so nothing is saved.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const F = path.join(__dirname, '../../frontend/current');
const HTML = fs.readFileSync(path.join(F, 'mockup_v3.html'), 'utf8');
const between = (a, b) => {
  const from = HTML.indexOf(a), to = HTML.indexOf(b, from);
  if (from < 0 || to < 0) throw new Error('marker missing: ' + (from < 0 ? a : b));
  return HTML.slice(from, to);
};
const MENU = between('function showCalContextMenu(x, y, id) {', '/* ---------- Multi-select');

let w, d, t;
beforeEach(() => {
  jest.useFakeTimers();
  t = 1000;
  w = new JSDOM(`<!doctype html><body><div id="cal-grid"><div id="tile"></div><div id="leg"></div><div id="empty"></div></div>
    <button id="cal-legend"></button></body>`, { runScripts: 'outside-only', url: 'http://localhost/' }).window;
  d = w.document;
  w.setTimeout = setTimeout; w.clearTimeout = clearTimeout;
  w.log = [];
  w.fetch = (url, o) => { w.log.push(o.method + ' ' + url); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); };
  w.eval(`
    var _calLastSlotClick = null, MOVABLE_TYPES = new Set(['therapy']), CAL_SELECTION = new Set();
    var SESSIONS = { s1: { id: 's1', dbId: 'synthetic-1', type: 'therapy', patient: 'Client Alder', categories: [] } };
    function pruneCalSelection() {} function opIcon() { return ''; }
    function openBlockDetail(id) { log.push('details ' + id); }
    function startPreciseMove(id) { closeCalContextMenu(); log.push('move ' + id); }
    function deleteEventFlow(id) { log.push('delete ' + id); }
    var SessionCancel = { canCancel: () => true, open: id => log.push('cancel ' + id) };
    window.legendEntries = () => [{ name: 'Admin', key: 'admin', preset: 'preset0' }, { name: 'Case management', key: 'case management', preset: 'preset4' }];
    ${MENU}
    ['tile', 'leg', 'empty'].forEach(id => ['pointerdown', 'pointerup', 'click'].forEach(type =>
      document.getElementById(id).addEventListener(type, () => log.push(id + ' ' + type))));
  `);
  w.eval(fs.readFileSync(path.join(F, 'calendar-categorise.js'), 'utf8'));
});
afterEach(() => { jest.useRealTimers(); w.close(); });

const ev = (el, type, o = {}) => {
  const e = new w.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: 1, ...o });
  Object.defineProperty(e, 'timeStamp', { value: t += 10 });
  el.dispatchEvent(e);
  return e;
};
const press = (el) => ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(type => ev(el, type));
const menu = () => d.getElementById('cal-ctx-menu-active');
const list = () => d.getElementById('cal-cat-menu');
const item = (label) => [...menu().querySelectorAll('.cal-ctx-menu-item')].find(i => i.textContent.trim().startsWith(label));
const openMenu = () => { w.eval("showCalContextMenu(10, 10, 's1')"); jest.advanceTimersByTime(1); };

test.each(['tile', 'leg', 'empty'])('a click on the %s closes menu and list, and does nothing else; the next click works', (id) => {
  openMenu();
  ev(item('Categorise'), 'mouseover');
  expect(list()).not.toBeNull();
  const taken = press(d.getElementById(id));
  expect(menu()).toBeNull();
  expect(list()).toBeNull();
  expect(w.log).toEqual([]);
  expect(taken.every(e => e.defaultPrevented)).toBe(true);
  press(d.getElementById(id));
  expect(w.log).toEqual([id + ' pointerdown', id + ' pointerup', id + ' click']);
});

test('a dismissal released without a click never swallows a later keyboard click', () => {
  openMenu();
  ev(d.getElementById('empty'), 'pointerdown');
  ev(d.getElementById('empty'), 'pointerup');
  d.getElementById('tile').click();
  expect(w.log).toEqual(['tile click']);
});

test('a dismissal leaves nothing behind that closes the next menu', () => {
  openMenu();
  press(d.getElementById('empty'));
  openMenu();
  press(item('Categorise'));
  expect(menu()).not.toBeNull();
  expect(list()).not.toBeNull();
});

test('clicking Categorise keeps the menu, with or without hovering first', () => {
  openMenu();
  press(item('Categorise'));
  expect(menu()).not.toBeNull();
  expect(list()).not.toBeNull();
  expect(item('Categorise').getAttribute('aria-expanded')).toBe('true');
  press(item('Categorise'));
  expect(menu()).not.toBeNull();
  expect(list()).not.toBeNull();
});

test('crossing another item on the way to the list keeps it; resting there closes only the list', () => {
  openMenu();
  ev(item('Categorise'), 'mouseover');
  ev(item('Delete'), 'mouseover');
  jest.advanceTimersByTime(100);
  ev(d.getElementById('ccat-q'), 'mouseover');
  jest.advanceTimersByTime(1000);
  expect(list()).not.toBeNull();
  ev(item('Delete'), 'mouseover');
  jest.advanceTimersByTime(1000);
  expect(list()).toBeNull();
  expect(menu()).not.toBeNull();
  expect(item('Categorise').getAttribute('aria-expanded')).toBe('false');
});

test('scrolling the list keeps both; scrolling the calendar, Escape and resize close both', () => {
  const both = () => [!!menu(), !!list()];
  const start = () => { openMenu(); press(item('Categorise')); };
  start();
  list().querySelector('.ccat-list').dispatchEvent(new w.Event('scroll'));
  expect(both()).toEqual([true, true]);
  d.getElementById('cal-grid').dispatchEvent(new w.Event('scroll'));
  expect(both()).toEqual([false, false]);
  start();
  d.getElementById('ccat-q').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(both()).toEqual([false, false]);
  start();
  w.dispatchEvent(new w.Event('resize'));
  expect(both()).toEqual([false, false]);
});

test('search, then pick: saved once, and both close', () => {
  openMenu();
  press(item('Categorise'));
  const q = d.getElementById('ccat-q');
  press(q);
  q.value = 'case';
  q.dispatchEvent(new w.Event('input', { bubbles: true }));
  const rows = d.querySelectorAll('[data-ccat-name]');
  expect(rows).toHaveLength(1);
  press(rows[0]);
  expect(w.eval('SESSIONS.s1.categories')).toEqual(['Case management']);
  expect(w.log).toEqual(['PATCH /api/events/synthetic-1/categories']);
  expect(menu()).toBeNull();
  expect(list()).toBeNull();
});

// jsdom does not run inline handlers here, so each item's own handler is run after its press.
test.each([['Open details', 'details s1'], ['Precision move', 'move s1'], ['Cancel session', 'cancel s1'], ['Delete event', 'delete s1']])(
  '%s still works with the list open', (label, result) => {
    openMenu();
    ev(item('Categorise'), 'mouseover');
    const i = item(label);
    const taken = press(i);
    expect(taken.some(e => e.defaultPrevented)).toBe(false);
    w.eval(i.getAttribute('onclick'));
    expect(w.log).toEqual([result]);
    expect(menu()).toBeNull();
    expect(list()).toBeNull();
  });

test('no calendar menu keeps its own outside-click listener', () => {
  const travel = fs.readFileSync(path.join(F, 'travel.js'), 'utf8');
  const leg = travel.slice(travel.indexOf('function showTravelLegMenu('), travel.indexOf('async function setDeskWorkPlace('));
  [leg, MENU, between('function _calColContextMenu(e) {', 'function handleCalendarSlotClick() {}')].forEach(src =>
    expect(src).not.toMatch(/addEventListener\('click'[^\n]*once: true/));
});

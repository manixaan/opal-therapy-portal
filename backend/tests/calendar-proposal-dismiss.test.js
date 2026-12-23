'use strict';

/**
 * New-appointment proposal on the calendar: opening it (click, double-click,
 * drag) and cancelling it with a click outside.
 *
 * Runs the shell's own calendar-pointer and booking-panel code in jsdom over a
 * synthetic grid. fetch throws, so nothing here can create an appointment.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const HTML = fs.readFileSync(
  path.join(__dirname, '..', '..', 'frontend', 'current', 'mockup_v3.html'), 'utf8');

function between(start, end) {
  const from = HTML.indexOf(start);
  const to = HTML.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`marker missing: ${from < 0 ? start : end}`);
  return HTML.slice(from, to);
}

const POINTER_CODE = between('let dragState = {', 'function showEventCreationPopup(');
const PANEL_CODE = between('let _bspOpen    = false;', '</script>');

const COL_W = 100; // each synthetic day column is 100px wide, 60px per hour
const DAYS = ['mon', 'tue'];

let win, doc, now;

beforeEach(() => {
  jest.useFakeTimers();
  now = 1000;
  const dom = new JSDOM(`<!DOCTYPE html><body>
    <div class="tab active" data-tab="calendar"></div>
    <div id="cal-grid"><div class="time-col" id="time-col"><div class="hour">9</div></div>
      ${DAYS.map(d => `<div class="cal-col" id="day-${d}" data-day="${d}"></div>`).join('')}</div>
    <div id="booking-panel-backdrop"></div>
    <div id="booking-side-panel">
      <div id="bsp-prefill-strip"><span id="bsp-prefill-text"></span></div>
      <div id="bsp-body">
        ${DAYS.map(d => `<button class="bsp-day-chip" data-day="${d}"></button>`).join('')}
        <input id="bsp-start" type="time" value="09:00"><input id="bsp-end" type="time">
        <input id="bsp-dur-slider" type="range" min="1" max="240" value="60">
        <span id="bsp-dur-label"></span>
      </div>
    </div></body>`, { runScripts: 'outside-only' });
  win = dom.window;
  doc = win.document;
  win.setTimeout = setTimeout;
  win.clearTimeout = clearTimeout;
  win.requestAnimationFrame = () => 0;
  win.cancelAnimationFrame = () => {};
  win.resetWizard = jest.fn();
  win.fetch = () => { throw new Error('no network in this test'); };
  win.eval(`
    var HOUR_PX = 60, START_H = 0, END_H = 24;
    var DAY_DATES = { mon: '2030-01-07', tue: '2030-01-08' };
    function tToY(h, m) { return (h - START_H) * HOUR_PX + m / 60 * HOUR_PX; }
    function minutesToTime(m) { return String(m); }
    function getDayLabel(d) { return d; }
    function fmtTime(h, m) { return h + ':' + m; }
    function calProposedLabel() { return ''; }
    function _bspValidateTiming() { return null; }
    function _hhmmToMin(v) { const [h, m] = v.split(':').map(Number); return h * 60 + m; }
    var MAX_APPT_MIN = 720;
    ${POINTER_CODE}
    ${PANEL_CODE}
    initCalColInteractions();
    document.dispatchEvent(new Event('DOMContentLoaded'));
  `);
  DAYS.forEach((d, i) => {
    doc.getElementById('day-' + d).getBoundingClientRect =
      () => ({ left: i * COL_W, top: 0, width: COL_W, height: 1440 });
  });
});

afterEach(() => { jest.useRealTimers(); win.close(); });

const isOpen = () => doc.getElementById('booking-side-panel').classList.contains('open');
const proposals = () => [...doc.querySelectorAll('.cal-preview-block')]
  .map(b => `${b.parentElement.dataset.day}@${parseFloat(b.style.top)}`);
const settle = (ms = 1000) => { now += ms; jest.advanceTimersByTime(ms); };

function fire(el, type, x, y, detail = 0) {
  const e = new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, detail });
  Object.defineProperty(e, 'timeStamp', { value: now });
  el.dispatchEvent(e);
}
// jsdom has no layout, so resolve the hit from the synthetic geometry. The week
// grid is live above the backdrop, so the block or its column takes the press.
function target(x, y) {
  const col = doc.getElementById('day-' + DAYS[Math.floor(x / COL_W)]);
  return [...col.querySelectorAll('.cal-preview-block')].find(b => {
    const top = parseFloat(b.style.top);
    return y >= top && y <= top + parseFloat(b.style.height);
  }) || col;
}

function click(x, y, detail = 1) {
  const el = target(x, y);
  fire(el, 'pointerdown', x, y);
  fire(el, 'pointerup', x, y);
  fire(el, 'click', x, y, detail);
}
function doubleClick(x, y, gap) {
  click(x, y, 1);
  settle(gap);
  click(x, y, 2);
}
function drag(x, y1, y2) {
  const el = target(x, y1);
  fire(el, 'pointerdown', x, y1);
  fire(el, 'pointermove', x, y2);
  fire(el, 'pointerup', x, y2);
  fire(el, 'click', x, y2, 1);
}

describe('opening a proposal', () => {
  // 5ms beats the panel's 20ms prefill timer; 200ms lands after it.
  test.each([5, 200])('double-click (%ims gap) opens the panel and leaves it open', gap => {
    doubleClick(50, 540, gap);
    settle();
    expect(isOpen()).toBe(true);
    expect(proposals()).toEqual(['mon@540']);
  });

  test('dragging a range opens the panel with that range', () => {
    drag(50, 540, 630);
    settle();
    expect(isOpen()).toBe(true);
    expect(proposals()).toEqual(['mon@540']);
    expect(doc.getElementById('bsp-start').value).toBe('09:00');
    expect(doc.getElementById('bsp-end').value).toBe('10:30');
    expect(doc.querySelector('.drag-block')).toBeNull();
  });

  test('a single click on an empty slot still opens the panel', () => {
    click(50, 540);
    settle();
    expect(isOpen()).toBe(true);
  });
});

describe('cancelling a proposal', () => {
  test.each([
    ['double-click', () => doubleClick(50, 540, 200)],
    ['drag', () => drag(50, 540, 630)],
  ])('one click elsewhere cancels a proposal opened by %s and creates nothing', (_name, open) => {
    open();
    settle();
    click(150, 780);
    settle();
    expect(isOpen()).toBe(false);
    expect(proposals()).toEqual([]);
  });

  test('double-clicking elsewhere cancels without opening a new proposal', () => {
    drag(50, 540, 630);
    settle();
    doubleClick(150, 780, 200);
    settle();
    expect(isOpen()).toBe(false);
    expect(proposals()).toEqual([]);
  });

  test('closing before the prefill timer fires leaves no orphan block', () => {
    click(50, 540);
    win.closeBookingPanel();
    settle();
    expect(proposals()).toEqual([]);
  });

  test('a new proposal can be opened straight after cancelling, at another slot', () => {
    drag(50, 540, 630);
    settle();
    click(150, 780);
    settle(100);
    drag(50, 300, 360);
    settle();
    expect(isOpen()).toBe(true);
    expect(proposals()).toEqual(['mon@300']);
  });
});

describe('interacting with an open proposal', () => {
  test('dragging a new range re-picks the time and keeps the form', () => {
    drag(50, 540, 630);
    settle();
    const resets = win.resetWizard.mock.calls.length;
    drag(150, 300, 360);
    settle();
    expect(isOpen()).toBe(true);
    expect(proposals()).toEqual(['tue@300']);
    expect(win.resetWizard).toHaveBeenCalledTimes(resets);
  });

  test('a click in the hour gutter cancels it', () => {
    drag(50, 540, 630);
    settle();
    fire(doc.querySelector('.time-col .hour'), 'click', 0, 540, 1);
    expect(isOpen()).toBe(false);
    expect(proposals()).toEqual([]);
  });
});

describe('the open proposal itself', () => {
  beforeEach(() => { drag(50, 540, 630); settle(); });

  test('clicking the proposed event reaches it and keeps the panel open', () => {
    const onClick = jest.fn();
    doc.querySelector('.cal-preview-block').addEventListener('click', onClick);
    click(50, 570);
    settle();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(true);
    expect(proposals()).toEqual(['mon@540']);
  });

  test('panel controls keep it open and move the proposal', () => {
    fire(doc.querySelector('.bsp-day-chip[data-day="tue"]'), 'click', 0, 0, 1);
    win.eval("bspSelectDay('tue')");
    expect(isOpen()).toBe(true);
    expect(proposals()).toEqual(['tue@540']);
  });
});

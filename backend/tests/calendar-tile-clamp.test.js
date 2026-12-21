/**
 * C-06: an event that runs past midnight is drawn only to 24:00 — it never
 * overflows the grid (mirrors travel-overlay-clamp.test.js for legs). Only the
 * drawing is clamped; the event's stored times are not changed.
 */
const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, '../../frontend/current/mockup_v3.html'), 'utf8');
function fnSrc(name) {
  const at = HTML.indexOf('function ' + name + '(');
  expect(at).toBeGreaterThan(-1);
  const rest = HTML.slice(at);
  return rest.slice(0, rest.indexOf('\n}\n') + 2);
}
const HOUR_PX = 72;
const h = new Function('HOUR_PX', fnSrc('sessionTileHeight') + '; return sessionTileHeight;')(HOUR_PX);
const tToY = (hh, m = 0) => (hh + m / 60) * HOUR_PX;

describe('tiles are clamped at the end of the day', () => {
  test.each([
    [23 * 60 + 30, 90], [23 * 60, 120], [22 * 60, 60], [23 * 60 + 55, 30], [0, 1500],
  ])('start %i + %i min ends inside the column', (start, dur) => {
    const top = tToY(Math.floor(start / 60), start % 60);
    expect(top + h(dur, start)).toBeLessThanOrEqual(tToY(24));
  });
  test('a same-day tile is not affected by the clamp', () => {
    expect(h(60, 9 * 60)).toBe(h(60));
  });
  test('every positioned tile path passes its start minute', () => {
    expect(HTML).toContain("el.style.height = sessionTileHeight(durMin(opts), sessionStartMin(opts)) + 'px';");
    expect(HTML).toContain("resize.el.style.height = sessionTileHeight(newDur, newStart) + 'px';");
    expect(HTML).toContain("s.element.style.height = sessionTileHeight(duration, sh * 60 + sm) + 'px';");
    expect(HTML).not.toMatch(/sessionTileHeight\(durMin\(s\)\)/);
  });
  test('a tile that continues past midnight is marked', () => {
    expect(HTML).toContain("el.classList.toggle('s-continues', sessionEndMin(opts) > 24 * 60);");
  });
});

describe('a re-layout never gives an all-day chip a time-axis size (7 Dec 2026)', () => {
  const run = (SESSIONS) => new Function('SESSIONS', 'tToY', 'sessionTileHeight', 'durMin', 'sessionStartMin', 'window', 'document',
    fnSrc('repositionAllSessionTiles') + '; repositionAllSessionTiles();')(
    SESSIONS, tToY, h, (s) => (s.endH * 60 + (s.endM || 0)) - (s.startH * 60 + (s.startM || 0)), (s) => s.startH * 60 + (s.startM || 0),
    {}, { querySelectorAll: () => [] });
  const el = (inCol) => ({ style: {}, closest: (sel) => (sel === '.cal-col' && inCol ? {} : null) });
  test('an all-day chip keeps no top/height; a timed tile is placed', () => {
    const chip = el(false), tile = el(true);
    run({
      AD: { allDay: true, element: chip, startH: 8, startM: 0, endH: 23, endM: 59 },
      T1: { element: tile, startH: 9, startM: 0, endH: 10, endM: 0 },
    });
    expect(chip.style.top).toBeUndefined();
    expect(chip.style.height).toBeUndefined();
    expect(tile.style.top).toBe(tToY(9) + 'px');
    expect(tile.style.height).toBe(h(60, 9 * 60) + 'px');
  });
  test('a tile outside the day columns (all-day row) is left alone even unflagged', () => {
    const stray = el(false);
    run({ X: { element: stray, startH: 8, endH: 20 } });
    expect(stray.style.top).toBeUndefined();
  });
});

describe('the part after midnight is drawn on the next day (C-06)', () => {
  const src = fnSrc('drawMidnightContinuations');
  test('the continuation is the same event: not in SESSIONS, opens its drawer, never drags or resizes', () => {
    expect(src).toContain("el.dataset.contOf = id;");
    expect(src).toContain("delete el.dataset.id; delete el.dataset.outlookTile;");
    expect(src).toContain("el.querySelectorAll('.resize-handle, .addr-chip, .travel-badge').forEach(n => n.remove());");
    expect(src).toContain("openBlockDetail(id)");
    expect(src).not.toMatch(/SESSIONS\[[^\]]+\]\s*=/);
    expect(src).not.toMatch(/attachBlockInteractivity|onBlockPointerDown|onBlockResizeStart/);
  });
  test('it starts at 00:00 of the next column on screen, only when that column exists', () => {
    expect(src).toContain("el.style.top = tToY(0, 0) + 'px';");
    expect(src).toContain("i + 1 < order.length ? document.getElementById('day-' + order[i + 1]) : null");
    expect(src).toContain("grid.querySelectorAll('.session.s-cont').forEach(el => el.remove());");
  });
  test('it is redrawn after a merge, a move, a delete and a re-layout', () => {
    expect(fnSrc('mergeEventsIntoDayData')).toContain('drawMidnightContinuations();');
    expect(fnSrc('commitMove')).toContain('drawMidnightContinuations();');
    expect(fnSrc('__removeSessionTile')).toContain('drawMidnightContinuations();');
    expect(fnSrc('repositionAllSessionTiles')).toContain('drawMidnightContinuations();');
  });
});

/**
 * Multi-day events on every day they cover (7 Dec 2026): a three-week Outlook
 * "Out of office" shows a chip on each of its days, in every week it covers —
 * not only on the day it starts. The extra chips are drawings, never SESSIONS.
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
const span = new Function(fnSrc('__allDaySpanDates') + '; return __allDaySpanDates;')();

describe('__allDaySpanDates — which dates a long event covers', () => {
  test('an Outlook all-day range is read as dates, end exclusive (the Out of office case)', () => {
    const d = span({ start_time: '2026-12-12T00:00:00.000Z', end_time: '2027-01-03T00:00:00.000Z', outlook_is_all_day: true });
    expect(d[0]).toBe('2026-12-12');
    expect(d[d.length - 1]).toBe('2027-01-02');
    expect(d).toHaveLength(22);
    expect(d).toContain('2026-12-13');
    expect(d).toContain('2026-12-25');
  });
  test('a one-day all-day event covers exactly that day — never the next morning in Perth', () => {
    expect(span({ start_time: '2026-12-12T00:00:00Z', end_time: '2026-12-13T00:00:00Z', outlook_is_all_day: true }))
      .toEqual(['2026-12-12']);
  });
  test('a timed 23 h+ event covers the Perth dates it runs through', () => {
    // Perth Mon 14:00 → Wed 10:00
    expect(span({ start_time: '2026-12-07T06:00:00Z', end_time: '2026-12-09T02:00:00Z' }))
      .toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    // Perth Mon 00:00 → Wed 00:00: the end instant is not a day of its own
    expect(span({ start_time: '2026-12-06T16:00:00Z', end_time: '2026-12-08T16:00:00Z' }))
      .toEqual(['2026-12-07', '2026-12-08']);
  });
  test('anything shorter than 23 h, or with bad times, is not a span', () => {
    expect(span({ start_time: '2026-12-07T01:00:00Z', end_time: '2026-12-07T09:00:00Z' })).toBeNull();
    expect(span({ start_time: 'nope', end_time: '2026-12-07T09:00:00Z' })).toBeNull();
    expect(span(null)).toBeNull();
  });
  test('a runaway end never hangs the page', () => {
    expect(span({ start_time: '2026-01-01T00:00:00Z', end_time: '2099-01-01T00:00:00Z', outlook_is_all_day: true }).length)
      .toBeLessThanOrEqual(400);
  });
});

describe('drawAllDayContinuations — drawings only, redrawn with every merge', () => {
  const src = fnSrc('drawAllDayContinuations');
  test('never adds to SESSIONS and never stamps an Outlook tile', () => {
    expect(src).not.toMatch(/SESSIONS\[[^\]]+\]\s*=/);
    expect(src).not.toMatch(/outlookTile/);
    expect(src).toContain("el.className = 'allday-chip ad-cont';");
  });
  test('clears its own chips first, skips the start day, and opens the one real event', () => {
    expect(src).toContain("grid.querySelectorAll('.allday-chip.ad-cont').forEach(el => el.remove());");
    expect(src).toContain('ymd === startDay');
    expect(src).toContain('openBlockDetail(origId)');
    expect(src).toContain('openOffGridEventDetail(e.id)');
  });
  test('runs at the end of every merge (full and per-day redraws)', () => {
    expect(fnSrc('mergeEventsIntoDayData')).toContain('drawAllDayContinuations();');
  });
});

describe('the all-day row stays in sight under the weekday headers', () => {
  test('it sticks at the measured header height, not a fixed 30 px that hid it under 50 px headers', () => {
    expect(HTML).not.toContain('position: sticky; top: 30px; z-index: 19;');
    expect((HTML.match(/position: sticky; top: var\(--cal-head-h, 50px\); z-index: 19;/g) || []).length).toBe(2);
    const watch = fnSrc('__watchCalHeadHeight');
    expect(watch).toContain("grid.style.setProperty('--cal-head-h', h + 'px')");
    expect(watch).toContain('new ResizeObserver(set).observe(head)');
    expect(fnSrc('drawAllDayContinuations')).toContain('__watchCalHeadHeight(grid);');
  });
});

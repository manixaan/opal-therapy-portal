'use strict';

/**
 * Today snapshot — cancelled, charged-cancellation and did-not-attend sessions.
 *
 * Synthetic events go through the real chain: evaluateEvent (invoicing's own
 * rule) → summarisePlan (the snapshot's hours) → reports.js in a vm (the page).
 * No database and no browser. The mark "did not attend" is on the billing row,
 * never on the calendar event, so the page can only learn of it from the hours.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const S = require('../billing/session-billing');
const SH = require('../billing/snapshot-hours');
const { IssueCollector } = require('../billing/billing-issues');

const REPORTS = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'current', 'reports.js'), 'utf8');
const SHELL = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'current', 'mockup_v3.html'), 'utf8');
const ESCAPE = SHELL.match(/function escapeHtml\(str\) \{[\s\S]*?\n\}/)[0];   // the shell's own, not a stand-in
const U = 'u1';
const DAY = '2026-11-18';
const NOW = new Date('2026-11-18T09:00:00Z');   // 5 pm Perth

const utc = hm => new Date(`${DAY}T${hm}:00+08:00`).toISOString();
function session(id, from, to, extra = {}) {
  return { id, user_id: U, local_date: DAY, title: `Session ${id}`, client_id: `c-${id}`, client_name: `Client ${id}`,
    event_type: 'therapy', status: 'confirmed', attendance: null, categories: ['Client Appointment'], custom_metadata: {},
    location: '1 Test St, Perth WA 6000', start_time: utc(from), end_time: utc(to), ...extra };
}
const cancelled = (id, from, to, charge, extra = {}) => session(id, from, to,
  { status: 'cancelled', custom_metadata: { cancellation: { charge } }, ...extra });

const RATE = { sessionRateCents: 19399, card: { id: 'rc', version: 1 }, rule: { sessionItemCode: '15_617_0128_1_3', zoneLabel: 'MM1' } };

/** The hours the server would send for these events (`held`: ids a billing detail blocks). */
function hoursFor(events, { held = [] } = {}) {
  const evaluated = events.map(ev => ({ ev, res: S.evaluateEvent(ev, { now: NOW, hasLocation: true }) }));
  const plan = {
    settings: {}, nf2f: [], dayPlans: [], notYet: [], skippedBlocks: [], issues: new IssueCollector(),
    sessions: evaluated.filter(x => x.res.state === 'BILLABLE').map(x => ({ ...x, rate: RATE, mmm: 1, profile: {}, blocked: held.includes(x.ev.id) })),
    skippedEvents: evaluated.filter(x => x.res.state === 'SKIP').map(x => ({ ev: x.ev, reason: x.res.reason })),
  };
  return SH.summarisePlan(plan, { userId: U, from: '2026-11-16', to: '2026-11-22' });
}

/** Render Today from the calendar's cache (no attendance on it) and the hours. */
function renderDay(events, hours, { legs = [], shellEscape = true } = {}) {
  const perth = d => new Date(d.getTime() + 8 * 3600e3);
  const sb = {
    console: { debug() {}, warn() {}, error() {}, log() {} }, setTimeout() {}, clearTimeout() {},
    localStorage: { getItem: () => null, setItem() {} }, fetch: () => new Promise(() => {}),
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null },
    addEventListener() {},
    __perthDateStr: d => perth(d).toISOString().slice(0, 10),
    __perthParts: d => ({ hour: String(perth(d).getUTCHours()), minute: String(perth(d).getUTCMinutes()) }),
    SESSIONS: {}, APP_SETTINGS: { timeFormat: '24' },
    __outlookEventsCache: events.map(({ attendance, ...e }) => e),
  };
  sb.window = sb;
  vm.createContext(sb);
  if (shellEscape) vm.runInContext(ESCAPE, sb);
  vm.runInContext(REPORTS, sb);
  sb._rptTravel = () => ({ travelMin: legs.length, legs });
  sb.buildSnapshotWorkHTML = () => '';
  sb.__h = hours;
  vm.runInContext(`_rptHours['${DAY}'] = __h; _rptHoursAt[_rptWeekKeyFor('${DAY}')] = Date.now();`, sb);
  const html = vm.runInContext(`buildDailyReportHTML(new Date('${DAY}T12:00:00'), 'therapist')`, sb);
  const strip = {};
  const bar = html.match(/<div class="rpt-overview-bar">([\s\S]*?)<\/div>/)[1];
  for (const m of bar.matchAll(/<span>([^<]+) <strong>([^<]*)<\/strong>/g)) strip[m[1]] = m[2];
  const cards = {};
  for (const m of html.matchAll(/rpt-card-value[^>]*>([^<]*)<[\s\S]*?rpt-card-label[^>]*>([^<]*)</g)) cards[m[2]] = m[1];
  const rows = html.split('<div class="rpt-timeline-row').slice(1);
  return { html, strip, cards,
    row: id => rows.find(r => r.includes(`Client ${id}`)) || null,
    barBlocks: [...html.matchAll(/rpt-gantt-block [^>]*title="([^"]*)"/g)].map(m => m[1]) };
}
const show = (events, opts) => { const h = hoursFor(events, opts); return { hours: h, day: h.days[DAY], ...renderDay(events, h.days[DAY]) }; };

describe('"Not billed" and did-not-attend', () => {
  test('a did-not-attend session is charged (owner, 31 Dec 2026): billable, neither a cancellation nor "Not billed"', () => {
    const v = show([session('A', '09:00', '10:00'), session('D', '11:00', '12:00', { attendance: 'DID_NOT_ATTEND' })]);
    expect(v.cards.Cancellations).toBe('0h');
    expect(v.strip).toMatchObject({ Booked: '2h', Billable: '2h' });
    expect(v.strip['Not billed']).toBeUndefined();
  });
  test('a session marked cancelled on the invoice side only behaves the same', () => {
    const v = show([session('A', '09:00', '10:00'), session('M', '11:00', '12:00', { attendance: 'CANCELLED' })]);
    expect(v.cards.Cancellations).toBe('1h');
    expect(v.strip['Not billed']).toBeUndefined();
  });
  test('a calendar cancellation is off Booked already and is not taken off twice', () => {
    const admin = session('N', '13:00', '14:00', { attendance: 'NOT_BILLABLE' });
    for (const attendance of [null, 'DID_NOT_ATTEND']) {
      const v = show([session('A', '09:00', '10:00'), cancelled('C', '11:00', '12:00', false, { attendance }), admin]);
      expect(v.cards.Cancellations).toBe('1h');
      expect(v.strip).toMatchObject({ Booked: '2h', 'Not billed': '1h' });
    }
  });
});

describe('"Not billed" and charged cancellations', () => {
  const unbilled = session('N', '13:00', '14:00', { attendance: 'NOT_BILLABLE' });
  test('billed work from a charged cancellation does not hide unbilled booked time', () => {
    const v = show([session('A', '09:00', '10:00'), cancelled('X', '11:00', '12:00', true), unbilled]);
    expect(v.hours.billable.sessions).toMatchObject({ count: 2, chargedCancellations: 1, minutes: 120 });
    expect(v.strip).toMatchObject({ Booked: '2h', Billable: '2h', 'Not billed': '1h' });
  });
  test('nor does one held by a billing detail', () => {
    const v = show([session('A', '09:00', '10:00'), cancelled('X', '11:00', '12:00', true), unbilled], { held: ['X'] });
    expect(v.strip).toMatchObject({ Booked: '2h', Billable: '1h', Held: '1h', 'Not billed': '1h' });
  });
  test('nor one whose booked time has not passed yet', () => {
    const v = show([session('A', '09:00', '10:00'), cancelled('X', '18:00', '19:00', true), unbilled]);
    expect(v.strip).toMatchObject({ Booked: '2h', Billable: '1h', 'Not billed': '1h' });
  });
  test('all three kinds on one day add up', () => {
    const v = show([session('A', '09:00', '10:00'), cancelled('C', '10:00', '10:30', false), cancelled('X', '11:00', '12:00', true),
      session('D', '12:00', '12:45', { attendance: 'DID_NOT_ATTEND' }), unbilled]);
    expect(v.cards.Cancellations).toBe('0h 30m');
    expect(v.strip).toMatchObject({ Booked: '2h 45m', Billable: '2h 45m', 'Not billed': '1h' });
  });
});

describe('cancelled sessions on the day bar and timeline', () => {
  const events = [session('A', '09:00', '10:00'), cancelled('C', '10:00', '11:00', false), cancelled('X', '11:00', '12:00', true)];
  test('they take no space on the day bar', () => {
    const v = show(events);
    expect(v.barBlocks).toHaveLength(1);
    expect(v.barBlocks[0]).toContain('Client A');
  });
  test('the timeline keeps them, labelled, never "Billable"', () => {
    const v = show(events);
    expect(v.row('A')).toContain('rpt-badge billable">Billable<');
    for (const id of ['C', 'X']) {
      expect(v.row(id)).not.toContain('>Billable<');
      expect(v.row(id)).not.toContain('rpt-tl-dot billable');
    }
    expect(v.row('C')).toContain('>Cancelled<');
    expect(v.row('X')).toContain('>Cancelled · charged<');
  });
});

describe('did-not-attend sessions on the day bar and timeline', () => {
  const events = [session('A', '09:00', '10:00'), session('D', '10:00', '11:00', { attendance: 'DID_NOT_ATTEND' }), session('M', '11:00', '12:00', { attendance: 'CANCELLED' })];
  test('labelled for what they are: a no-show is charged, a cancellation is not', () => {
    const v = show(events);
    expect(v.row('A')).toContain('>Billable<');
    for (const id of ['D', 'M']) expect(v.row(id)).not.toContain('>Billable<');
    expect(v.row('M')).not.toContain('rpt-tl-dot billable');
    expect(v.row('D')).toContain('rpt-tl-dot billable');
    expect(v.row('D')).toContain('>Did not attend · charged<');
    expect(v.row('M')).toContain('>Cancelled<');
  });
  test('they keep their place on the day bar; only the charged one in the billable colour', () => {
    const v = show(events);
    expect(v.barBlocks).toHaveLength(3);
    expect(v.html.match(/rpt-gantt-block billable/g)).toHaveLength(2);
    expect(v.html.match(/rpt-gantt-block nonbillable/g)).toHaveLength(1);
  });
  test('they were booked: Appointments and Booked still count them', () => {
    const v = show(events);
    expect(v.cards.Appointments).toBe('3');
    expect(v.strip.Booked).toBe('3h');
  });
});

describe('"Still to come"', () => {
  test('leaves out a charged cancellation whose time has not passed; invoicing still has it as booked', () => {
    const v = show([session('A', '09:00', '10:00'), session('L', '17:30', '18:00'), cancelled('X', '18:00', '19:00', true)]);
    expect(v.strip).toMatchObject({ Booked: '1h 30m', Billable: '1h', 'Still to come': '0h 30m' });
    expect(v.strip['Not billed']).toBeUndefined();
    expect(v.hours.booked.sessions).toMatchObject({ count: 2, minutes: 90 });
    expect(v.row('X')).toContain('>Cancelled · charged<');
  });
});

describe('Start and Finish', () => {
  test('neither comes from a cancelled session', () => {
    const v = show([cancelled('C', '08:00', '08:30', false), session('A', '09:30', '10:30'), cancelled('X', '16:00', '17:00', true)]);
    expect(v.strip).toMatchObject({ Start: '09:30', Finish: '10:30' });
  });
  test('a day of cancellations only has neither', () => {
    const v = show([cancelled('C', '08:00', '09:00', false)]);
    expect(v.strip).toMatchObject({ Start: '—', Finish: '—', Booked: '0h' });
    expect(v.strip['Not billed']).toBeUndefined();
  });
});

describe('text from the calendar is shown, never run as markup', () => {
  const MARK = '<b data-probe="1">Bold</b> & "Co" O\'Neil';           // harmless on purpose
  const decode = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&');
  const text = (html, re) => decode(html.match(re)[1]);
  const noon = { startMin: 600, endMin: 605, travelMin: 30, fromLoc: { suburb: `From ${MARK}` }, toLoc: { suburb: `To ${MARK}` } };
  const render = (ev, opts) => renderDay([ev], hoursFor([ev]).days[DAY], opts).html;

  for (const shellEscape of [true, false]) {
    describe(shellEscape ? 'with the shell escapeHtml' : 'with the fallback', () => {
      test.each([
        ['client name', { client_name: MARK }],
        ['event title (no client)', { client_name: null, client_id: null, title: MARK }],
        ['location', { location: MARK }],
        ['event type', { categories: [], event_type: MARK }],
        ['cancelled client name', { client_name: MARK, status: 'cancelled' }],
      ])('%s', (_, extra) => {
        const html = render(session('A', '09:00', '10:00', extra), { shellEscape });
        expect(html).not.toContain('<b ');
        expect(decode(html)).toContain(MARK);
      });
      test('travel place names: timeline, summary and Needs Attention', () => {
        const html = render(session('A', '09:00', '10:00'), { shellEscape, legs: [noon] });
        expect(html).not.toContain('<b ');
        expect(decode(html).split(`From ${MARK}`)).toHaveLength(4);
        expect(decode(html).split(`To ${MARK}`)).toHaveLength(4);
      });
    });
  }
  test('names read exactly as typed in the title and the tooltip', () => {
    const html = render(session('A', '09:00', '10:00', { client_name: 'Ann & Bo O\'Neil "AJ"' }));
    expect(text(html, /rpt-tl-title">([^<]*)</)).toBe('Ann & Bo O\'Neil "AJ"');
    expect(text(html, /rpt-gantt-block billable"[^>]*title="([^"]*)"/)).toBe('Ann & Bo O\'Neil "AJ" · 09:00');
  });
});

describe('display only', () => {
  test('hours without the new fields (an older server) still render', () => {
    const events = [session('A', '09:00', '10:00'), session('N', '13:00', '14:00', { attendance: 'NOT_BILLABLE' })];
    const { absentMin, chargedCancelledMin, marks, ...old } = hoursFor(events).days[DAY];
    expect(renderDay(events, old).strip).toMatchObject({ Booked: '2h', 'Not billed': '1h' });
  });
});

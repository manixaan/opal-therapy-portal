'use strict';

/**
 * Last known physical location + movable travel (4 Oct 2026).
 *
 *   an event WITH an address   → the therapist is now there
 *   an event WITHOUT one       → the therapist has not moved
 *
 * so travel runs between the PHYSICAL stops of the day, never between merely
 * consecutive events; and a leg's time is the therapist's (a drag stores an
 * offset on the appointment it belongs to) while its association — owner,
 * client, origin, destination, duration — stays computed. travel.js runs in a
 * vm with just the globals the engine reads.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/current/travel.js'), 'utf8');
const HOME = { id: 'home-1', label: 'Home', addr: '1 Example St, Willetton WA 6155', suburb: 'Willetton', kind: 'local' };
const OSBORNE = '10 Example Rd, Osborne Park WA 6017';
const JOONDALUP = '20 Example Ave, Joondalup WA 6027';
const SCHOOL = '5 Example Cres, Scarborough WA 6019';
const MIN = { 'Willetton|Osborne Park': 25, 'Osborne Park|Joondalup': 30, 'Joondalup|Willetton': 40,
  'Osborne Park|Scarborough': 15, 'Scarborough|Joondalup': 20, 'Osborne Park|Willetton': 25 };

function load() {
  const noop = () => {};
  const el = () => ({ style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop }, addEventListener: noop, appendChild: noop, querySelector: () => null, querySelectorAll: () => [], setAttribute: noop });
  const ctx = {
    console, setTimeout, clearTimeout, Promise, Map, Set, Date, Math, JSON,
    document: { addEventListener: noop, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), activeElement: null },
    START_H: 0, END_H: 24, HOUR_PX: 72, WORK_S: 8, WORK_E: 18,
    tToY: (h, m = 0) => (h + m / 60) * 72,
    WORK_BASES: { office: {}, homes: [HOME] }, LOCATIONS: {},
    getBase: (id) => (id === 'home-1' ? HOME : null),
    sessionStartMin: (s) => s.startH * 60 + (s.startM || 0),
    sessionEndMin: (s) => s.endH * 60 + (s.endM || 0),
    showToast: jest.fn(),
    fetch: jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) })),
    SESSIONS: {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  vm.runInContext('calendarWeekLocations = function () { return { mon: "home-1" }; };', ctx);
  // Drive times by suburb, both directions — the engine never routes here.
  ctx.travelMinutes = (a, b) => {
    if (!a || !b || a === b) return 0;
    const sa = ctx.addrSuburb(a) || a, sb = ctx.addrSuburb(b) || b;
    if (sa === sb) return 0;
    return MIN[sa + '|' + sb] || MIN[sb + '|' + sa] || 22;
  };
  return ctx;
}
let seq = 0;
function add(c, o) {
  const id = o.id || 'S' + (++seq);
  const [sh, sm] = o.at.split(':').map(Number), [eh, em] = o.to.split(':').map(Number);
  c.SESSIONS[id] = Object.assign({ id, day: 'mon', type: 'therapy', dbId: 'db-' + id, startH: sh, startM: sm, endH: eh, endM: em }, o.s || {});
  return c.SESSIONS[id];
}
const legs = (c) => c.computeDayTravelSegments('mon').filter((x) => x.kind !== 'gap');
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

describe('where an event puts the therapist', () => {
  test('an address is a place; no address — whatever the type — is "not moved"', () => {
    const c = load();
    expect(c.isPhysicalLocation(c.sploseLocationForSession({ type: 'therapy', address: OSBORNE, patient: 'A' }))).toBe(true);
    for (const type of ['therapy', 'mdt', 'admin', 'report', 'cpd', 'lunch', 'outlook', 'meeting']) {
      const loc = c.sploseLocationForSession({ type, patient: type === 'therapy' ? 'A' : undefined });
      expect(c.isPhysicalLocation(loc)).toBe(false);
      expect(loc.address).toBeNull();
    }
  });

  test('a meeting link is not a street — "Microsoft Teams Meeting" never routes', () => {
    const c = load();
    for (const a of ['Microsoft Teams Meeting', 'Zoom', 'Phone call', 'https://teams.microsoft.com/l/x', 'Online']) {
      expect(c.isPhysicalLocation(c.sploseLocationForSession({ type: 'meeting', address: a }))).toBe(false);
    }
  });
});

describe('travel runs between physical stops', () => {
  test('Osborne Park → telehealth (no address) → Joondalup routes Osborne Park → Joondalup', () => {
    const c = load();
    const a = add(c, { at: '10:00', to: '11:00', s: { type: 'assessment', address: OSBORNE, patient: 'Client A' } });
    const t = add(c, { at: '11:30', to: '12:00', s: { patient: 'Client T' } });          // telehealth, no address
    const b = add(c, { at: '12:30', to: '13:30', s: { address: JOONDALUP, patient: 'Client B' } });
    const L = legs(c);
    expect(L.map((x) => x.kind)).toEqual(['start', 'between', 'end']);
    const mid = L[1];
    expect([mid.fromSessionId, mid.toSessionId]).toEqual([a.id, b.id]);
    expect(mid.fromLoc.suburb).toBe('Osborne Park');
    expect(mid.toLoc.suburb).toBe('Joondalup');
    expect(mid.travelMin).toBe(30);
    expect([hhmm(mid.startMin), hhmm(mid.endMin)]).toEqual(['12:00', '12:30']); // arrives as B starts
    expect(L.some((x) => x.fromSessionId === t.id || x.toSessionId === t.id)).toBe(false);
  });

  test('telehealth after the last visit: the drive home still starts from that visit', () => {
    const c = load();
    const a = add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'Client A' } });
    add(c, { at: '11:00', to: '11:30', s: { patient: 'Client T' } });
    const end = legs(c).find((x) => x.kind === 'end');
    expect(end.fromSessionId).toBe(a.id);
    expect(end.fromLoc.suburb).toBe('Osborne Park');   // not "home" during the telehealth
    expect(end.toLoc.suburb).toBe('Willetton');
  });

  test('MDT with an address is a stop; the same MDT without one changes nothing', () => {
    const c = load();
    const a = add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'Client A' } });
    const m = add(c, { at: '10:30', to: '11:30', s: { type: 'mdt', address: SCHOOL, patient: 'Client M' } });
    const b = add(c, { at: '12:00', to: '13:00', s: { address: JOONDALUP, patient: 'Client B' } });
    let between = legs(c).filter((x) => x.kind === 'between');
    expect(between.map((x) => [x.fromSessionId, x.toSessionId])).toEqual([[a.id, m.id], [m.id, b.id]]);
    expect(between.map((x) => x.travelMin)).toEqual([15, 20]);

    delete c.SESSIONS[m.id].address;                  // the remote MDT
    delete c.SESSIONS[m.id].__loc;
    c.SESSIONS[a.id].travel = { next: 'direct' };     // a 2 h gap would otherwise go home (tested below)
    between = legs(c).filter((x) => x.kind === 'between');
    expect(between.map((x) => [x.fromSessionId, x.toSessionId])).toEqual([[a.id, b.id]]);
    expect(between[0].travelMin).toBe(30);
  });

  test('admin, lunch and emails without an address, and persisted travel blocks, are not stops', () => {
    const c = load();
    const a = add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '10:00', to: '10:30', s: { type: 'admin', title: 'Emails' } });
    add(c, { at: '10:30', to: '11:00', s: { type: 'lunch', title: 'Lunch' } });
    add(c, { at: '11:00', to: '11:30', s: { type: 'travel', title: 'Travel to Joondalup', address: JOONDALUP } });
    const b = add(c, { at: '11:30', to: '12:30', s: { address: JOONDALUP, patient: 'B' } });   // 90 min: too short to go home
    const between = legs(c).filter((x) => x.kind === 'between');
    expect(between).toHaveLength(1);
    expect([between[0].fromSessionId, between[0].toSessionId]).toEqual([a.id, b.id]);
  });

  test('a day with no physical stop has no travel at all', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { patient: 'Telehealth client' } });
    add(c, { at: '10:00', to: '11:00', s: { type: 'admin', title: 'Case Noting' } });
    expect(legs(c)).toHaveLength(0);
  });
});

describe('between two sessions: straight on, or home in between', () => {
  // Home is Willetton: Osborne Park ↔ home 25 min, Joondalup ↔ home 40 min.
  // 19 Nov 2026 (owner's call): a long gap no longer sends the therapist home
  // on its own — Direct until they choose Via home.
  test('a long gap stays direct unless Via home is chosen; then two legs: home, then from home', () => {
    const c = load();
    const a = add(c, { at: '19:45', to: '20:45', s: { address: OSBORNE, patient: 'A' } });
    const b = add(c, { at: '22:15', to: '23:15', s: { address: SCHOOL, patient: 'B' } });
    // 90-minute gap: enough to go home, but nobody chose it → direct, home offered.
    let L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => [x.via, x.homeAvailable, x.auto])).toEqual([[null, true, true]]);
    c.SESSIONS[a.id].travel = { next: 'home' };
    L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => x.via)).toEqual(['home-return', 'home-out']);
    expect([L[0].fromSessionId, L[0].toLoc.suburb, hhmm(L[0].startMin), hhmm(L[0].endMin)]).toEqual([a.id, 'Willetton', '20:45', '21:10']);
    expect([L[1].toSessionId, L[1].fromLoc.suburb, hhmm(L[1].startMin), hhmm(L[1].endMin)]).toEqual([b.id, 'Willetton', '21:53', '22:15']);
    expect(L.every((x) => !x.auto && x.plan === 'home')).toBe(true);  // chosen, not suggested
  });

  test('not enough time to go home → one direct leg', () => {
    const c = load();
    add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '12:00', to: '13:00', s: { address: JOONDALUP, patient: 'B' } });   // 60 min < 25 + 30 + 40
    const L = legs(c).filter((x) => x.kind === 'between');
    expect(L).toHaveLength(1);
    expect([L[0].via, L[0].homeAvailable]).toEqual([null, false]);   // 26 Nov 2026: home is offered only when it fits
  });

  test('the session\'s choice wins: "direct" keeps a long gap direct, "home" goes home anyway', () => {
    const c = load();
    const a = add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { next: 'direct' } } });
    add(c, { at: '14:00', to: '15:00', s: { address: JOONDALUP, patient: 'B' } });
    expect(legs(c).filter((x) => x.kind === 'between').map((x) => x.via)).toEqual([null]);
    c.SESSIONS[a.id].travel = { next: 'home' };
    c.SESSIONS[a.id].endH = 11; c.SESSIONS[a.id].endM = 45;                        // now only 135 min… still home, by choice
    const L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => [x.via, x.plan, x.auto])).toEqual([['home-return', 'home', false], ['home-out', 'home', false]]);
  });

  test('no home base for the day → always direct', () => {
    const c = load();
    vm.runInContext('calendarWeekLocations = function () { return {}; };', c);
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '15:00', to: '16:00', s: { address: JOONDALUP, patient: 'B' } });
    const L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => [x.via, x.homeAvailable])).toEqual([[null, false]]);
  });

  test('saving the choice PATCHes travel.next on the earlier session and resets its moved leg', async () => {
    const c = load();
    const a = add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { afterOffsetMin: 15 } } });
    expect(await c.setBetweenTravel(a.id, 'home')).toBe(true);
    expect(JSON.parse(c.fetch.mock.calls[0][1].body)).toEqual({ next: 'home', afterOffsetMin: null });
    expect(c.SESSIONS[a.id].travel).toEqual({ next: 'home' });
    await c.setBetweenTravel(a.id, null);
    expect(JSON.parse(c.fetch.mock.calls[1][1].body)).toEqual({ next: null, afterOffsetMin: null });
  });
});

describe('movable travel', () => {
  test('telehealth before the drive home: move the leg to 12:30 — association intact, no duplicate', () => {
    const c = load();
    const s = add(c, { at: '11:00', to: '12:00', s: { address: OSBORNE, patient: 'Client A' } });
    let end = legs(c).find((x) => x.kind === 'end');
    expect([hhmm(end.startMin), hhmm(end.endMin)]).toEqual(['12:00', '12:25']);   // calculated: leave as it ends
    add(c, { at: '12:00', to: '12:30', s: { patient: 'Client T' } });              // telehealth from the car
    c.SESSIONS[s.id].travel = { afterOffsetMin: 30 };                                // the drag's result
    const all = legs(c);
    const ends = all.filter((x) => x.kind === 'end');
    expect(ends).toHaveLength(1);                                                    // never duplicated
    end = ends[0];
    expect([hhmm(end.startMin), hhmm(end.endMin)]).toEqual(['12:30', '12:55']);
    expect(end.moved).toBe(true);
    expect(end.ownerSessionId).toBe(s.id);
    expect(end.ownerSide).toBe('after');
    expect(end.travelMin).toBe(25);                                                  // duration intact
    expect(end.fromLoc.suburb).toBe('Osborne Park');                                 // origin intact
    expect(end.toLoc.suburb).toBe('Willetton');                                      // destination intact
    expect([c.SESSIONS[s.id].startH, c.SESSIONS[s.id].endH]).toEqual([11, 12]);      // appointment unchanged
  });

  test('a moved leg keeps its offset when its appointment moves — no snap back', () => {
    const c = load();
    const s = add(c, { at: '11:00', to: '12:00', s: { address: OSBORNE, patient: 'A', travel: { afterOffsetMin: 30 } } });
    Object.assign(c.SESSIONS[s.id], { startH: 13, endH: 14 });
    const end = legs(c).find((x) => x.kind === 'end');
    expect(hhmm(end.startMin)).toBe('14:30');
  });

  test('an arrival leg moves by its offset from the appointment start', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { next: 'direct' } } });
    const b = add(c, { at: '12:00', to: '13:00', s: { address: JOONDALUP, patient: 'B', travel: { beforeOffsetMin: -90 } } });
    const mid = legs(c).find((x) => x.kind === 'between');
    expect([hhmm(mid.startMin), hhmm(mid.endMin), mid.moved, mid.ownerSessionId]).toEqual(['10:30', '11:00', true, b.id]);
  });

  test('11:30 → 12:00 with a 10-minute drive: the leg is 11:50–12:00, not the whole gap', () => {
    const c = load();
    add(c, { at: '10:30', to: '11:30', s: { address: OSBORNE, patient: 'A' } });
    const b = add(c, { at: '12:00', to: '13:00', s: { address: SCHOOL, patient: 'B' } });
    MIN['Osborne Park|Scarborough'] = 10;
    try {
      const mid = legs(c).find((x) => x.kind === 'between');
      expect([hhmm(mid.startMin), hhmm(mid.endMin), mid.travelMin, mid.toSessionId]).toEqual(['11:50', '12:00', 10, b.id]);
      const end = legs(c).find((x) => x.kind === 'end');
      expect(hhmm(end.startMin)).toBe('13:00');                                     // home right after the last session
    } finally { MIN['Osborne Park|Scarborough'] = 15; }
  });

  test('an automatic leg steps around an event in the gap — the closest free slot', () => {
    const c = load();
    add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '11:40', to: '12:00', s: { patient: 'Telehealth' } });            // no address, in the gap
    add(c, { at: '12:00', to: '13:00', s: { address: SCHOOL, patient: 'B' } });
    const mid = legs(c).find((x) => x.kind === 'between');
    expect([hhmm(mid.startMin), hhmm(mid.endMin), mid.tight]).toEqual(['11:25', '11:40', false]);
  });

  test('telehealth straight after the last visit: the drive home follows it on its own', () => {
    const c = load();
    const s = add(c, { at: '11:00', to: '12:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '12:00', to: '12:30', s: { patient: 'Telehealth' } });
    const end = legs(c).find((x) => x.kind === 'end');
    expect([hhmm(end.startMin), hhmm(end.endMin), end.moved, end.fromSessionId]).toEqual(['12:30', '12:55', false, s.id]);
  });

  test('no free slot long enough: the leg hugs its appointment and is flagged tight', () => {
    const c = load();
    add(c, { at: '10:00', to: '11:45', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '12:00', to: '13:00', s: { address: JOONDALUP, patient: 'B' } });  // 15 min gap, 30 min drive
    const mid = legs(c).find((x) => x.kind === 'between');
    expect([hhmm(mid.startMin), mid.tight]).toEqual(['11:45', true]);
  });

  test('placeTravelLeg: calculated arrival, the floor, and a manual time', () => {
    const c = load();
    expect(c.placeTravelLeg({ kind: 'between', anchorMin: 720, floorMin: 600, travelMin: 30 })).toMatchObject({ startMin: 690, endMin: 720, moved: false, tight: false });
    // Not enough room: starts as the previous stop ends and is flagged tight.
    expect(c.placeTravelLeg({ kind: 'between', anchorMin: 720, floorMin: 705, travelMin: 30 })).toMatchObject({ startMin: 705, tight: true });
    expect(c.placeTravelLeg({ kind: 'end', anchorMin: 720, travelMin: 25, offsetMin: 30 })).toMatchObject({ startMin: 750, endMin: 775, moved: true });
    expect(c.placeTravelLeg({ kind: 'end', anchorMin: 720, travelMin: 25, offsetMin: -10 }).tight).toBe(true);
  });

  test('saving a move PATCHes only the offset on the owning event; failure restores it', async () => {
    const c = load();
    const s = add(c, { at: '11:00', to: '12:00', s: { address: OSBORNE, patient: 'A', travel: { after: { kind: 'base', id: 'home-1' } } } });
    expect(await c.setTravelTiming(s.id, 'after', 30)).toBe(true);
    const [url, opts] = c.fetch.mock.calls[0];
    expect(url).toBe('/api/events/db-' + s.id + '/travel');
    expect(JSON.parse(opts.body)).toEqual({ afterOffsetMin: 30 });                   // where-to answer untouched
    expect(c.SESSIONS[s.id].travel).toEqual({ after: { kind: 'base', id: 'home-1' }, afterOffsetMin: 30 });

    c.fetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: 'nope' }) });
    expect(await c.setTravelTiming(s.id, 'after', 45)).toBe(false);
    expect(c.SESSIONS[s.id].travel.afterOffsetMin).toBe(30);
  });

  test('dropping a leg back on its calculated time clears the manual time', () => {
    const c = load();
    const s = add(c, { at: '11:00', to: '12:00', s: { address: OSBORNE, patient: 'A', travel: { afterOffsetMin: 30 } } });
    const end = legs(c).find((x) => x.kind === 'end');
    c._commitLegMove(end, 12 * 60);
    expect(JSON.parse(c.fetch.mock.calls[0][1].body)).toEqual({ afterOffsetMin: null });

  });
});

describe('travel legs mirrored to Outlook', () => {
  test('the day\'s legs are sent keyed by their appointment, with the day\'s own event ids', () => {
    const c = load();
    vm.runInContext("DAY_DATES = { mon: '2030-03-04' };", c);
    const a = add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '11:00', to: '11:30', s: { patient: 'Telehealth' } });
    const b = add(c, { at: '12:00', to: '13:00', s: { address: JOONDALUP, patient: 'B' } });
    add(c, { at: '13:00', to: '13:30', s: { patient: 'No db row', dbId: null } });
    const p = c.travelOutlookPayload('mon', c.computeDayTravelSegments('mon'));
    expect(p.date).toBe('2030-03-04');
    expect(p.seenEventIds).toEqual(['db-' + a.id, 'db-S' + (Number(a.id.slice(1)) + 1), 'db-' + b.id]);
    expect(p.legs.map((l) => l.key)).toEqual(['db-' + a.id + '|before', 'db-' + b.id + '|before', 'db-' + b.id + '|after']);
    const mid = p.legs[1];
    expect([mid.start, mid.end]).toEqual(['2030-03-04T11:30:00+08:00', '2030-03-04T12:00:00+08:00']);
    expect(mid.title).toBe('Travel · 30 min · Osborne Park → Joondalup');
    expect(p.legs[0].title).toMatch(/^Travel from home/);
    expect(p.legs[2].title).toMatch(/^Travel home/);
    // No client names in what reaches Outlook.
    expect(JSON.stringify(p.legs)).not.toMatch(/"A"|Telehealth|patient/);
  });
});

// T-05 (owner decision 21 Nov 2026): a drive home that runs past midnight is
// cut at 23:59 in Outlook, but its title keeps the real minutes and says so.
describe('a late drive home past midnight', () => {
  test('the Outlook block stops at 23:59 and the title keeps the real minutes', () => {
    const c = load();
    vm.runInContext("DAY_DATES = { mon: '2030-03-04' };", c);
    add(c, { at: '22:40', to: '23:40', s: { address: JOONDALUP, patient: 'A' } });
    const p = c.travelOutlookPayload('mon', c.computeDayTravelSegments('mon'));
    const home = p.legs.find((l) => /\|after$/.test(l.key));
    expect(home.end).toBe('2030-03-04T23:59:00+08:00');
    expect(home.title).toBe('Travel home · 40 min · Joondalup → Willetton (continues past midnight)');
    // The drive out ends well before midnight: no note.
    expect(p.legs.find((l) => /\|before$/.test(l.key)).title).not.toMatch(/midnight/);
    expect(JSON.stringify(p.legs.map((l) => l.title))).not.toMatch(/Example/);
  });

  test('the note always fits the server\'s 120-character title', () => {
    const c = load();
    vm.runInContext("DAY_DATES = { mon: '2030-03-04' };", c);
    c.SESSIONS = { S1: { id: 'S1', dbId: 'db-1', day: 'mon' } };
    const long = 'Abcdefghijklmnopqrstuvwxyzabcdefghij';
    const p = c.travelOutlookPayload('mon', [{ kind: 'end', via: 'home-return', ownerSessionId: 'S1', ownerSide: 'after',
      travelMin: 135, startMin: 23 * 60, endMin: 23 * 60 + 135, fromLoc: { suburb: long }, toLoc: { suburb: long + 'x' } }]);
    const t = p.legs[0].title;
    expect(t.length).toBeLessThanOrEqual(120);
    expect(t).toMatch(/^Travel home · 135 min · /);
    expect(t.endsWith(' (continues past midnight)')).toBe(true);
    // A title that fits is left whole.
    expect(c._travelLegTitle('Travel home · 40 min · Melville → Bull Creek', true))
      .toBe('Travel home · 40 min · Melville → Bull Creek (continues past midnight)');
    expect(c._travelLegTitle('Travel home · 40 min · Melville → Bull Creek', false)).toBe('Travel home · 40 min · Melville → Bull Creek');
  });
});

// 21 Nov 2026 audit (T-06/T-07): a day drawn before its inputs arrived sent a
// partial or empty leg set, and the server deleted the missing Outlook travel.
describe('travel mirror waits until the day is real', () => {
  function ready() {
    const c = load();
    vm.runInContext("DAY_DATES = { mon: '2030-03-04' };", c);
    c.workScheduleLoaded = () => true;
    c.__eventsLoadedOnce = true;
    add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'A' } });
    return c;
  }
  // The vm has no route cache, so mark the legs as routed (the real-route case).
  const segs = (c) => c.computeDayTravelSegments('mon').map((x) => Object.assign({}, x, { routeReal: true }));

  test('ready when schedule, events, saves and real routes are all in', () => {
    const c = ready();
    expect(c.travelMirrorReady('mon', segs(c))).toBe(true);
  });
  test('not ready before the work schedule or the events have loaded', () => {
    const c = ready(); c.workScheduleLoaded = () => false;
    expect(c.travelMirrorReady('mon', segs(c))).toBe(false);
    const d = ready(); d.__eventsLoadedOnce = false;
    expect(d.travelMirrorReady('mon', segs(d))).toBe(false);
  });
  test('not ready while a move on the day is unsaved', () => {
    const c = ready();
    Object.values(c.SESSIONS)[0].__unsaved = true;
    expect(c.travelMirrorReady('mon', segs(c))).toBe(false);
  });
  test('not ready while any leg is still a suburb-table estimate', () => {
    const c = ready();
    const s = segs(c).map((x) => Object.assign({}, x, { routeReal: false }));
    expect(c.travelMirrorReady('mon', s)).toBe(false);
  });
  test('nothing is sent when not ready', async () => {
    const c = ready(); c.workScheduleLoaded = () => false;
    expect(await c.runTravelOutlookSync('mon', segs(c))).toBe(null);
    expect(c.fetch).not.toHaveBeenCalled();
  });
});

// 21 Nov 2026 audit (T-08): one PUT per day — a week's ready days now go in
// one batch request; each day keeps its own answer.
describe('travel mirror sends a week in one request', () => {
  const perth = (plusDays) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth' }).format(new Date(Date.now() + plusDays * 86400e3));
  function week() {
    const c = load();
    vm.runInContext(`DAY_DATES = { mon: '${perth(1)}', tue: '${perth(2)}', wed: '${perth(3)}', thu: '${perth(30)}' };`, c);
    c.workScheduleLoaded = () => true;
    c.__eventsLoadedOnce = true;
    add(c, { at: '10:00', to: '11:00', s: { day: 'mon', address: OSBORNE, patient: 'A' } });
    add(c, { at: '10:00', to: '11:00', s: { day: 'tue', address: JOONDALUP, patient: 'B' } });
    add(c, { at: '10:00', to: '11:00', s: { day: 'thu', address: JOONDALUP, patient: 'C' } });
    return c;
  }
  const segs = (c, d) => c.computeDayTravelSegments(d).map((x) => Object.assign({}, x, { routeReal: true }));
  const answer = (results) => ({ ok: true, status: 200, json: async () => ({ results }) });

  test('ready days go in one batch; beyond the horizon is left out; an empty day says so', async () => {
    const c = week();
    c.fetch.mockResolvedValueOnce(answer([]));
    await c.runTravelOutlookSyncDays(['mon', 'tue', 'wed', 'thu'].map((d) => [d, segs(c, d)]));
    expect(c.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = c.fetch.mock.calls[0];
    expect(url).toBe('/api/travel/outlook-sync/batch');
    const days = JSON.parse(init.body).days;
    expect(days.map((d) => d.date)).toEqual([perth(1), perth(2), perth(3)]);
    expect(days[0].legs.length).toBeGreaterThan(0);
    expect(days[2]).toMatchObject({ legs: [], confirmEmpty: true });
  });

  test('each day keeps its own answer: sent and refused days are not resent, an unreached day is', async () => {
    const c = week();
    const all = () => ['mon', 'tue', 'wed'].map((d) => [d, segs(c, d)]);
    c.fetch.mockResolvedValueOnce(answer([
      { date: perth(1), status: 200, body: { ok: true } },
      { date: perth(2), status: 409, body: { code: 'stale_view' } },
    ]));
    const out = await c.runTravelOutlookSyncDays(all());
    expect(out[perth(2)].body.code).toBe('stale_view');
    c.fetch.mockResolvedValueOnce(answer([]));
    await c.runTravelOutlookSyncDays(all());
    expect(JSON.parse(c.fetch.mock.calls[1][1].body).days.map((d) => d.date)).toEqual([perth(3)]);
  });

  test('a failed request marks nothing sent', async () => {
    const c = week();
    c.fetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    expect(await c.runTravelOutlookSyncDays([['mon', segs(c, 'mon')]])).toBe(null);
    c.fetch.mockResolvedValueOnce(answer([]));
    await c.runTravelOutlookSyncDays([['mon', segs(c, 'mon')]]);
    expect(c.fetch).toHaveBeenCalledTimes(2);
  });

  test('scheduled days share one debounce', () => {
    expect(SRC).toMatch(/TRAVEL_OUTLOOK_SYNC\.pending\[day\] = segs;\s*clearTimeout\(TRAVEL_OUTLOOK_SYNC\.timer\);/);
    expect(SRC).not.toMatch(/fetch\('\/api\/travel\/outlook-sync',/);
  });
});

// 21 Nov 2026 audit (T-01): an all-day item became a 00:00–23:59 stop.
describe('all-day items are not stops', () => {
  test('an all-day chip (with or without an address) leaves the day\'s legs unchanged', () => {
    const plain = load();
    add(plain, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
    add(plain, { at: '11:00', to: '12:00', s: { address: JOONDALUP, patient: 'B' } });
    const want = legs(plain).map((x) => [x.kind, x.startMin, x.endMin]);
    for (const extra of [{}, { address: SCHOOL }]) {
      const c = load();
      add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
      add(c, { at: '11:00', to: '12:00', s: { address: JOONDALUP, patient: 'B' } });
      add(c, { at: '00:00', to: '23:59', s: Object.assign({ allDay: true, title: 'Public holiday' }, extra) });
      expect(legs(c).map((x) => [x.kind, x.startMin, x.endMin])).toEqual(want);
    }
  });
});

describe('travel badge on each event', () => {
  test('linked, no drive needed, or no address', () => {
    const c = load();
    const a = add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'A' } });
    const a2 = add(c, { at: '11:00', to: '11:30', s: { address: OSBORNE, patient: 'A2' } });
    const t = add(c, { at: '11:30', to: '12:00', s: { patient: 'T' } });
    const segs = c.computeDayTravelSegments('mon');
    expect(c.travelBadgeState(a, segs).state).toBe('on');      // start leg into it
    expect(c.travelBadgeState(t, segs).state).toBe('add');
    // A2 is the last stop: the drive home leaves from it.
    expect(c.travelBadgeState(a2, segs).state).toBe('on');
    delete c.SESSIONS[a2.id];
    const segs2 = c.computeDayTravelSegments('mon');
    add(c, { id: 'X', at: '12:00', to: '12:30', s: { address: OSBORNE, patient: 'X' } });
    expect(c.travelBadgeState(c.SESSIONS.X, segs2).state).toBe('here');
  });
});

describe('Return Home follows the day\'s base (11 Oct 2026)', () => {
  test('a saved Return Home ends the day at the base set in the header now, not the one saved with it', () => {
    const c = load();
    const parents = { kind: 'address', address: '11 Rostrata Ave, Willetton WA 6155', label: "Parent's Home" };
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: { ...parents, purpose: 'home' } } } });
    expect(legs(c).find((x) => x.kind === 'end').toLoc).toMatchObject({ label: 'Home', addr: HOME.addr });
    // Chosen on purpose in the panel (no "home" purpose): that place stands.
    const d = load();
    add(d, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: parents } } });
    expect(legs(d).find((x) => x.kind === 'end').toLoc).toMatchObject({ label: "Parent's Home" });
  });
});

describe('Go Somewhere Else between two sessions (6 Oct 2026)', () => {
  // A at Osborne Park, then a school visit saved as A's "after", then B in Joondalup.
  const placeAfter = { kind: 'address', address: SCHOOL, suburb: 'Scarborough', label: 'School', purpose: 'elsewhere' };

  test('the saved place is the way: two legs, A → School → B — not home, not direct', () => {
    const c = load();
    const a = add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: placeAfter } } });
    const b = add(c, { at: '14:00', to: '15:00', s: { address: JOONDALUP, patient: 'B' } });   // long gap: would suggest home
    const L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => x.via)).toEqual(['place-in', 'place-out']);
    expect(L.map((x) => x.plan)).toEqual(['elsewhere', 'elsewhere']);
    expect([L[0].fromSessionId, L[0].toLoc.label, L[0].travelMin]).toEqual([a.id, 'School', 15]);
    expect([L[1].toSessionId, L[1].fromLoc.label, L[1].travelMin]).toEqual([b.id, 'School', 20]);
    expect(hhmm(L[0].startMin)).toBe('10:00');                       // leaves as A ends
    expect(hhmm(L[1].endMin)).toBe('14:00');                         // arrives as B starts
    // the day still ends at home from B — the place is not the day's end
    expect(legs(c).find((x) => x.kind === 'end').fromSessionId).toBe(b.id);
  });

  test('Direct or Home chosen afterwards wins; the place is still offered to switch back', () => {
    const c = load();
    const a = add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: placeAfter, next: 'direct' } } });
    add(c, { at: '14:00', to: '15:00', s: { address: JOONDALUP, patient: 'B' } });
    let L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => x.via)).toEqual([null]);
    expect(c.betweenTravelPlan(c.SESSIONS[a.id], c.SESSIONS[Object.keys(c.SESSIONS)[1]], c.dayAnchorBase('mon')).placeAvailable).toBe(true);
    c.SESSIONS[a.id].travel = { after: placeAfter, next: 'home' };
    L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => x.via)).toEqual(['home-return', 'home-out']);
  });

  // 11 Oct 2026 — a new place typed in the travel panel, between two sessions.
  test('the panel input saves a typed place as the way and clears a Direct / Home choice', async () => {
    const c = load();
    const a = add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { next: 'home' } } });
    const b = add(c, { at: '14:00', to: '15:00', s: { address: JOONDALUP, patient: 'B' } });
    c._renderTravelPanel = jest.fn();
    c.closeTravelPanel = jest.fn();
    c.registerTravelUndo = () => {};
    const on = {};
    const mk = (extra) => Object.assign({ dataset: {}, hidden: true, classList: { toggle: () => {} }, focus: () => {},
      addEventListener: (t, f) => { on[t] = f; }, getAttribute: (k) => (k === 'data-between' ? a.id : null) }, extra);
    const addr = mk({ value: '', dataset: { placeName: '' } });
    const openBtn = mk();
    let openClick;
    openBtn.addEventListener = (t, f) => { openClick = f; };
    const box = mk({ querySelector: () => addr });
    const between = mk({ querySelector: () => openBtn });
    const body = { querySelector: (q) => (q === '.tp-else' ? box : null) };
    c.attachPlacesAutocomplete = undefined;
    c._wireBetweenElsewhere(body, between);
    openClick();
    expect(box.hidden).toBe(false);
    addr.value = SCHOOL;
    on.keydown({ key: 'Enter', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    const bodies = c.fetch.mock.calls.map(([, o]) => JSON.parse(o.body));
    expect(bodies[0].after).toMatchObject({ kind: 'address', address: SCHOOL, purpose: 'elsewhere', suburb: 'Scarborough' });
    expect(bodies[1]).toEqual({ next: null, afterOffsetMin: null });
    const L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => x.via)).toEqual(['place-in', 'place-out']);
    expect([L[0].fromSessionId, L[1].toSessionId]).toEqual([a.id, b.id]);
    expect(c._renderTravelPanel).toHaveBeenCalled();
  });

  test('a "Return Home" after (purpose home) is not a place — the home/direct rule decides', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: { kind: 'base', id: 'home-1', purpose: 'home' } } } });
    add(c, { at: '11:00', to: '12:00', s: { address: JOONDALUP, patient: 'B' } });             // too short for home
    expect(legs(c).filter((x) => x.kind === 'between').map((x) => x.via)).toEqual([null]);
  });
});

describe('past days are not mirrored to Outlook (11 Oct 2026)', () => {
  test('travelDayIsPast follows the Perth date of the column', () => {
    const c = load();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth' }).format(new Date());
    c.DAY_DATES = { mon: '2020-01-06', tue: today, wed: '2999-01-01' };
    expect([c.travelDayIsPast('mon'), c.travelDayIsPast('tue'), c.travelDayIsPast('wed'), c.travelDayIsPast('sun')]).toEqual([true, false, false, false]);
  });
});

describe('desk work: where you are unless "at home" is chosen (28 Oct 2026; 19 Nov 2026 no automatic home)', () => {
  // Home is Willetton. Osborne Park ↔ home 25 min.
  const RP = { title: 'Resource Preparation', booking: { kind: 'resource-prep', group: 'nf2f' }, type: 'custom' };

  test('desk work with time to get home is still done where you are — no drive (the "Unsure" report bug)', () => {
    const c = load();
    const a = add(c, { at: '09:30', to: '10:30', s: { address: OSBORNE, patient: 'Adon' } });
    const d = add(c, { at: '11:00', to: '11:45', s: RP });
    expect(c.deskWorkPlan(d)).toMatchObject({ mode: 'here', auto: true, reason: 'default', homeAvailable: true });
    expect(legs(c).some((x) => x.gapToSessionId === d.id)).toBe(false);
    expect(legs(c).map((x) => x.kind)).toEqual(['start', 'end']);
    expect(legs(c)[1].fromSessionId).toBe(a.id);
  });

  test('desk work at home (chosen) → one drive home ending at it; no Direct ⇄ switch', () => {
    const c = load();
    const a = add(c, { at: '09:30', to: '10:30', s: { address: OSBORNE, patient: 'Adon' } });
    const d = add(c, { at: '11:00', to: '11:45', s: Object.assign({}, RP, { travel: { desk: 'home' } }) });
    const L = legs(c);
    const toHome = L.find((x) => x.kind === 'between');
    expect([toHome.fromSessionId, toHome.gapToSessionId, toHome.toLoc.suburb, toHome.toHome]).toEqual([a.id, d.id, 'Willetton', true]);
    expect([hhmm(toHome.startMin), hhmm(toHome.endMin)]).toEqual(['10:30', '10:55']);   // leaves when the session ends
    expect(L.some((x) => x.kind === 'end')).toBe(false);                                   // already home
    expect(c.deskWorkPlan(d)).toMatchObject({ mode: 'home', auto: false, reason: 'chosen' });
  });

  test('not chosen → done where you are: no stop, the drive home comes after', () => {
    const c = load();
    const a = add(c, { at: '09:30', to: '10:30', s: { address: OSBORNE, patient: 'Adon' } });
    const d = add(c, { at: '10:40', to: '11:30', s: RP });
    expect(c.deskWorkPlan(d)).toMatchObject({ mode: 'here', reason: 'default' });
    const L = legs(c);
    expect(L.map((x) => x.kind)).toEqual(['start', 'end']);
    expect(L[1].fromSessionId).toBe(a.id);
  });

  test('the next client after desk work at home (chosen) is reached from home', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
    const d = add(c, { at: '11:00', to: '12:00', s: Object.assign({}, RP, { travel: { desk: 'home' } }) });
    const b = add(c, { at: '13:00', to: '14:00', s: { address: JOONDALUP, patient: 'B' } });
    const out = legs(c).find((x) => x.kind === 'between' && x.toSessionId === b.id);
    expect([out.fromSessionId, out.fromLoc.suburb, out.travelMin]).toEqual([d.id, 'Willetton', 40]);
  });

  test('the therapist\'s choice wins; no base for the day → where you are', () => {
    const c = load();
    add(c, { at: '09:30', to: '10:30', s: { address: OSBORNE, patient: 'Adon' } });
    const d = add(c, { at: '11:00', to: '11:45', s: Object.assign({}, RP, { travel: { desk: 'here' } }) });
    expect(c.deskWorkPlan(d)).toMatchObject({ mode: 'here', auto: false, reason: 'chosen' });
    expect(legs(c).some((x) => x.gapToSessionId === d.id)).toBe(false);
    c.SESSIONS[d.id].travel = { desk: 'home' };
    c.SESSIONS[d.id].startH = 10; c.SESSIONS[d.id].startM = 35;                            // no time, but chosen
    expect(c.deskWorkPlan(d)).toMatchObject({ mode: 'home', reason: 'chosen' });
    vm.runInContext('calendarWeekLocations = function () { return {}; };', c);
    expect(c.deskWorkPlan(d)).toMatchObject({ mode: 'here', reason: 'nobase', homeAvailable: false });
  });

  test('what counts as desk work: non-face-to-face and reports; never a client session, lunch, CPD or a block with an address', () => {
    const c = load();
    expect(c.isDeskWork({ booking: { group: 'nf2f' } })).toBe(true);
    expect(c.isDeskWork({ booking: { group: 'report' } })).toBe(true);
    for (const t of ['admin', 'casenote', 'report']) expect(c.isDeskWork({ type: t })).toBe(true);
    for (const t of ['lunch', 'cpd', 'therapy', 'outlook']) expect(c.isDeskWork({ type: t })).toBe(false);
    expect(c.isDeskWork({ type: 'admin', title: 'Client Appointment - X' })).toBe(false);
    const c2 = load();
    add(c2, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
    const d = add(c2, { at: '11:00', to: '12:00', s: Object.assign({}, RP, { address: JOONDALUP }) });
    // Superseded 6 Dec 2026 (owner: online = no travel, anywhere): a booked
    // non-face-to-face block or report is never a stop, even with an address.
    expect(c2.sessionLocation(d).source).toBe('online');
    expect(c2.isPhysicalStop(d)).toBe(false);
  });

  test('saving where it happens PATCHes travel.desk only; failure restores it', async () => {
    const c = load();
    const d = add(c, { at: '11:00', to: '12:00', s: RP });
    expect(await c.setDeskWorkPlace(d.id, 'here')).toBe(true);
    expect(JSON.parse(c.fetch.mock.calls[0][1].body)).toEqual({ desk: 'here' });
    expect(c.SESSIONS[d.id].travel).toEqual({ desk: 'here' });
    c.fetch.mockImplementationOnce(async () => ({ ok: false, status: 500, json: async () => ({ error: 'down' }) }));
    expect(await c.setDeskWorkPlace(d.id, null)).toBe(false);
    expect(c.SESSIONS[d.id].travel).toEqual({ desk: 'here' });
  });
});

describe('a drive whose next stop IS home has no Direct ⇄ Via home switch (28 Oct 2026 bug)', () => {
  test('the leg to an appointment at home is flagged toHome and the overlay draws no switch', () => {
    const c = load();
    const a = add(c, { at: '09:30', to: '10:30', s: { address: OSBORNE, patient: 'Adon' } });
    add(c, { at: '11:00', to: '11:45', s: { address: HOME.addr, title: 'Resource Preparation', type: 'custom' } });
    const leg = legs(c).find((x) => x.kind === 'between');
    expect([leg.via, leg.toHome, leg.homeAvailable, leg.gapFromSessionId]).toEqual(['home-return', true, false, a.id]);
    const appended = [];
    const col = { appendChild: (n) => appended.push(n) };
    const made = [];
    c.document.createElement = () => { const n = { style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, appendChild: (k) => made.push(k), querySelector: () => null, querySelectorAll: () => [] }; return n; };
    c.renderSegmentOverlay(col, leg);
    expect(made.some((n) => n.className === 't-switch')).toBe(false);
  });
});

describe('the travel panel names the real next stop (28 Oct 2026)', () => {
  function panelFor(c, pick) {
    const body = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
    c.document.getElementById = (id) => (id === 'travel-panel-body' ? body : null);
    c._renderTravelPanel(legs(c).find(pick));
    return body.innerHTML;
  }
  test('session → desk work: where it happens, not Direct / Via home; never "next client"', () => {
    const c = load();
    add(c, { at: '09:30', to: '10:30', s: { address: OSBORNE, patient: 'Adon Palliveettil' } });
    const d = add(c, { at: '11:00', to: '11:45', s: { title: 'Resource Preparation', booking: { kind: 'resource-prep', group: 'nf2f' }, type: 'custom', travel: { desk: 'home' } } });
    const html = panelFor(c, (x) => x.gapToSessionId === d.id);
    expect(html).toContain('to Home · 11:00');
    expect(html).toContain('>Do it at home</button>');
    expect(html).toContain('>Do it here (no drive)</button>');
    expect(html).not.toContain('tp-plan-hint');   // no explanatory sub-text (22 Nov 2026)
    expect(html).not.toContain('data-mode="home"');
    expect(html).not.toMatch(/next client/);
  });
  test('desk work done where you are shows in the gap with one click to move it home', () => {
    const c = load();
    add(c, { at: '09:30', to: '10:30', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '10:40', to: '11:30', s: { title: 'Case Noting', booking: { kind: 'case-noting', group: 'nf2f' }, type: 'custom' } });
    const html = panelFor(c, (x) => x.kind === 'end');
    expect(html).toContain('Desk work in this gap');
    expect(html).not.toContain('tp-plan-hint');
    expect(html).toContain('data-desk-set="home"');
  });
  test('between two clients the direct option names the next client', () => {
    const c = load();
    add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'A' } });
    const b = add(c, { at: '12:00', to: '13:00', s: { address: JOONDALUP, patient: 'Sam Pell' } });
    expect(panelFor(c, (x) => x.kind === 'between' && x.toSessionId === b.id)).toContain('>Go direct to Sam Pell</button>');
  });
  test('the travel panel shows no grey sub-text: no direct-drive reason, no "Saved to this appointment", no calculated-time note (22 Nov 2026)', () => {
    const c = load();
    add(c, { at: '10:00', to: '11:00', s: { address: OSBORNE, patient: 'A', dbId: 11 } });
    const b = add(c, { at: '12:00', to: '13:00', s: { address: JOONDALUP, patient: 'Sam Pell', dbId: 12 } });
    const html = panelFor(c, (x) => x.kind === 'between' && x.toSessionId === b.id);
    expect(html).toContain('>Go direct to Sam Pell</button>');
    expect(html).not.toContain('tp-plan-hint');
    expect(html).not.toMatch(/so it is a direct drive|Saved to this appointment|Calculated time|travel to this appointment|not sent to Outlook/);
  });
});


describe('before / after answered in "Blocks to review" (19 Nov 2026)', () => {
  const home = { kind: 'address', address: '', label: 'Home', purpose: 'home', source: 'block_review' };
  const school = { kind: 'address', address: SCHOOL, label: 'School', purpose: 'elsewhere', source: 'block_review' };

  test('"before: Home" on the later stop sends a short gap home', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '11:30', to: '12:30', s: { address: JOONDALUP, patient: 'B', travel: { before: home } } });   // too short to go home by itself
    expect(legs(c).filter((x) => x.kind === 'between').map((x) => x.via)).toEqual(['home-return', 'home-out']);
  });

  test('"after: Home" on the earlier stop does the same', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: home } } });
    add(c, { at: '11:30', to: '12:30', s: { address: JOONDALUP, patient: 'B' } });
    expect(legs(c).filter((x) => x.kind === 'between').map((x) => x.via)).toEqual(['home-return', 'home-out']);
  });

  test('"before: an address" on the later stop routes through that place', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A' } });
    add(c, { at: '14:00', to: '15:00', s: { address: JOONDALUP, patient: 'B', travel: { before: school } } });
    const L = legs(c).filter((x) => x.kind === 'between');
    expect(L.map((x) => x.via)).toEqual(['place-in', 'place-out']);
    expect(L[0].toLoc.label).toBe('School');
  });

  test('a Smart Booking "after: home" mid-day keeps its old meaning (day ends only)', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: { kind: 'base', id: 'home-1', purpose: 'home' } } } });
    add(c, { at: '11:30', to: '12:30', s: { address: JOONDALUP, patient: 'B' } });
    expect(legs(c).filter((x) => x.kind === 'between').map((x) => x.via)).toEqual([null]);
  });

  test('an explicit Direct choice made later still wins', () => {
    const c = load();
    add(c, { at: '09:00', to: '10:00', s: { address: OSBORNE, patient: 'A', travel: { after: home, next: 'direct' } } });
    add(c, { at: '11:30', to: '12:30', s: { address: JOONDALUP, patient: 'B' } });
    expect(legs(c).filter((x) => x.kind === 'between').map((x) => x.via)).toEqual([null]);
  });
});

// 21 Nov 2026 audit (P-05): every overlay refresh rebuilt every badge with
// four listeners each (204 per 3 refreshes in the harness). Badges are now
// keyed by tile and updated in place; one delegated set on #cal-grid.
describe('travel badges are keyed, with one delegated listener', () => {
  const fn = (name) => { const at = SRC.indexOf('function ' + name + '('); const rest = SRC.slice(at); return rest.slice(0, rest.indexOf('\n}\n') + 2); };
  test('a refresh reuses the badge and adds no listener to it', () => {
    const src = fn('decorateTravelBadges');
    expect(src).not.toMatch(/addEventListener/);
    expect(src).toContain("let b = old;");
    expect(src).toContain("b.__tb = { id: s.id, state: st.state, leg: st.leg || null };");
  });
  test('the delegated listener is bound once, in the capture phase, so it stops the tile drag first', () => {
    const src = fn('_bindTravelBadgeClicks');
    expect(src).toContain('if (!grid || grid.__travelBadgeBound) return;');
    expect(src).toMatch(/\['pointerdown', 'mousedown', 'touchstart'\]\.forEach\(t => grid\.addEventListener\(t, e => \{ if \(badgeOf\(e\)\) e\.stopPropagation\(\); \}, true\)\);/);
    expect(src).toMatch(/grid\.addEventListener\('click', async \(e\) => \{[\s\S]*\}, true\);/);
    expect(src).toContain('window.SESSIONS[st.id]');   // the session is looked up when clicked, never a stale closure
  });
});

'use strict';

// A travel line keeps the carrying session as calendar_event_id (the claim key),
// but its displayed source must be the drive itself, timed — 5 Dec 2026, after a
// travel line read "Client Appointment — Felicia Lortan · 11:30 am" like its session.

const T = require('../billing/travel-line-source');

const HOME_CLIENT = 'c-felicia';
const ev = (id, title, start, end, client) => ({ id, title, start_time: start, end_time: end, client_id: client, is_deleted: false });
const A = '11111111-1111-4111-8111-111111111111';   // Adli, 9:00–10:00
const F = '22222222-2222-4222-8222-222222222222';   // Felicia, 11:30–12:20
const N = '33333333-3333-4333-8333-333333333333';   // Noah, 13:00–14:00
const events = new Map([
  [A, ev(A, 'Client Appointment — Adli Jenson', '2026-11-24T01:00:00Z', '2026-11-24T02:00:00Z', 'c-adli')],
  [F, ev(F, 'Client Appointment — Felicia Lortan', '2026-11-24T03:30:00Z', '2026-11-24T04:20:00Z', HOME_CLIENT)],
  [N, ev(N, 'Client Appointment — Noah Smith', '2026-11-24T05:00:00Z', '2026-11-24T06:00:00Z', 'c-noah')],
]);
const line = (legs, extra = {}) => ({
  component: 'TRAVEL_LABOUR', client_id: HOME_CLIENT, practitioner_user_id: 'u1', calendar_event_id: F,
  calculation: { method: 'ndis_rule_book_2026_11', legs }, ...extra,
});

describe('travel-line-source', () => {
  test('leg ids name their events; anything not a uuid is ignored', () => {
    expect(T.legEnds(`start:${F}`)).toEqual({ fromId: null, toId: F });
    expect(T.legEnds(`between:${A}:${F}`)).toEqual({ fromId: A, toId: F });
    expect(T.legEnds(`return:${N}`)).toEqual({ fromId: N, toId: null });
    expect(T.legEnds("between:x';drop:y")).toEqual({ fromId: null, toId: null });
  });

  test('a between drive leaves when the earlier session ends and arrives minutes later', () => {
    const s = T.travelSource(line([
      { id: `between:${A}:${F}`, kind: 'BETWEEN', included: true, minutes: 29 },
    ]), events);
    expect(s.own).toHaveLength(1);
    const g = s.own[0];
    expect(g.departAt).toBe('2026-11-24T02:00:00.000Z');
    expect(g.arriveAt).toBe('2026-11-24T02:29:00.000Z');
    expect(g.fromTitle).toBe('Client Appointment — Adli Jenson');
    expect(g.toEventId).toBe(F);
    // Not the carrying session's 11:30 start.
    expect(g.departAt).not.toBe(events.get(F).start_time);
  });

  test('an outbound drive arrives at its session start and left minutes earlier', () => {
    const g = T.travelSource(line([{ id: `start:${F}`, kind: 'OUTBOUND', included: true, minutes: 30 }]), events).own[0];
    expect(g.arriveAt).toBe('2026-11-24T03:30:00.000Z');
    expect(g.departAt).toBe('2026-11-24T03:00:00.000Z');
  });

  test('only included legs touching this client are its own; the rest stay in the day list, in time order', () => {
    const s = T.travelSource(line([
      { id: `return:${N}`, kind: 'RETURN', included: true, minutes: 20 },
      { id: `between:${F}:${N}`, kind: 'BETWEEN', included: true, minutes: 15 },
      { id: `start:${A}`, kind: 'OUTBOUND', included: true, minutes: 25 },
      { id: `between:${A}:${F}`, kind: 'BETWEEN', included: false, minutes: 29 },
    ]), events);
    expect(s.legs.map(g => g.legId)).toEqual([`start:${A}`, `between:${A}:${F}`, `between:${F}:${N}`, `return:${N}`]);
    expect(s.own.map(g => g.legId)).toEqual([`between:${F}:${N}`]);
  });

  test('non-travel lines, travel blocks and lines without legs are left alone', () => {
    expect(T.travelSource({ component: 'SESSION', calculation: { legs: [] } }, events)).toBeNull();
    expect(T.travelSource(line([], { calculation: { method: 'travel_block', legs: [] } }), events)).toBeNull();
    expect(T.travelSource(line(undefined, { calculation: { method: 'old' } }), events)).toBeNull();
  });

  test('attachTravelSources reads events once, scoped to the lines’ practitioners', async () => {
    const q = { query: jest.fn(async () => ({ rows: [...events.values()] })) };
    const lines = [line([{ id: `between:${A}:${F}`, kind: 'BETWEEN', included: true, minutes: 29 }]),
      { component: 'SESSION', calendar_event_id: F }];
    await T.attachTravelSources(q, lines);
    expect(q.query).toHaveBeenCalledTimes(1);
    const [sql, params] = q.query.mock.calls[0];
    expect(sql).toMatch(/user_id::text = ANY/);
    expect(params).toEqual([[A, F], ['u1']]);
    expect(lines[0].travel_source.own[0].departAt).toBe('2026-11-24T02:00:00.000Z');
    expect(lines[0].calendar_event_id).toBe(F);              // the claim key is untouched
    expect(lines[1].travel_source).toBeUndefined();
  });

  test('no travel lines → no query', async () => {
    const q = { query: jest.fn() };
    await T.attachTravelSources(q, [{ component: 'SESSION' }]);
    expect(q.query).not.toHaveBeenCalled();
  });
});

'use strict';

/** REFERRAL PROGRAM — suburbs: the name list, the map file, and the rules. All contacts are invented. */

const fs = require('fs');
const path = require('path');
const S = require('../referral-suburbs');

const MAP = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'current', 'referral-suburbs.json'), 'utf8'));
const code = (name) => [...S.SUBURBS.values()].find((s) => s.name === name).code;
const [JOON, WANN, BROOME, HALLS] = ['Joondalup', 'Wanneroo', 'Broome', 'Halls Creek'].map(code);
const contact = (over = {}) => ({ office_regions: [], coverage_regions: [], coverage_note: null, ...over,
  suburbs: { office: { confirmed: [], to_check: [], ...over.office }, coverage: { confirmed: [], to_check: [], ...over.coverage } } });

describe('the map file and the name list', () => {
  test('hold the same suburbs, once each, across all of WA', () => {
    expect(MAP.suburbs).toHaveLength(S.SUBURBS.size);
    expect(MAP.suburbs.length).toBeGreaterThan(1650);
    for (const [c, name, councils, region] of MAP.suburbs) expect(S.SUBURBS.get(c)).toEqual({ code: c, name, councils, region });
    expect(new Set(MAP.suburbs.map((s) => s[1])).size).toBe(MAP.suburbs.length);
    expect(new Set(MAP.suburbs.map((s) => s[3]))).toEqual(new Set(Object.keys(MAP.regions)));
  });
  test('every shape closes, and no edge belongs to more than two suburbs', () => {
    const ends = MAP.arcs.map((a) => { let x = 0, y = 0; const p = []; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; p.push(`${x},${y}`); } return [p[0], p[p.length - 1]]; });
    const uses = {}, open = [];
    for (const s of MAP.suburbs) for (const ring of s[6]) {
      const seq = ring.map((i) => { const n = i < 0 ? ~i : i; uses[n] = (uses[n] || 0) + 1; return i < 0 ? [...ends[n]].reverse() : ends[n]; });
      seq.forEach((e, i) => { if (e[1] !== seq[(i + 1) % seq.length][0]) open.push(s[1]); });
    }
    expect(open).toEqual([]);
    expect(Math.max(...Object.values(uses))).toBe(2);
  });
  test('known places are in the right region', () => {
    expect(S.SUBURBS.get(JOON)).toMatchObject({ councils: ['Joondalup'], region: 'perth_metro' });
    expect(S.SUBURBS.get(code('Kununurra')).region).toBe('east_kimberley');
    expect(S.SUBURBS.get(BROOME).region).toBe('west_kimberley');
    expect(S.SUBURBS.get(code('Mandurah')).region).toBe('peel');
  });
  test('says where it came from, and is not Google’s', () => {
    expect(S.SOURCE).toMatchObject({ licence: 'CC BY 4.0', year: 2021 });
    expect(S.SOURCE.name).toMatch(/^ABS /);
  });
});

describe('nothing is guessed', () => {
  const chosen = new Set([JOON]);
  test('an office in a suburb does not make it covered', () => {
    const p = contact({ office: { confirmed: [JOON] } });
    expect(S.standing(p, 'office', chosen)).toBe('confirmed');
    expect(S.standing(p, 'coverage', chosen)).toBe('unknown');
    expect(S.detail(p)).toBe('unknown');
  });
  test('a broad area stays broad, whether chosen from the list or in their words', () => {
    for (const p of [contact({ coverage_regions: ['north_of_river'] }), contact({ coverage_note: 'All of WA' })]) {
      expect(S.standing(p, 'coverage', chosen)).toBe('broad');
      expect(S.detail(p)).toBe('broad');
    }
    // Even a region that is a town: the practice never said where it ends.
    expect(S.standing(contact({ coverage_regions: ['broome'] }), 'coverage', new Set([BROOME]))).toBe('broad');
  });
  test('confirmed, to check, elsewhere and unknown are told apart', () => {
    expect(S.standing(contact({ coverage: { confirmed: [JOON, WANN] } }), 'coverage', chosen)).toBe('confirmed');
    expect(S.standing(contact({ coverage: { to_check: [JOON] } }), 'coverage', chosen)).toBe('to_check');
    expect(S.standing(contact({ coverage: { confirmed: [WANN] } }), 'coverage', chosen)).toBe('elsewhere');
    expect(S.standing(contact({ coverage: { confirmed: [WANN] }, coverage_regions: ['wheatbelt'] }), 'coverage', chosen)).toBe('broad');
    expect(S.standing(contact(), 'coverage', chosen)).toBe('unknown');
    expect(S.detail(contact({ coverage: { confirmed: [WANN], to_check: [JOON] } }))).toBe('to_check');
  });
  test('a contact in several suburbs counts once in the council and the region', () => {
    const t = S.tally([contact({ coverage: { confirmed: [JOON], to_check: [WANN, BROOME] } }), contact({ coverage: { to_check: [JOON] } })]);
    expect(t.coverage.suburbs).toEqual({ [JOON]: [1, 1], [WANN]: [0, 1], [BROOME]: [0, 1] });
    expect(t.coverage.regions).toEqual({ perth_metro: [1, 1], west_kimberley: [0, 1] });
    expect(t.coverage.councils).toEqual({ Joondalup: [1, 1], Wanneroo: [0, 1], Broome: [0, 1] });
    expect(t.office).toEqual({ suburbs: {}, councils: {}, regions: {} });
  });
});

describe('names already written down', () => {
  const names = (t) => S.namesIn(t).map((h) => S.nameOf(h.code));
  test('finds whole names with capitals, and leaves the city alone', () => {
    expect(names('We visit Halls Creek, Joondalup and Broome.')).toEqual(['Halls Creek', 'Joondalup', 'Broome']);
    expect(names('Across Perth and the Kimberley, a success, on the hill')).toEqual([]);
  });
  test('offers each with its words, and not what is already recorded', () => {
    const p = contact({ blurb: 'Covers Joondalup and Wanneroo', branch: 'Broome', coverage: { confirmed: [WANN] } });
    const got = S.mentions(p, [{ evidence: [{ field: 'coverage_regions', quote: 'We also travel to Halls Creek', url: 'https://example.test/areas' }, { field: 'name', quote: 'Derby Care' }] }]);
    expect(got.map((m) => [m.kind, m.code, m.url])).toEqual([['coverage', JOON, null], ['office', BROOME, null], ['coverage', HALLS, 'https://example.test/areas']]);
    expect(got[2].quote).toContain('travel to Halls Creek');
  });
});

test('a save must be whole, from the list, and one of two states', () => {
  expect(S.cleanSave({ coverage: [{ code: JOON, state: 'confirmed' }], office: [] }).errors).toEqual([]);
  expect(S.cleanSave({ coverage: [] }).errors[0].field).toBe('office');
  expect(S.cleanSave({ coverage: [{ code: '1', state: 'confirmed' }], office: [] }).errors).toHaveLength(1);
  expect(S.cleanSave({ coverage: [{ code: JOON, state: 'maybe' }], office: [] }).errors).toHaveLength(1);
});

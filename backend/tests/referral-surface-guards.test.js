'use strict';

/** REFERRAL PROGRAM — static guards over the browser side, and its pure helpers. */

const fs = require('fs');
const path = require('path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
const JS = fs.readFileSync(path.join(FRONTEND, 'referrals.js'), 'utf8');
const CSS = fs.readFileSync(path.join(FRONTEND, 'referrals.css'), 'utf8');
const SHELL = fs.readFileSync(path.join(FRONTEND, 'mockup_v3.html'), 'utf8');
const R = require(path.join(FRONTEND, 'referrals.js'));
const model = require('../referral-model');

describe('shell', () => {
  test('the tab starts hidden, is permission-gated, and boots the module', () => {
    expect(SHELL).toMatch(/data-tab="referrals" style="display:none;"/);
    expect(SHELL).toContain("referrals: 'referrals.view' }");
    expect(SHELL).toContain('<div id="rf-root" class="rf-root"></div>');
    expect(SHELL).toContain("if (name === 'referrals' && window.Referrals");
    expect(SHELL.match(/\['Clients', \[[^\]]*'referrals'\]\]/g)).toHaveLength(2);
  });
});

describe('suburb map', () => {
  const M = require(path.join(FRONTEND, 'referral-map.js'));
  const MAP_JS = fs.readFileSync(path.join(FRONTEND, 'referral-map.js'), 'utf8');
  const MAP_CSS = fs.readFileSync(path.join(FRONTEND, 'referral-map.css'), 'utf8');
  const data = M.decode(JSON.parse(fs.readFileSync(path.join(FRONTEND, 'referral-suburbs.json'), 'utf8')));
  test('needs no key and asks nobody outside the portal', () => {
    const code = MAP_JS.replace(/http:\/\/www\.w3\.org\/2000\/svg/, '');
    expect(code).not.toMatch(/https?:\/\/|googleapis|localStorage|sessionStorage/);
    expect(MAP_JS).toMatch(/FILE = '\/referral-suburbs\.json\?v=\d+'/);
  });
  test('its file is served fresh when it changes', () => {
    // Cached for a year by its ?v=. Rebuilt the file? Raise v in referral-map.js, its pin, and this print.
    const print = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(FRONTEND, 'referral-suburbs.json'))).digest('hex').slice(0, 12);
    expect([MAP_JS.match(/referral-suburbs\.json\?v=(\d+)/)[1], print]).toEqual(['1', '4c2471e8f9b3']);
  });
  test('finds a suburb or a whole council area by name', () => {
    expect(M.search(data, 'mt haw')[0]).toMatchObject({ kind: 'suburb', name: 'Mount Hawthorn' });
    expect(M.search(data, 'joondalup').map((x) => [x.kind, x.name, x.codes.length > 1])).toEqual([['suburb', 'Joondalup', false], ['council', 'Joondalup', true]]);
    expect(M.search(data, 'zzz')).toEqual([]);
    expect(M.search(data, ' ')).toEqual([]);
  });
  test('councils show first and open into their suburbs closer in', () => {
    const c = data.areas.Joondalup;
    expect(c.codes.length).toBeGreaterThan(20);
    expect(M.isOpen(c, 0.03)).toBe(false);
    expect(M.isOpen(c, 1)).toBe(true);
    // Every suburb belongs to exactly one council, so nothing is lost or counted twice.
    const all = Object.values(data.areas).flatMap((a) => a.codes);
    expect([all.length, new Set(all).size]).toEqual([data.list.length, data.list.length]);
  });
  test('pressing a contact chooses it on the map; "Show details" opens the popup', () => {
    const js = fs.readFileSync(path.join(__dirname, '../../frontend/current/referrals.js'), 'utf8');
    // With the map hidden, or in the trash, there is nothing to choose: the row opens the details.
    expect(js).toMatch(/var picks = S\.mapOpen && !p\.archived_at;/);
    expect(js).toMatch(/data-act="' \+ \(picks \? 'company' : 'open'\)/);
    expect(js).toMatch(/rf-details" data-act="open"[^\n]*>Show details</);
  });
  test('the map shows where they work, never where their office is', () => {
    expect(MAP_JS).toContain('if (!codes.length && !zones.length) return null;'); // unknown: the map stays put
    expect(MAP_JS).not.toMatch(/\.office\b|officeAreas|rm-pin'/);
    const foot = JS.slice(JS.indexOf('function footprint(p)'), JS.indexOf('function companyHtml()'));
    expect(foot).toContain('p.coverage_regions');
    expect(foot).not.toMatch(/office_regions|suburbs\.office/);
    // regionNames([]) says "Unknown / unmapped": never pass that off as an area they cover.
    expect(JS).toContain("p.coverage_regions.length ? regionNames(p.coverage_regions) : ''");
  });
  test('every broad area has a place on the map, as a circle and not as suburbs', () => {
    // An area the map did not know flew it to a blank view (30 Dec 2026).
    const { REGIONS } = require('../referral-model');
    for (const r of REGIONS) {
      const [z] = M.zonesOf([r]);
      expect([r.key, z && z.label]).toEqual([r.key, r.label]);
      const [x, y, w, h] = z.at;
      expect([r.key, x > data.box[0] && x < data.box[2] && y > data.box[1] && y < data.box[3] && w > 0 && h > 0]).toEqual([r.key, true]);
    }
    const pick = (...keys) => M.zonesOf(REGIONS.filter((r) => keys.includes(r.key))).map((z) => z.label);
    expect(pick('north_of_river', 'south_of_river', 'central_perth', 'albany')).toEqual(['Perth metro', 'Albany']);
    expect(pick('north_of_river', 'albany')).toEqual(['North of river', 'Albany']);
    expect(M.zonesOf([{ key: 'somewhere_new', label: 'New' }])).toEqual([]);
    expect(M.zonesOf(undefined)).toEqual([]);
  });
  test('the words above the map say how sure a service area is', () => {
    const cover = (a, b) => ({ confirmed: Array(a).fill('x'), to_check: Array(b).fill('x') });
    expect(R.serviceLine(cover(2, 1), '', null)).toBe('Covers 2 suburbs confirmed, 1 suburb to check (dashed).');
    expect(R.serviceLine(cover(0, 0), 'Albany', 'Albany and Perth Metro')).toBe('Covers broadly Albany: a rough circle, suburbs not confirmed. In their words: “Albany and Perth Metro”.');
    expect(R.serviceLine(cover(0, 0), '', 'All of WA')).toBe('In their words: “All of WA”. Not on the map until a broad area or suburb is recorded.');
    expect(R.serviceLine(cover(0, 0), '', null)).toBe('Service area not recorded, so there is nothing to show on the map.');
  });
  test('two neighbours are ringed as one patch', () => {
    const of = (n) => data.list.find((s) => s.name === n).code;
    const edges = (codes) => M.outline(data, codes).split('M').length - 1;
    expect(edges([of('Joondalup'), of('Edgewater')])).toBeLessThan(edges([of('Joondalup')]) + edges([of('Edgewater')]));
    expect(M.outline(data, [])).toBe('');
  });
  test('one suburb at a time, unless "Select multiple" is on', () => {
    const n = R.nextChoice;
    expect(n([], ['a'], false)).toEqual(['a']);
    expect(n(['a'], ['b'], false)).toEqual(['b']);
    expect(n(['a', 'b'], ['b'], false)).toEqual(['b']);
    expect(n(['a'], ['a'], false)).toEqual([]);
    expect(n(['a'], ['b'], true)).toEqual(['a', 'b']);
    expect(n(['a', 'b'], ['a'], true)).toEqual(['b']);
    // A whole council: added in one press, never half-removed.
    expect(n(['a', 'x'], ['a', 'b'], true, true)).toEqual(['x', 'a', 'b']);
    expect(n(['x'], ['a', 'b'], false, true)).toEqual(['a', 'b']);
    expect(JS).toContain('multi: false,');
  });
  test('says what is confirmed, to check, and an office, apart', () => {
    expect(M.describe('X', [2, 1], [1, 0]).text).toBe('2 cover it · 1 to check · 1 office here');
    expect(M.describe('X').text).toBe('Nobody recorded here');
  });
  test('every map region has a colour, and night has its own', () => {
    for (const r of Object.keys(data.regions)) expect(MAP_CSS).toContain(`.rm-${r}`);
    expect(MAP_CSS).toContain(':root[data-theme="dark"] .rm {');
  });
  test('the list says who might cover a suburb, and why that is not known', () => {
    expect(R.standingsLine({ confirmed: 1, to_check: 0, broad: 1, unknown: 2, elsewhere: 4 }, 'coverage'))
      .toBe('These might also cover it, but nobody has confirmed it: 1 has only a broad area recorded, 2 have no area recorded.');
    expect(R.standingsLine({ confirmed: 1, to_check: 0, broad: 0, unknown: 0, elsewhere: 4 }, 'coverage')).toBe('');
    expect(R.someOf(['A', 'B', 'C', 'D', 'E'], 3)).toBe('A, B, C and 2 more');
    expect(R.someOf(['A', 'B', 'C', 'D'], 3)).toBe('A, B, C and D');
  });
  test('broad areas are still a list, drawn from the server’s own keys', () => {
    expect(JS).toContain('S.meta.regions.map(function (r) {');
  });
});

describe('the screen says what it knows', () => {
  test('the map warns when Opal-served zones came from a partial read', () => {
    expect(R.zonesWarning({ complete: false })).toMatch(/only part of the client list/);
    expect(R.zonesWarning({ complete: true })).toBe('');
    expect(R.zonesWarning(null)).toBe('');
    expect(JS.slice(JS.indexOf('function regionPanel'), JS.indexOf('function resultsHtml'))).toContain('zonesWarning(S.zones)');
  });
  test('a partly failed search is not reported as no search', () => {
    expect(R.searchLine({ status: 'ok' })).toBe('');
    expect(R.searchLine({ status: 'partial', reason: 'No answer for Derby.' })).toBe('Part of the search did not complete: No answer for Derby.');
    expect(R.searchLine({ status: 'failed', reason: 'x' })).toMatch(/^No search was completed/);
  });
});

test('an entry that has gone, or was decided elsewhere, leaves the screen too', () => {
  for (const e of ['changed', 'not_found', 'already_decided']) expect(R.isStale({ data: { error: e } })).toBe(true);
  expect(R.isStale({ data: { error: 'invalid' } })).toBe(false);
  expect(R.isStale({})).toBe(false);
});
test('a decision refused as out of date reloads the queue on every path', () => {
  expect(JS.match(/await reloadIfChanged\(/g)).toHaveLength(3);
  expect(R.queueNotice(300, 412)).toBe('Showing the newest 300 of 412. The rest appear as you decide these.');
  expect(R.queueNotice(5, 5)).toBe('');
});

describe('one page', () => {
  test('there is no tab strip, and every other screen leads back', () => {
    expect(JS).not.toMatch(/rf-tabs|'review'/);
    expect(JS).toContain("btn('screen', '← Back to referrals'");
    const list = JS.slice(JS.indexOf('  function listHtml'), JS.indexOf('  function regionPanel'));
    expect(list).toContain("return waitingHtml() + linksHtml() + '<div class=\"rf-filters\">'");
  });
  test('search links carry fixed words only, in the page’s own order', () => {
    const links = R.linkSet({ key: 'support_coordinator', search: 'NDIS support coordination' }, 'Broome WA');
    expect(links.map((l) => l.label)).toEqual(['Search Google', 'Search Google Maps', 'NDIS provider register', 'NDIS coordinator offices', 'NDIS guide']);
    expect(links[0].url).toBe('https://www.google.com/search?q=NDIS%20support%20coordination%20Broome%20WA');
    expect(links[2].url).toContain('title=support%20coordination&');
    expect(links[2].url).toMatch(/field_registration_status_value=Approved$/);
    const school = R.linkSet({ key: 'education', search: 'education support school' }, null);
    expect(school[0].hint).toBe('education support school Western Australia');
    expect(school[2].url).not.toContain('?');
    for (const l of [...links, ...school]) expect(new URL(l.url).protocol).toBe('https:');
  });
  test('a contact is looked up by company, and a name cannot add to the address', () => {
    expect(R.lookupLinks({ kind: 'organisation', name: 'A&B = Co' })[0].url).toContain('?title=A%26B%20%3D%20Co&field');
    expect(R.lookupLinks({ kind: 'person', name: 'Sam Sample' }).map((l) => l.label)).toEqual(['Google']);
  });
});

describe('quick marks and the trash', () => {
  test('nothing moves for somebody who asked for less motion', () => {
    expect(JS).toMatch(/function move\(el, frames, opts\) \{\s+if \(still\(\)/);
    expect(JS.match(/\.animate\(/g)).toHaveLength(1);
    expect(CSS).toMatch(/prefers-reduced-motion: reduce/);
  });
  test('the trash keeps everybody, offers undo, and never deletes', () => {
    const t = JS.slice(JS.indexOf('  async function trash('), JS.indexOf('  async function putBack('));
    expect(t).toContain("/archive', { method: 'POST' }");
    expect(t).toContain("btn('restore', 'Undo'");
    expect(t).not.toContain('DELETE');
  });
  test('every tag has a picture', () => {
    for (const k of Object.keys(require('../referral-model').TAGS)) expect(JS).toMatch(new RegExp(`EMOJI = \\{.*\\b${k}: '`));
  });
});

describe('a list with nobody in it', () => {
  test('offers a way to fill it instead of filters and a map', () => {
    const list = JS.slice(JS.indexOf('  function listHtml'), JS.indexOf('  function regionPanel'));
    expect(list).toMatch(/if \(!m\.contacts\.active && unfiltered\(\)\) return startHtml\(\);/);
    for (const p of ['/restricted/splose-contacts', '/plan-managers', '/waitlist-referrers']) expect(JS).toContain(`path: '${p}'`);
  });
  test('says what each place held, and why anything was not added', () => {
    expect(R.fillLine({ queued: 3 })).toBe('3 found');
    expect(R.fillLine({ queued: 3, updated: 1, alreadySeen: 2 })).toBe('3 new, 3 already seen');
    expect(R.fillLine({ queued: 0, alreadySeen: 2 })).toBe('nothing new, 2 already seen');
    expect(R.fillLine({ queued: 0 })).toBe('none found');
    expect(R.fillLine({ queued: 1, left: { noReferrer: 4, family: 1, sameSurname: 1 } })).toBe('1 found, 2 left out as possibly private or incomplete');
    expect(R.addedLine({ accepted: 1, left: {} })).toBe('1 contact added.');
    expect(R.addedLine({ accepted: 2, left: { possible_duplicate: 1, invalid: 1 } }))
      .toBe('2 contacts added. 1 not added: may already be in the list, so compare them. 1 not added: details need fixing first.');
  });
});

describe('private data stays put', () => {
  test('nothing is kept in browser storage', () => {
    expect(JS).not.toMatch(/localStorage|sessionStorage|indexedDB|SploseSync/);
  });
  test('the import sends only the columns that were mapped', () => {
    const t = R.parseTable('Participant,NDIS number,Coordinator name,Role\n"Doe, Jo",430000000,Sam Sample,Support coordinator\n');
    const map = t[0].map((h) => R.guessColumn(h, 'waitlist'));
    expect(map).toEqual(['', '', 'name', 'role']);
    expect(R.mapRows(t, map)).toEqual([{ name: 'Sam Sample', role: 'Support coordinator' }]);
  });
  test('a bare Name, Email or Phone on a waitlist is assumed to be the participant’s', () => {
    for (const h of ['Name', 'Email', 'Phone']) expect(R.guessColumn(h, 'waitlist')).toBe('');
    expect(R.guessColumn('Name', 'list')).toBe('name');
    expect(R.guessColumn('Date of birth', 'list')).toBe('');
  });
  test('import columns match the server’s allowlist', () => {
    expect(Object.keys(R.IMPORT_LABELS).sort()).toEqual([...model.IMPORT_FIELDS].sort());
  });
});

test('source text cannot become markup or a script link', () => {
  expect(R.esc('<img onerror=\'x\'>"')).toBe('&lt;img onerror=&#39;x&#39;&gt;&quot;');
  expect(R.safeUrl('javascript:alert(1)')).toBe('');
  expect(R.safeUrl('https://example.org')).toBe('https://example.org');
});

test('colours come from the shell tokens, so night mode stays readable', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/current/referrals.css'), 'utf8');
  // White on the accent is the one fixed pair; the night accent keeps it readable.
  expect(css.replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-f]{3,8}\b/gi).filter((c) => c.toLowerCase() !== '#fff')).toEqual([]);
});

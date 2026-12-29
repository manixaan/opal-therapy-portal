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
    expect(SHELL.match(/\['Growth', \['referrals'\]\]/g)).toHaveLength(2);
  });
});

describe('region map and list', () => {
  test('the map has a spot for every region and the list is drawn from the same keys', () => {
    expect(Object.keys(R.MAP.spots).sort()).toEqual([...model.REGION_KEYS].sort());
    expect(JS).toContain('role="checkbox" tabindex="0"');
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

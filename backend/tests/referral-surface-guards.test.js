'use strict';

/** REFERRAL PROGRAM — static guards over the browser side, and its pure helpers. */

const fs = require('fs');
const path = require('path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
const JS = fs.readFileSync(path.join(FRONTEND, 'referrals.js'), 'utf8');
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

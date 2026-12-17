'use strict';

/**
 * WAITLIST — frontend pure helpers (node) and shell wiring.
 *
 * waitlist.js exports its side-effect-free helpers before it touches the DOM
 * (same shape as casenotes.js). The zone switcher must cycle All → MM1…MM7 →
 * No zone, unknown zones must land on All, and the export URL must only ever
 * carry the zone and area filters — never entry content.
 */

const fs = require('fs');
const path = require('path');
const {
  wlEsc, wlNormZone, wlZoneLabel, wlExportUrl, wlGroupByArea, wlNextZone, WL_ZONES,
} = require('../../frontend/current/waitlist.js');

const FRONTEND = path.join(__dirname, '../../frontend/current');

describe('zones', () => {
  test('All, MM1–MM7 and No zone, in switcher order', () => {
    expect(WL_ZONES).toEqual(['all', 'mm1', 'mm2', 'mm3', 'mm4', 'mm5', 'mm6', 'mm7', 'unzoned']);
    expect(WL_ZONES.map(wlZoneLabel)).toEqual(['All', 'MM1', 'MM2', 'MM3', 'MM4', 'MM5', 'MM6', 'MM7', 'No zone']);
  });
  test('normalises digits and case; anything else is All', () => {
    expect(wlNormZone('3')).toBe('mm3');
    expect(wlNormZone('MM7')).toBe('mm7');
    for (const bad of ['mm8', '', null, undefined, 'remote', '<x>']) expect(wlNormZone(bad)).toBe('all');
  });
  test('arrow keys wrap around the switcher', () => {
    expect(wlNextZone('all', 1)).toBe('mm1');
    expect(wlNextZone('mm7', 1)).toBe('unzoned');
    expect(wlNextZone('unzoned', 1)).toBe('all');
    expect(wlNextZone('all', -1)).toBe('unzoned');
  });
});

describe('export URL', () => {
  test('carries only zone and an encoded area', () => {
    expect(wlExportUrl('csv', 'mm7')).toBe('/api/waitlist/export.csv?zone=mm7');
    expect(wlExportUrl('pdf', 'all', 'Halls Creek')).toBe('/api/waitlist/export.pdf?zone=all&area=Halls%20Creek');
    expect(wlExportUrl('exe', 'bogus')).toBe('/api/waitlist/export.csv?zone=all');
  });
  test('the shareable zip carries emails only when ids are explicitly passed', () => {
    expect(wlExportUrl('zip', 'mm7')).toBe('/api/waitlist/export.zip?zone=mm7');
    expect(wlExportUrl('zip', 'mm7', '', [])).toBe('/api/waitlist/export.zip?zone=mm7');
    expect(wlExportUrl('zip', 'all', '', ['a', 'b'])).toBe('/api/waitlist/export.zip?zone=all&emails=a,b');
    expect(wlExportUrl('csv', 'all', '', ['a'])).toBe('/api/waitlist/export.csv?zone=all'); // never on CSV/PDF
  });
});

describe('group by area', () => {
  test('case-insensitive, sorted, order kept within a group', () => {
    const g = wlGroupByArea([
      { id: 1, area: 'Kununurra' }, { id: 2, area: 'Broome' }, { id: 3, area: 'kununurra' },
    ]);
    expect(g.map((x) => x.area)).toEqual(['Broome', 'Kununurra']);
    expect(g[1].entries.map((e) => e.id)).toEqual([1, 3]);
    expect(wlGroupByArea(null)).toEqual([]);
  });
});

describe('wlEsc', () => {
  test('escapes every HTML-significant character', () => {
    expect(wlEsc('<img src=x onerror="a(1)">')).toBe('&lt;img src=x onerror=&quot;a(1)&quot;&gt;');
    expect(wlEsc("O'B & co")).toBe('O&#39;B &amp; co');
    expect(wlEsc(null)).toBe('');
  });
});

describe('shell wiring', () => {
  const shell = fs.readFileSync(path.join(FRONTEND, 'mockup_v3.html'), 'utf8');
  const code = fs.readFileSync(path.join(FRONTEND, 'waitlist.js'), 'utf8');

  test('the tab is offered to owner and admin only', () => {
    const roleNav = shell.slice(shell.indexOf('var ROLE_NAV = {'), shell.indexOf('var ACCESS_DENIED_MESSAGE'));
    const block = (role) => roleNav.slice(roleNav.indexOf(role + ': {'), roleNav.indexOf('},', roleNav.indexOf(role + ': {')) + 300);
    expect(block('owner')).toContain("'waitlist'");
    expect(block('admin')).toContain("'waitlist'");
    const tail = roleNav.slice(roleNav.indexOf('therapist: {'));
    expect(tail).not.toContain("'waitlist'");
  });

  test('a mount, a tab button and a switchTab loader exist', () => {
    expect(shell).toContain('<section class="view" id="view-waitlist">');
    expect(shell).toContain('data-tab="waitlist"');
    expect(shell).toContain("name === 'waitlist' && window.Waitlist");
  });

  test('no console output, no inline handlers, no storage of entry data', () => {
    expect(code).not.toMatch(/console\./);
    expect(code).not.toMatch(/\bon(click|change|input)=/);
    expect(code).not.toMatch(/localStorage|sessionStorage/);
  });

  test('evidence is a download or an escaped text preview, never rendered as HTML', () => {
    expect(code).toMatch(/\/download" download>/);
    expect(code).toMatch(/<pre class="wl-preview-body">' \+ esc\(d\.body/);
    expect(code).not.toMatch(/<iframe|srcdoc/i);
  });

  test('share selection starts empty and lives in memory only', () => {
    expect(code).toMatch(/share: \{\}, preview: null/);
  });
});

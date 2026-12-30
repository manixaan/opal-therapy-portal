'use strict';

/** "SAVE TO OPAL" — what the Chrome button reads, where it may go, and what it asks for. Every company is invented. */

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { JSDOM } = require('jsdom');
const { opalReadPage } = require('../referral-extension/files/read-page');
const build = require('../referral-extension/build');
const model = require('../referral-model');

const read = (html, url, selected = '') => opalReadPage(new JSDOM(html, { url }).window.document, url, selected);
const POPUP = fs.readFileSync(path.join(__dirname, '../referral-extension/files/popup.js'), 'utf8');

describe('reading a company’s page', () => {
  const page = read(`<html><head><title>Support coordination | Redgum Coordination</title><meta name="description" content="Independent support coordination in the Kimberley.">
    <script type="application/ld+json">{"@context":"x","@graph":[{"@type":"LocalBusiness","name":"Redgum Coordination","telephone":"08 9000 1111","address":{"streetAddress":"1 Sample St","addressLocality":"Broome"}}]}</script>
    <script type="application/ld+json">{ broken</script></head>
    <body><h1>Support coordination</h1><p>We help people across Broome and Derby. Our team includes an occupational therapist.</p>
    <a href="mailto:Hello@redgum.example.test?subject=Hi">Email</a><a href="tel:+61890001111">Call</a><p>Mobile 0400 123 456. ABN 12 345 678 901</p>
    <a href="/refer?utm=1">Make a referral</a><a href="/contact">Contact us</a><img alt="logo@2x.png"><script>var x='script@hidden.test'</script></body></html>`,
  'https://www.redgum.example.test/services?gclid=abc#top', '  Ask for   Robin ');

  test('the company, its page and how to reach it', () => {
    expect(page).toMatchObject({ name: 'Redgum Coordination', website: 'https://www.redgum.example.test/', page: 'https://www.redgum.example.test/services',
      role: 'support_coordinator', emails: ['hello@redgum.example.test'], description: 'Independent support coordination in the Kimberley.', register: false });
    // One number written two ways is one number.
    expect(page.phones).toEqual(['+61890001111', '0400 123 456']);
  });
  test('what matters for a referral, as quotes and links to check', () => {
    expect(page.areas).toEqual(['derby', 'broome']);
    expect(page.ot).toBe('Our team includes an occupational therapist.');
    expect(page.notes).toEqual(['Ask for Robin', 'Address: 1 Sample St, Broome', 'ABN: 12 345 678 901',
      'Referral page: https://www.redgum.example.test/refer', 'Contact page: https://www.redgum.example.test/contact']);
  });
  test('every value it can suggest is one the portal knows', () => {
    const src = fs.readFileSync(path.join(__dirname, '../referral-extension/files/read-page.js'), 'utf8');
    for (const [, k] of src.matchAll(/^\s+\['(\w+)', \/|\], \['(\w+)', \//gm)) if (k) expect(Object.keys(model.ROLE_TYPES)).toContain(k);
    for (const k of page.areas) expect(model.REGION_KEYS).toContain(k);
  });
  test('Albany the town is an area; Albany Highway in Perth is not', () => {
    const areas = (t) => read(`<title>Sample</title><body><p>${t}</p></body>`, 'https://sample.example.test/').areas;
    expect(areas('We work in Albany and the Pilbara.')).toEqual(['albany', 'pilbara']);
    expect(areas('Visit 12 Albany Highway, or the south west corner.')).toEqual([]);
  });
  test('a bare page still gives something to edit', () => {
    expect(read('<title></title><body></body>', 'https://plain.example.test/')).toMatchObject({ name: 'plain.example.test', role: 'other', emails: [], phones: [], areas: [], ot: '', notes: [] });
  });
});

test('a provider’s page on the NDIS register gives the provider, not the Commission', () => {
  const page = read(`<title>SAMPLE CARE PTY LTD | NDIS Quality and Safeguards Commission</title><body><h1>SAMPLE CARE PTY LTD</h1>
    <div class="field field--name-field-abn"><div>ABN:</div><div class="field__item">12345678901</div></div>
    <div class="field field--name-field-head-office-address"><div>Head office address:</div><div class="field__item">Broome, Western Australia, 6725</div></div>
    <div class="field field--name-field-website"><div>Website:</div><div class="field__item">www.samplecare.example.test</div></div>
    <div class="field field--name-field-registration-status"><div>Registration status:</div><div class="field__item">Approved</div></div>
    <h2>Approved registration groups</h2><p>Assistance in coordinating or managing life stages, transitions and supports</p><p>Household Tasks</p><h2>Outlets</h2>
    <div class="field field--name-field-phone"><div>Phone:</div><div class="field__item">+61890001111</div></div><footer>contact@ndiscommission.gov.au 1800 035 544</footer></body>`,
  'https://www.ndiscommission.gov.au/provider-registration/sample-care-pty-ltd');
  expect(page).toMatchObject({ register: true, name: 'SAMPLE CARE PTY LTD', website: 'https://www.samplecare.example.test', phones: ['+61890001111'], emails: [], role: 'support_coordinator', areas: ['broome'] });
  expect(page.notes).toEqual(['NDIS registration: Approved', 'Registered for: Assistance in coordinating or managing life stages, transitions and supports; Household Tasks',
    'Address: Broome, Western Australia, 6725', 'ABN: 12345678901']);
});

describe('what the button may do', () => {
  test('it can reach one portal, and reads a page only when pressed', async () => {
    const zip = await JSZip.loadAsync(await build.buildZip('https://portal.example.test'));
    const m = JSON.parse(await zip.file('save-to-opal/manifest.json').async('string'));
    expect(m.permissions).toEqual(['activeTab', 'scripting']);
    expect(m.host_permissions).toEqual(['https://portal.example.test/*']);
    expect(m).not.toHaveProperty('content_scripts');
    expect(m).not.toHaveProperty('background');
    expect(m.name).toBe('Save to Opal');
    expect(await zip.file('save-to-opal/portal.js').async('string')).toContain('const PORTAL = "https://portal.example.test";');
    for (const f of [m.action.default_popup, 'popup.js', 'popup.css', 'read-page.js', ...Object.values(m.icons)]) expect(zip.file(`save-to-opal/${f}`)).toBeTruthy();
    expect(JSON.parse(build.files('http://localhost:5051')['manifest.json']).name).toBe('Save to Opal (test copy)');
  });
  test('the address is the server’s own, and never plain http outside this computer', () => {
    expect(build.portalOrigin({ APP_BASE_URL: 'https://portal.example.test/x' })).toBe('https://portal.example.test');
    expect(build.portalOrigin({ PORT: '5051' })).toBe('http://localhost:5051');
    expect(() => build.portalOrigin({ APP_BASE_URL: 'http://portal.example.test' })).toThrow(/https/);
  });
  test('it keeps nothing, holds no key, and builds no markup from a page', () => {
    expect(POPUP).not.toMatch(/innerHTML|insertAdjacentHTML|localStorage|chrome\.(storage|cookies)|password|Authorization/);
    expect(POPUP).toMatch(/splose\\\.com/);
  });
});

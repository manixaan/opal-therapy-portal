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
  wlAcceptAttr, wlFileAllowed, wlZipEmlNames, wlFileSize, wlOrderEvidence,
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
    expect(code).toMatch(/esc\(f\.downloadUrl\) \+ '" download>/);
    expect(code).toMatch(/<pre class="wl-preview-body">' \+ esc\(d\.body/);
    expect(code).not.toMatch(/<iframe|srcdoc/i);
  });

  test('quick view: PDF/Word go to the shared DocPreview, text via textContent', () => {
    expect(code).toMatch(/global\.DocPreview\.open\(\{/);
    expect(code).toMatch(/kind: f\.previewKind, url: f\.previewUrl/);
    expect(code).toMatch(/querySelector\('pre'\)\.textContent = txt/);
    expect(code).toMatch(/No preview for this file type/);
    // the viewer closes on Escape and returns focus
    expect(code).toMatch(/ev\.key === 'Escape'/);
    expect(code).toMatch(/viewerOpener\.focus\(\)/);
  });

  test('import posts one email per request to the import route', () => {
    expect(code).toMatch(/api\('\/api\/waitlist\/import\/email'/);
    expect(code).toMatch(/global\.JSZip\.loadAsync/);
  });

  test('share selection starts empty and lives in memory only', () => {
    expect(code).toMatch(/share: \{\}, newFiles: \[\]/);
  });
});

describe('attachments', () => {
  test('accept attribute lists every supported type', () => {
    const a = wlAcceptAttr();
    ['.eml', '.pdf', '.docx', '.doc', '.xlsx', '.xls', '.msg', '.png', '.jpg', '.jpeg', '.txt']
      .forEach((x) => expect(a.split(',')).toContain(x));
  });

  test('file type allow-list is by extension, case-insensitive', () => {
    expect(wlFileAllowed('Referral.PDF')).toBe(true);
    expect(wlFileAllowed('letter.docx')).toBe(true);
    expect(wlFileAllowed('photo.jpeg')).toBe(true);
    expect(wlFileAllowed('setup.exe')).toBe(false);
    expect(wlFileAllowed('page.html')).toBe(false);
    expect(wlFileAllowed('noext')).toBe(false);
    expect(wlFileAllowed('')).toBe(false);
  });

  test('zip import picks .eml entries and skips macOS resource forks', () => {
    expect(wlZipEmlNames([
      'a.eml', 'folder/b.EML', '__MACOSX/folder/._b.eml', 'folder/._c.eml', 'notes.txt', 'x.pdf',
    ])).toEqual(['a.eml', 'folder/b.EML']);
    expect(wlZipEmlNames(undefined)).toEqual([]);
  });

  test('file sizes are human readable', () => {
    expect(wlFileSize(0)).toBe('');
    expect(wlFileSize(512)).toBe('512 B');
    expect(wlFileSize(2048)).toBe('2 KB');
    expect(wlFileSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  test('attachments pulled from an email sit directly under it', () => {
    const out = wlOrderEvidence([
      { id: 'c1', sourceEvidenceId: 'e1' },
      { id: 'e1' },
      { id: 'p1' },
      { id: 'c2', sourceEvidenceId: 'e1' },
      { id: 'o1', sourceEvidenceId: 'gone' },
    ]).map((f) => f.id);
    expect(out).toEqual(['e1', 'c1', 'c2', 'p1', 'o1']);
  });
});

describe('browser-side header reading for reference import', () => {
  const fs2 = require('fs');
  const path2 = require('path');
  const { wlEmlHeaderText, wlParseEmlHeaders, wlDecodeWords, wlReferencePayload, WL_HEADER_LIMIT } = require('../../frontend/current/waitlist.js');
  const { emlHeaders } = require('../waitlist-routes');
  const u8 = (s) => new Uint8Array(Buffer.from(s, 'latin1'));
  const parse = (s) => wlParseEmlHeaders(wlEmlHeaderText(u8(s)));

  test('reads From name/address, date and Message-ID; never subject or body', () => {
    const eml = 'From: "Sample Referrer Q" <q@example.test>\r\nSubject: OT assessment for Sample Person Q\r\n'
      + 'Date: Tue, 15 Dec 2026 10:00:00 +0000\r\nMessage-ID: <syn-1@example.test>\r\n\r\nBody about therapy.\r\n';
    const p = parse(eml);
    expect(p).toEqual({ fromName: 'Sample Referrer Q', fromEmail: 'q@example.test', date: '2026-12-15', messageId: '<syn-1@example.test>' });
    expect(JSON.stringify(p)).not.toMatch(/Subject|assessment|therapy|Body/);
  });

  test('folded and RFC 2047 encoded names (B and Q, UTF-8 and Latin-1); LF-only line endings', () => {
    expect(wlDecodeWords('=?utf-8?B?U2FtcGxlIFLDqWbDqXJyZXI=?=')).toBe('Sample Référrer');
    expect(wlDecodeWords('=?ISO-8859-1?Q?Sample_R=E9f=E9rrer?=')).toBe('Sample Référrer');
    const p = parse('From: =?utf-8?Q?Sample_Ref?=\n =?utf-8?Q?errer_Z?= <z@example.test>\nDate: Mon, 14 Dec 2026 09:00:00 +0000\n\nx');
    expect(p).toMatchObject({ fromName: 'Sample Referrer Z', fromEmail: 'z@example.test', date: '2026-12-14' });
  });

  test('malformed or missing headers become null, not guesses', () => {
    expect(parse('Subject: hello\r\n\r\nbody')).toEqual({ fromName: null, fromEmail: null, date: null, messageId: null });
    expect(parse('From: not an address\r\nDate: someday soon\r\n\r\n')).toEqual({ fromName: null, fromEmail: null, date: null, messageId: null });
    expect(parse('From: bare@example.test\r\n\r\n')).toMatchObject({ fromName: null, fromEmail: 'bare@example.test' });
    expect(parse('')).toEqual({ fromName: null, fromEmail: null, date: null, messageId: null });
    expect(parse('garbage with no colon or blank line')).toEqual({ fromName: null, fromEmail: null, date: null, messageId: null });
  });

  test('only the header block is read, capped at 64 KB', () => {
    const big = 'From: a@example.test\r\n\r\n' + 'Message-ID: <in-body@example.test>\r\n';
    expect(parse(big).messageId).toBeNull();
    const noBlank = 'From: a@example.test\r\n' + 'X-Pad: ' + 'p'.repeat(WL_HEADER_LIMIT) + '\r\nMessage-ID: <late@example.test>\r\n';
    expect(parse(noBlank).messageId).toBeNull();
  });

  test('matches the server parser on the fixtures and synthetic variants (same row, same dedup key)', () => {
    const dir = path2.join(__dirname, 'fixtures/waitlist');
    const samples = fs2.readdirSync(dir).filter((n) => n.endsWith('.eml')).map((n) => fs2.readFileSync(path2.join(dir, n), 'latin1'));
    samples.push('From: =?utf-8?B?U2FtcGxlIFLDqWbDqXJyZXI=?= <r@example.test>\r\nDate: Wed, 16 Dec 2026 23:30:00 -0500\r\nMessage-ID:  <syn-2@example.test> \r\n\r\nx');
    samples.push('From: a@example.test\nDate: nonsense\n\n');
    for (const raw of samples) {
      const b = parse(raw); const s = emlHeaders(Buffer.from(raw, 'latin1'));
      expect({ fromName: b.fromName, fromEmail: b.fromEmail, date: b.date, messageId: b.messageId })
        .toEqual({ fromName: s.from.name, fromEmail: s.from.email, date: s.date, messageId: s.messageId });
    }
  });

  test('payload carries name, address, date and a digest of the Message-ID — never the raw id', async () => {
    const { messageIdDigest } = require('../waitlist-routes');
    const body = await wlReferencePayload({ fromName: 'N', fromEmail: 'n@example.test', date: '2026-12-01', messageId: '<raw-id-1@example.test>' }, 'Broome', 'MM5');
    expect(Object.keys(body).sort()).toEqual(['area', 'headers', 'mmmZone']);
    expect(Object.keys(body.headers).sort()).toEqual(['date', 'fromEmail', 'fromName', 'messageIdHash']);
    expect(body.headers.messageIdHash).toBe(messageIdDigest('<raw-id-1@example.test>')); // same key the server uses
    expect(JSON.stringify(body)).not.toMatch(/raw-id-1/);
    const none = await wlReferencePayload({ fromName: null, fromEmail: null, date: null, messageId: null }, '', '');
    expect(none).toEqual({ headers: { fromName: null, fromEmail: null, date: null, messageIdHash: null } });
  });

  test('digest is stable and non-ASCII safe', async () => {
    const { wlDigestHex } = require('../../frontend/current/waitlist.js');
    const { messageIdDigest } = require('../waitlist-routes');
    for (const id of ['<a@b>', '<Ünïcode-ïd@example.test>', ' <spaced@example.test> '.trim()]) {
      expect(await wlDigestHex(id)).toBe(messageIdDigest(id));
      expect(await wlDigestHex(id)).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

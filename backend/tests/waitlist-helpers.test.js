'use strict';

/**
 * WAITLIST — pure helpers (no DB, no network).
 *
 * The rules that matter most here:
 *   - the waitlist must not hold therapy data: free text that looks clinical
 *     (or an NDIS-number-shaped string) is rejected, ordinary admin text is not;
 *   - MMM zone is RECORDED, never inferred: blank stays null whatever the area;
 *   - the zone filter accepts All / unzoned / MM1–MM7 and nothing else;
 *   - CSV export cannot smuggle a spreadsheet formula and quotes correctly;
 *   - attachments are accepted by extension AND content (magic bytes), so a
 *     renamed executable is refused; files inside an email are pulled out;
 *   - an email import reads headers only (sender, date, Message-ID).
 */

const {
  formatRef,
  findRestrictedContent,
  parseZoneFilter,
  validateEntry,
  csvCell,
  toCsv,
  validateEmlUpload,
  pdfText,
  emlToText,
  validateEmailReference,
  parseEvidenceSelection,
  scriptJson,
  bundleHtml,
  detectFormat,
  decodeUpload,
  extractEmlAttachments,
  parseAddress,
  emlHeaders,
  previewKindOf,
  validateLabel,
  ACCEPTED_EXTENSIONS,
} = require('../waitlist-routes');

describe('formatRef', () => {
  test('pads to four digits with the WL prefix', () => {
    expect(formatRef(1)).toBe('WL-0001');
    expect(formatRef('42')).toBe('WL-0042');
    expect(formatRef(12345)).toBe('WL-12345');
  });
});

describe('no-therapy-data screen', () => {
  test.each([
    'Awaiting therapy start', 'Diagnosed last year', 'autism', 'ADHD', 'speech delay',
    'OT referral reason', 'NDIS plan review', 'behaviour   support', 'on medication',
    'FCA booked', 'goal: walking', 'Physio needed',
  ])('rejects %p', (text) => {
    expect(findRestrictedContent(text)).not.toBeNull();
  });

  test('rejects an NDIS-number-shaped string', () => {
    expect(findRestrictedContent('ref 431234567')).toBe('ndis number');
  });

  test.each([
    'Prefers a call after 3pm', 'Left voicemail', 'Kununurra', 'Halls Creek',
    'Call back next week — added to list', 'Asked about travel dates', null, '',
  ])('allows ordinary admin text %p', (text) => {
    expect(findRestrictedContent(text)).toBeNull();
  });

  test('matches whole words only', () => {
    expect(findRestrictedContent('Goalby Street')).toBeNull();     // not "goal"
    expect(findRestrictedContent('Speechley')).toBeNull();         // not "speech"
  });
});

describe('validateEntry', () => {
  const base = { contactName: 'Sample Person', area: 'Kununurra' };

  test('requires name and area on create, defaults status to waiting', () => {
    const r = validateEntry({});
    expect(r.errors.contactName).toBeTruthy();
    expect(r.errors.area).toBeTruthy();
    const ok = validateEntry(base);
    expect(ok.errors).toEqual({});
    expect(ok.value.status).toBe('waiting');
  });

  test('MMM zone is never inferred: blank stays null whatever the area', () => {
    for (const area of ['Kununurra', 'Perth', 'Broome']) {
      const r = validateEntry({ ...base, area });
      expect(r.value.mmm_zone).toBeNull();
    }
  });

  test('accepts MM1–MM7 as number or "MMn", rejects anything else', () => {
    expect(validateEntry({ ...base, mmmZone: 7 }).value.mmm_zone).toBe(7);
    expect(validateEntry({ ...base, mmmZone: 'MM3' }).value.mmm_zone).toBe(3);
    expect(validateEntry({ ...base, mmmZone: 'mm1' }).value.mmm_zone).toBe(1);
    for (const bad of [0, 8, 'MM8', 'remote', 2.5]) {
      expect(validateEntry({ ...base, mmmZone: bad }).errors.mmmZone).toBeTruthy();
    }
  });

  test('screens name, area and note for therapy content', () => {
    expect(validateEntry({ ...base, adminNote: 'needs speech therapy' }).errors.adminNote).toMatch(/therapy/);
    expect(validateEntry({ ...base, area: 'Autism unit' }).errors.area).toBeTruthy();
  });

  test('validates email, phone, dates and status', () => {
    const r = validateEntry({ ...base, contactEmail: 'nope', contactPhone: 'call me', nextFollowUp: '2026-02-30', status: 'urgent' });
    expect(Object.keys(r.errors).sort()).toEqual(['contactEmail', 'contactPhone', 'nextFollowUp', 'status']);
  });

  test('partial: only supplied keys are validated or written', () => {
    const r = validateEntry({ mmmZone: '' }, { partial: true });
    expect(r.errors).toEqual({});
    expect(r.value).toEqual({ mmm_zone: null });
    expect(validateEntry({ contactName: '' }, { partial: true }).errors.contactName).toBeTruthy();
    expect(validateEntry({}, { partial: true }).value).toEqual({});
  });

  test('unknown keys are ignored — there is no field to put therapy data in', () => {
    const r = validateEntry({ ...base, diagnosis: 'x', ndisNumber: '430000000', discipline: 'OT' });
    expect(Object.keys(r.value).sort()).toEqual(
      ['area', 'contact_email', 'contact_name', 'contact_phone', 'admin_note', 'mmm_zone', 'next_follow_up', 'status',
        'referrer_company', 'referrer_email', 'referrer_name'].sort());
  });
});

describe('parseZoneFilter', () => {
  test('All is the default', () => {
    expect(parseZoneFilter(undefined)).toBe('all');
    expect(parseZoneFilter('')).toBe('all');
    expect(parseZoneFilter('ALL')).toBe('all');
  });
  test('MM1–MM7 and bare digits', () => {
    for (let z = 1; z <= 7; z++) {
      expect(parseZoneFilter('mm' + z)).toBe(z);
      expect(parseZoneFilter('MM' + z)).toBe(z);
      expect(parseZoneFilter(String(z))).toBe(z);
    }
  });
  test('unzoned, and invalid → null', () => {
    expect(parseZoneFilter('unzoned')).toBe('unzoned');
    for (const bad of ['mm0', 'mm8', '8', 'remote', '1;drop']) expect(parseZoneFilter(bad)).toBeNull();
  });
});

describe('CSV export', () => {
  test('neutralises formula injection', () => {
    for (const lead of ['=', '+', '-', '@']) expect(csvCell(lead + 'SUM(A1)')).toBe("'" + lead + 'SUM(A1)');
  });
  test('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('l1\nl2')).toBe('"l1\nl2"');
    expect(csvCell(null)).toBe('');
  });
  test('header row, MMM label, blank zone, BOM and CRLF', () => {
    const csv = toCsv([
      { ref_number: 1, contact_name: 'Sample A', area: 'Kununurra', mmm_zone: 7, status: 'waiting', date_added: '2026-12-01', evidence_count: 2 },
      { ref_number: 2, contact_name: 'Sample B', area: 'Perth', mmm_zone: null, status: 'contacted', date_added: new Date('2026-12-02T00:00:00Z') },
    ]);
    expect(csv.charCodeAt(0)).toBe(0xFEFF);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('Ref,Name,Phone,Email,Referrer,Referrer company,Referrer email,Area,MMM zone,Status,Date added,Next follow-up,Admin note,Email evidence (count)');
    expect(lines[1]).toBe('WL-0001,Sample A,,,,,,Kununurra,MM7,waiting,2026-12-01,,,2');
    expect(lines[2]).toBe('WL-0002,Sample B,,,,,,Perth,,contacted,2026-12-02,,,0');
  });
});

describe('email evidence upload', () => {
  const data = Buffer.from('Subject: sample\r\n\r\nbody').toString('base64');
  test('accepts .eml only', () => {
    expect(validateEmlUpload({ fileName: 'sample.eml', fileData: data })).toBeNull();
    expect(validateEmlUpload({ fileName: 'SAMPLE.EML', fileData: data })).toBeNull();
    expect(validateEmlUpload({ fileName: 'x.msg', fileData: data })).toMatch(/\.eml/);
    expect(validateEmlUpload({ fileName: 'x.eml.exe', fileData: data })).toMatch(/\.eml/);
  });
  test('rejects path tricks, missing or non-base64 content', () => {
    expect(validateEmlUpload({ fileName: '../x.eml', fileData: data })).toMatch(/Invalid/);
    expect(validateEmlUpload({ fileName: 'x.eml', fileData: '' })).toMatch(/required/);
    expect(validateEmlUpload({ fileName: 'x.eml', fileData: '<html>' })).toMatch(/base64/);
  });
});

describe('pdfText', () => {
  test('keeps Latin-1, replaces what standard fonts cannot encode', () => {
    expect(pdfText('Café – “ok”')).toBe('Café - "ok"');
    expect(pdfText('日本')).toBe('??');
    expect(pdfText(null)).toBe('');
  });
});

describe('emlToText — text-only preview', () => {
  const crlf = (lines) => lines.join('\r\n');

  test('simple text/plain message: headers and body', () => {
    const out = emlToText(Buffer.from(crlf([
      'From: Sample <sample@example.test>', 'To: intake@example.test', 'Subject: Fabricated',
      'Date: Mon, 02 Nov 2026 09:00:00 +0800', '', 'Hello there.', 'Line two.',
    ])));
    expect(out).toMatchObject({ from: 'Sample <sample@example.test>', subject: 'Fabricated', htmlOnly: false, attachmentsOmitted: 0, truncated: false });
    expect(out.body).toBe('Hello there.\nLine two.');
  });

  test('decodes RFC 2047 subjects, quoted-printable and base64 bodies', () => {
    expect(emlToText(crlf(['Subject: =?utf-8?B?Q2Fmw6k=?=', 'Content-Transfer-Encoding: quoted-printable', '',
      'caf=C3=A9 soft=', 'wrap'])))
      .toMatchObject({ subject: 'Café', body: 'café softwrap' });
    expect(emlToText(crlf(['Content-Transfer-Encoding: base64', '', Buffer.from('decoded body').toString('base64')])).body)
      .toBe('decoded body');
  });

  test('multipart: prefers text/plain, counts attachments, never returns HTML', () => {
    const out = emlToText(crlf([
      'Subject: multi', 'Content-Type: multipart/mixed; boundary="B1"', '',
      '--B1', 'Content-Type: multipart/alternative; boundary="B2"', '',
      '--B2', 'Content-Type: text/plain; charset=utf-8', '', 'plain part', '--B2',
      'Content-Type: text/html', '', '<p>html <img src="https://tracker.example/x.png"></p>', '--B2--',
      '--B1', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="x.pdf"', '', 'JVBERi0=', '--B1--', '',
    ]));
    expect(out.body).toBe('plain part');
    expect(out.attachmentsOmitted).toBe(1);
    expect(out.body).not.toMatch(/<|tracker/);
  });

  test('HTML-only mail is reduced to text: no tags, scripts or remote URLs survive', () => {
    const out = emlToText(crlf(['Content-Type: text/html', '',
      '<html><head><style>p{}</style></head><body><script>alert(1)</script><p>Hi &amp; bye</p><img src="https://x.example/p.gif"></body></html>']));
    expect(out.htmlOnly).toBe(true);
    expect(out.body).toBe('Hi & bye');
  });

  test('long bodies are truncated and flagged', () => {
    const out = emlToText('Subject: x\r\n\r\n' + 'a'.repeat(60000));
    expect(out.truncated).toBe(true);
    expect(out.body.length).toBe(50000);
  });
});

describe('email references', () => {
  test('name required; folder paths and therapy content refused; date checked', () => {
    expect(validateEmailReference({ fileName: '2026-11-02 enquiry.eml', emailDate: '2026-11-02', note: 'Shared drive' }).errors).toEqual({});
    expect(validateEmailReference({}).errors.fileName).toBeTruthy();
    expect(validateEmailReference({ fileName: '../secret.eml' }).errors.fileName).toMatch(/folder/);
    expect(validateEmailReference({ fileName: 'C:\\mail\\x.eml' }).errors.fileName).toMatch(/folder/);
    expect(validateEmailReference({ fileName: 'x.eml', emailDate: '2026-13-01' }).errors.emailDate).toBeTruthy();
    expect(validateEmailReference({ fileName: 'autism report.eml' }).errors.fileName).toMatch(/therapy/);
    expect(validateEmailReference({ fileName: 'x.eml', note: 'diagnosis attached' }).errors.note).toMatch(/therapy/);
  });
});

describe('explicit evidence selection', () => {
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  test('absent → nothing selected', () => {
    expect(parseEvidenceSelection(undefined)).toEqual([]);
    expect(parseEvidenceSelection('')).toEqual([]);
  });
  test('ids are de-duplicated; anything malformed rejects the whole request', () => {
    expect(parseEvidenceSelection(`${a},${b},${a.toUpperCase()}`)).toEqual([a, b]);
    expect(parseEvidenceSelection(`${a},all`)).toBeNull();
    expect(parseEvidenceSelection(`${a};drop`)).toBeNull();
  });
});

describe('offline HTML snapshot', () => {
  test('embedded data cannot break out of its script block', () => {
    expect(scriptJson({ x: '</script><img onerror=1>' })).not.toMatch(/<|>/);
    const html = bundleHtml({ zone: 'all', generatedAt: 'now', entries: [
      { ref: 'WL-0001', contactName: '</script><script>alert(1)</script>', area: 'Kununurra', mmmZone: 7, emails: [] },
    ] });
    expect(html.match(/<\/script>/g)).toHaveLength(2); // only the two real closers
    expect(html).toContain('Read-only snapshot');
  });
});

describe('fabricated .eml fixture', () => {
  const fs = require('fs');
  const path = require('path');
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/waitlist/fabricated-enquiry.eml'));

  test('parses to text only: QP decoded, HTML/script/tracker dropped, attachment counted', () => {
    const out = emlToText(fixture);
    expect(out.subject).toBe('FABRICATED FIXTURE – waitlist enquiry');
    expect(out.from).toBe('Sample Person A <sample.a@example.test>');
    expect(out.body).toContain('free after 3pm on weekdays. Café test');
    expect(out.body).not.toMatch(/<|script|tracker|alert/);
    expect(out).toMatchObject({ htmlOnly: false, attachmentsOmitted: 1, truncated: false });
  });

  test('offline package page carries the preview as inert data and renders it with textContent', () => {
    const preview = emlToText(fixture);
    preview.body += '\n</script><img src=x onerror=alert(1)>';
    const html = bundleHtml({ zone: 'mm7', generatedAt: 'now', entries: [{
      ref: 'WL-0001', contactName: 'Sample Person A', area: 'Kununurra', mmmZone: 7,
      emails: [{ fileName: 'fabricated-enquiry.eml', path: 'emails/WL-0001/fabricated-enquiry.eml', preview }],
    }] });
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).not.toMatch(/innerHTML/);
    expect(html).toContain("t('pre',p.body");
    expect(html).toContain('free after 3pm');
  });
});

describe('attachments — format detection by name and content', () => {
  const fs = require('fs');
  const path = require('path');
  const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures/waitlist', n));

  test('accepts the supported types when the content matches', () => {
    expect(detectFormat('intake.pdf', fx('fabricated-intake-form.pdf'))).toEqual({ format: 'pdf' });
    expect(detectFormat('letter.DOCX', fx('fabricated-supporting-letter.docx'))).toEqual({ format: 'docx' });
    expect(detectFormat('pic.png', fx('fabricated-image.png'))).toEqual({ format: 'png' });
    expect(detectFormat('pic.jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toEqual({ format: 'jpg' });
    expect(detectFormat('note.txt', Buffer.from('plain words'))).toEqual({ format: 'txt' });
    expect(detectFormat('mail.eml', fx('fabricated-enquiry.eml'))).toEqual({ format: 'eml' });
    expect(detectFormat('old.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toEqual({ format: 'doc' });
  });

  test('refuses a renamed file whose bytes do not match', () => {
    expect(detectFormat('fake.pdf', Buffer.from('MZ\x90\x00 not a pdf')).error).toMatch(/does not match/);
    expect(detectFormat('fake.png', fx('fabricated-intake-form.pdf')).error).toMatch(/does not match/);
    expect(detectFormat('fake.docx', Buffer.from('hello')).error).toMatch(/does not match/);
  });

  test('refuses unsupported types, path tricks and empty files', () => {
    expect(detectFormat('setup.exe', Buffer.from('MZ')).error).toMatch(/not accepted/);
    expect(detectFormat('page.html', Buffer.from('<p>')).error).toMatch(/not accepted/);
    expect(detectFormat('../x.pdf', fx('fabricated-intake-form.pdf')).error).toMatch(/Invalid/);
    expect(detectFormat('', Buffer.from('x')).error).toMatch(/required/);
    expect(detectFormat('x.pdf', Buffer.alloc(0)).error).toMatch(/empty/);
  });

  test('accepted list and preview kinds', () => {
    expect(ACCEPTED_EXTENSIONS).toEqual(expect.arrayContaining(['eml', 'pdf', 'docx', 'png', 'jpg', 'jpeg', 'txt']));
    expect(ACCEPTED_EXTENSIONS).not.toContain('exe');
    expect(previewKindOf('pdf')).toBe('pdf');
    expect(previewKindOf('docx')).toBe('docx');
    expect(previewKindOf('png')).toBe('image');
    expect(previewKindOf('txt')).toBe('text');
    expect(previewKindOf('eml')).toBe('email');
    expect(previewKindOf('xlsx')).toBeNull();
  });

  test('decodeUpload enforces base64 and the 10 MB limit', () => {
    expect(decodeUpload('').error).toMatch(/required/);
    expect(decodeUpload('<html>').error).toMatch(/base64/);
    expect(decodeUpload('A'.repeat(15 * 1024 * 1024))).toMatchObject({ status: 413 });
    expect(decodeUpload(Buffer.from('hi').toString('base64')).bytes.toString()).toBe('hi');
  });

  test('labels are optional, trimmed and screened for therapy terms', () => {
    expect(validateLabel('')).toEqual({ label: null });
    expect(validateLabel(' Referral email ')).toEqual({ label: 'Referral email' });
    expect(validateLabel('speech therapy report').error).toMatch(/therapy/);
  });
});

describe('email import — headers and attachments', () => {
  const fs = require('fs');
  const path = require('path');
  const eml = fs.readFileSync(path.join(__dirname, 'fixtures/waitlist/fabricated-referral-with-attachments.eml'));

  test('reads sender, date and Message-ID only', () => {
    expect(emlHeaders(eml)).toEqual({
      from: { name: 'Sample Referrer', email: 'referrer@example.test' },
      date: '2026-11-10',
      messageId: '<fixture-0002@example.test>',
    });
  });

  test('parseAddress handles bare and named addresses, rejects junk', () => {
    expect(parseAddress('a@b.test')).toEqual({ name: null, email: 'a@b.test' });
    expect(parseAddress('"Name, X" <x@y.test>')).toEqual({ name: 'Name, X', email: 'x@y.test' });
    expect(parseAddress('not an address')).toEqual({ name: null, email: null });
    expect(parseAddress('')).toEqual({ name: null, email: null });
  });

  test('pulls attachments out with their names (RFC 2231 included) and real bytes', () => {
    const parts = extractEmlAttachments(eml);
    const names = parts.map((p) => p.fileName);
    expect(names).toEqual(expect.arrayContaining([
      'fabricated-intake-form.pdf', 'fabricated supporting letter.docx', 'not-allowed.exe',
    ]));
    const pdf = parts.find((p) => p.fileName.endsWith('.pdf'));
    expect(detectFormat(pdf.fileName, pdf.bytes)).toEqual({ format: 'pdf' });
    const docx = parts.find((p) => p.fileName.endsWith('.docx'));
    expect(detectFormat(docx.fileName, docx.bytes)).toEqual({ format: 'docx' });
    const exe = parts.find((p) => p.fileName.endsWith('.exe'));
    expect(detectFormat(exe.fileName, exe.bytes).error).toMatch(/not accepted/);
  });

  test('the body text is not treated as an attachment; single-part mail has none', () => {
    expect(extractEmlAttachments('Subject: x\r\n\r\nhello')).toEqual([]);
    const names = extractEmlAttachments(eml).map((p) => p.fileName);
    expect(names.some((n) => /\.txt$|\.html?$/.test(n))).toBe(false);
  });
});

describe('findActiveContent (baseline refusal, not a scanner)', () => {
  const { findActiveContent } = require('../waitlist-routes');
  const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  test('Office macros in OOXML and in OLE (Word, Excel, inside an Outlook .msg)', () => {
    expect(findActiveContent('docx', Buffer.from('PK\x03\x04 word/vbaProject.bin'))).toMatch(/macros/);
    expect(findActiveContent('xlsx', Buffer.from('PK\x03\x04 xl/vbaProject.bin'))).toMatch(/macros/);
    for (const f of ['doc', 'xls', 'msg']) {
      expect(findActiveContent(f, Buffer.concat([OLE, Buffer.from('_VBA_PROJECT_CUR', 'utf16le')]))).toMatch(/macros/);
      expect(findActiveContent(f, Buffer.concat([OLE, Buffer.from('WordDocument', 'utf16le')]))).toBeNull();
    }
  });
  test('PDF launch actions are refused; ordinary and form PDFs are not', () => {
    expect(findActiveContent('pdf', Buffer.from('%PDF-1.7 << /S /Launch /F (x.exe) >>'))).toMatch(/launch/);
    expect(findActiveContent('pdf', Buffer.from('%PDF-1.7 << /S /JavaScript /JS (AFNumber_Format) >>'))).toBeNull();
    expect(findActiveContent('pdf', Buffer.from('%PDF-1.7 << /Type /Page >>'))).toBeNull();
  });
  test('other formats and empty input pass', () => {
    expect(findActiveContent('png', Buffer.from('vbaProject.bin /Launch'))).toBeNull();
    expect(findActiveContent('pdf', Buffer.alloc(0))).toBeNull();
  });
});

describe('neutralEmailName', () => {
  const { neutralEmailName } = require('../waitlist-routes');
  test('keeps a neutral name; replaces one carrying therapy detail', () => {
    expect(neutralEmailName('enquiry.eml', '2026-11-10')).toBe('enquiry.eml');
    expect(neutralEmailName('OT assessment referral.eml', '2026-11-10')).toBe('Referral email 2026-11-10.eml');
    expect(neutralEmailName('', null)).toBe('Referral email.eml');
  });
});

describe('purgeAfterDays — no default period', () => {
  const { purgeAfterDays } = require('../waitlist-routes');
  afterEach(() => { delete process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS; });
  test.each([[undefined, null], ['', null], ['0', null], ['-5', null], ['abc', null], ['30.5', null], ['3651', null],
    ['1', 1], ['30', 30], [' 365 ', 365], ['3650', 3650]])('%p → %p', (v, want) => {
    if (v === undefined) delete process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS;
    else process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS = v;
    expect(purgeAfterDays()).toBe(want);
  });
});

describe('validateReferenceHeaders — header fields only', () => {
  const { validateReferenceHeaders: v } = require('../waitlist-routes');
  const ok = { headers: { fromName: 'Sample Referrer', fromEmail: 'r@example.test', date: '2026-12-14', messageIdHash: 'a'.repeat(64) } };
  test('accepts the four fields and batch choices', () => {
    expect(v({ ...ok, area: 'Broome', mmmZone: 'MM5' }).h).toEqual({
      from: { name: 'Sample Referrer', email: 'r@example.test' }, date: '2026-12-14', messageId: null, messageIdDigest: 'a'.repeat(64) });
  });
  test.each([['fileData'], ['fileName'], ['subject'], ['body'], ['mode']])('refuses a top-level %s', (k) => {
    expect(v({ ...ok, [k]: 'x' }).error).toMatch(/Only header fields/);
  });
  test.each([['subject'], ['body'], ['to'], ['attachments'], ['messageId']])('refuses headers.%s (incl. a raw Message-ID)', (k) => {
    expect(v({ headers: { ...ok.headers, [k]: 'x' } }).error).toMatch(/Only sender name/);
  });
  test('malformed values become null; wrong types and oversized ids are refused', () => {
    expect(v({ headers: { fromEmail: 'not-an-address', date: '14/12/2026', fromName: '\u0007 ' } }).h)
      .toEqual({ from: { name: null, email: null }, date: null, messageId: null, messageIdDigest: null });
    expect(v({ headers: {} }).h).toEqual({ from: { name: null, email: null }, date: null, messageId: null, messageIdDigest: null });
    expect(v({ headers: { fromName: 5 } }).error).toMatch(/string/);
    for (const bad of ['<m@example.test>', 'z'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
      expect(v({ headers: { messageIdHash: bad } }).error).toMatch(/SHA-256/);
    }
    expect(v({ headers: { messageIdHash: 'A'.repeat(64) } }).h.messageIdDigest).toBe('a'.repeat(64));
    expect(v({}).error).toMatch(/headers/);
    expect(v(null).error).toBeTruthy();
    expect(v([]).error).toBeTruthy();
  });
});

'use strict';

/**
 * WAITLIST smart read — fixed rules that pull WHO out of a referral (client and
 * referrer contact fields), never WHAT. Fabricated names only.
 */

const {
  extractReferral, companyFromDomain, cleanName, cleanPhone, nameFromSubject, signature, attachmentTexts, docxText,
} = require('../waitlist-extract');
const { findRestrictedContent, detectFormat } = require('../waitlist-routes');

const screen = findRestrictedContent;

describe('names', () => {
  test('2–4 capitalised words; titles stripped; trailing detail cut', () => {
    expect(cleanName('Jane Citizen')).toBe('Jane Citizen');
    expect(cleanName('Ms Jane van der Berg')).toBe('Jane van der Berg');
    expect(cleanName('JANE CITIZEN')).toBe('Jane Citizen');
    expect(cleanName('Jane Citizen (DOB 01/02/2010)')).toBe('Jane Citizen');
    expect(cleanName('Jane Citizen  Date of birth: 1/1/10')).toBe('Jane Citizen');
    expect(cleanName("Seán O'Neill-Smith")).toBe("Seán O'Neill-Smith");
  });
  test('refuses single words, stopwords, digits and sentences', () => {
    for (const bad of ['Jane', 'Kind Regards', 'Support Coordinator', 'Jane 2nd', 'the participant has autism', 'a@b.com', '', null]) {
      expect(cleanName(bad)).toBeNull();
    }
  });
});

describe('company from the sender domain', () => {
  test.each([
    ['referrals@brightpath-supports.com.au', 'Brightpath Supports'],
    ['jo@mail.coastal-care.org.au', 'Coastal Care'],
    ['intake@acme.com', 'Acme'],
    ['a.b@health.wa.gov.au', 'WA Health'],
    ['x@ndis-connect.net.au', 'NDIS Connect'],
    ['someone@gmail.com', null],
    ['someone@bigpond.com', null],
    ['not-an-email', null],
  ])('%s → %p', (e, want) => { expect(companyFromDomain(e)).toBe(want); });
});

describe('subject, phone and signature', () => {
  test('subject patterns', () => {
    expect(nameFromSubject('Referral for Jane Citizen')).toBe('Jane Citizen');
    expect(nameFromSubject('RE: FW: New referral - Jane Citizen')).toBe('Jane Citizen');
    expect(nameFromSubject('Jane Citizen - referral')).toBe('Jane Citizen');
    expect(nameFromSubject('Referral')).toBeNull();
    expect(nameFromSubject('Quick question')).toBeNull();
  });
  test('Australian phone numbers', () => {
    expect(cleanPhone('Mobile: 0412 345 678')).toBe('0412 345 678');
    expect(cleanPhone('+61 8 9123 4567')).toBe('+61 8 9123 4567');
    expect(cleanPhone('(08) 9123 4567')).toBe('(08) 9123 4567');
    expect(cleanPhone('1300 123 456')).toBe('1300 123 456');
    expect(cleanPhone('ref 12345')).toBeNull();
  });
  test('signature: name, company, email after the last sign-off; quoted thread ignored', () => {
    const body = 'Hi team,\n\nPlease see attached.\n\nKind regards,\n\nSam Sample\nSupport Coordinator\nBrightpath Supports Pty Ltd\n0412 345 678\nsam@brightpath.example\n\n-----Original Message-----\nFrom: Other Person';
    expect(signature(body)).toEqual({ name: 'Sam Sample', company: 'Brightpath Supports Pty Ltd', email: 'sam@brightpath.example' });
    expect(signature('no sign-off here')).toEqual({});
  });
});

describe('extractReferral', () => {
  test('a referral form attachment wins over the body and subject', () => {
    const r = extractReferral({
      fromName: 'Sam Sample', fromEmail: 'sam@brightpath-supports.com.au', subject: 'Referral for Someone Else',
      body: 'Hi,\nreferral attached.\n\nKind regards\nSam Sample\nBrightpath Supports',
      attachments: [{ text: 'REFERRAL FORM\nParticipant name: Jane Citizen  Date of birth: 01/01/2015\nParticipant phone: 0412 000 111\nParticipant email: jane.parent@example.test\nReferrer name: Sam Sample\nReferring organisation: Brightpath Supports Pty Ltd\nReason for referral: autism assessment' }],
      screen,
    });
    expect(r.client).toEqual({ name: 'Jane Citizen', email: 'jane.parent@example.test', phone: '0412 000 111' });
    expect(r.referrer).toEqual({ name: 'Sam Sample', company: 'Brightpath Supports Pty Ltd', email: 'sam@brightpath-supports.com.au' });
    expect(JSON.stringify(r)).not.toMatch(/autism|assessment|Reason/i);
  });

  test('body labels, then subject, then a phrase', () => {
    expect(extractReferral({ body: 'Client name: Alex Example\nThanks', screen }).client.name).toBe('Alex Example');
    expect(extractReferral({ subject: 'Referral - Alex Example', body: 'see below', screen }).client.name).toBe('Alex Example');
    expect(extractReferral({ body: 'I would like to refer my client, Alex Example, to your service.', screen }).client.name).toBe('Alex Example');
    expect(extractReferral({ body: 'First name: Alex\nSurname: Example', screen }).client.name).toBe('Alex Example');
  });

  test('label on its own line, value on the next (Word/PDF forms)', () => {
    expect(extractReferral({ attachments: [{ text: 'Participant Name\nAlex Example\nDOB\n1/1/2010' }], screen }).client.name).toBe('Alex Example');
  });

  test('referrer from sender; role mailbox → signature email; company from signature or domain', () => {
    const a = extractReferral({ fromName: 'Sam Sample', fromEmail: 'sam@coastal-care.org.au', body: 'hello', screen });
    expect(a.referrer).toEqual({ name: 'Sam Sample', company: 'Coastal Care', email: 'sam@coastal-care.org.au' });
    const b = extractReferral({ fromName: null, fromEmail: 'referrals@coastal-care.org.au',
      body: 'Hi\n\nRegards,\nKim Example\nIntake Officer\nCoastal Care Services\nkim@coastal-care.org.au', screen });
    expect(b.referrer).toEqual({ name: 'Kim Example', company: 'Coastal Care Services', email: 'kim@coastal-care.org.au' });
    const c = extractReferral({ fromName: 'Pat Parent', fromEmail: 'pat@gmail.com', body: 'hi', screen });
    expect(c.referrer).toEqual({ name: 'Pat Parent', company: null, email: 'pat@gmail.com' });
  });

  test('nothing is guessed; therapy content never becomes a value', () => {
    const r = extractReferral({ subject: 'OT assessment needed', body: 'Participant: has autism and anxiety\nClient name: n/a', screen });
    expect(r.client).toEqual({ name: null, email: null, phone: null });
    const t = extractReferral({ fromEmail: 'x@autism-therapy-services.com.au', body: 'Organisation: Autism Therapy Services', screen });
    expect(t.referrer.company).toBeNull(); // screened in both the label and the domain
  });

  test('client email equal to the referrer email is dropped', () => {
    const r = extractReferral({ fromEmail: 'sam@x.example', body: 'Client email: sam@x.example', screen });
    expect(r.client.email).toBeNull();
  });

  test('found lists what was filled', () => {
    expect(extractReferral({ fromName: 'Sam Sample', fromEmail: 'sam@coastal-care.org.au', subject: 'Referral for Alex Example', screen }).found)
      .toEqual(['client name', 'referrer', 'company', 'referrer email']);
  });
});

describe('attachment text', () => {
  test('Word: paragraphs and table cells become lines and gaps', async () => {
    const JSZip = require('jszip');
    const z = new JSZip();
    z.file('word/document.xml', '<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Participant name</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Alex Example</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Referrer &amp; agency</w:t></w:r></w:p></w:body></w:document>');
    const buf = await z.generateAsync({ type: 'nodebuffer' });
    const text = await docxText(buf);
    expect(text).toMatch(/Participant name\s{2,}\n?Alex Example/);
    expect(extractReferral({ attachments: [{ text }], screen }).client.name).toBe('Alex Example');
  });

  test('PDF form: label and value on one line are rebuilt from positions', async () => {
    const { PDFDocument, StandardFonts } = require('pdf-lib');
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595, 842]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText('Participant name:', { x: 50, y: 700, size: 11, font });
    page.drawText('Alex Example', { x: 200, y: 700, size: 11, font });
    page.drawText('Referring organisation:', { x: 50, y: 680, size: 11, font });
    page.drawText('Coastal Care Services', { x: 200, y: 680, size: 11, font });
    const bytes = Buffer.from(await pdf.save());
    const texts = await attachmentTexts([{ fileName: 'form.pdf', bytes }], detectFormat);
    expect(texts).toHaveLength(1);
    const r = extractReferral({ attachments: texts, screen });
    expect(r.client.name).toBe('Alex Example');
    expect(r.referrer.company).toBe('Coastal Care Services');
  }, 30000);

  test('unreadable or unsupported attachments are skipped, never thrown', async () => {
    const texts = await attachmentTexts([{ fileName: 'x.pdf', bytes: Buffer.from('%PDF-1.4 broken') }, { fileName: 'y.png', bytes: Buffer.from('x') }], detectFormat);
    expect(texts).toEqual([]);
  });
});

describe('Opal Excel export', () => {
  const { buildWaitlistXlsx, sheetXml, xmlText } = require('../waitlist-xlsx');
  const { EXPORT_COLUMNS } = require('../waitlist-routes');
  const row = (o) => ({ ref_number: 1, contact_name: 'Alex Example', contact_phone: null, contact_email: 'a@example.test',
    referrer_name: 'Sam Sample', referrer_company: 'Coastal Care', referrer_email: 'sam@x.example', area: 'Perth',
    mmm_zone: 3, status: 'waiting', date_added: '2026-12-01', next_follow_up: null, admin_note: '', evidence_count: 2, ...o });

  test('referrer columns are in every export', () => {
    expect(EXPORT_COLUMNS.map(([h]) => h)).toEqual(expect.arrayContaining(['Referrer', 'Referrer company', 'Referrer email']));
  });
  test('styled: teal header, zone and status colours, frozen header, filter; never a formula', () => {
    const x = sheetXml([row({ admin_note: '=HYPERLINK("http://x")' }), row({ mmm_zone: null, status: 'closed' })], EXPORT_COLUMNS);
    expect(x).toMatch(/<pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"\/>/);
    expect(x).toMatch(/<autoFilter ref="A4:N6"\/>/);
    expect(x).toContain('Opal Therapy — Waitlist');
    expect(x).not.toMatch(/<f>/);
    expect(x).toContain('=HYPERLINK(&quot;http://x&quot;)</t>');
    expect(x).toMatch(/<c r="I5" s="8" t="inlineStr"><is><t xml:space="preserve">MM3<\/t>/); // MM3 fill
    expect(x).toMatch(/<c r="J5" s="13" t="inlineStr"><is><t xml:space="preserve">Waiting/);
    expect(x).toMatch(/<c r="J6" s="17"/);
    expect(xmlText('a\u0001<b>&')).toBe('a&lt;b&gt;&amp;');
  });
  test('valid zip workbook with styles', async () => {
    const JSZip = require('jszip');
    const z = await JSZip.loadAsync(await buildWaitlistXlsx([row()], EXPORT_COLUMNS, { zone: 3, area: 'Perth' }));
    expect(Object.keys(z.files)).toEqual(expect.arrayContaining(['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']));
    expect(await z.file('xl/styles.xml').async('string')).toContain('FF0F7C6C');
    expect(await z.file('xl/worksheets/sheet1.xml').async('string')).toContain('MM3  ·  Area: Perth');
  });
});

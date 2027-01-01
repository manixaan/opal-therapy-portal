'use strict';

/**
 * Every returned document is read, whatever shape it comes back in: a
 * registry certificate with a text layer, the Word copy of a pack form, the
 * prose contract, and — through local OCR — a scan. Same value rules as the
 * fillable PDFs, and no model anywhere.
 */

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { PDFDocument, StandardFonts } = require('pdf-lib');

jest.mock('../onboarding-ocr', () => ({ ocrDocument: jest.fn() }));
const ocr = require('../onboarding-ocr');
const reader = require('../onboarding-document-reader');

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const cand = (r, key) => (r.reading.candidates.find((c) => c.key === key) || {}).value;
const messages = (r) => r.reading.check.issues.map((i) => i.message);

/** A one-page PDF with a real text layer: label at the left, value beside it. */
async function certificatePdf(title, rows) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText(title, { x: 50, y: 760, size: 18, font });
  rows.forEach(([label, value], i) => { page.drawText(`${label}:`, { x: 50, y: 700 - i * 26, size: 11, font }); page.drawText(value, { x: 260, y: 700 - i * 26, size: 11, font }); });
  return Buffer.from(await doc.save());
}

/** A PDF with a page and nothing legible on it — what a scan looks like to a text reader. */
async function scanPdf() { const doc = await PDFDocument.create(); doc.addPage([595, 842]); return Buffer.from(await doc.save()); }

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const p = (t) => `<w:p><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
const tbl = (rows) => `<w:tbl>${rows.map((cells) => `<w:tr>${cells.map((c) => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
async function docx(parts) {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${parts.join('')}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

const NED_PARTS = ({ citizen = '☒ Yes☐ No', visa = '' } = {}) => [
  p('OPAL THERAPY'), p('New Employee Details'),
  p('Employee Details'),
  tbl([['First Name:', 'Harper'], ['Middle Name:', 'Quinn'], ['Last Name:', 'Testwell'], ['Date of Birth:', '14/03/1997'], ['Employment Start Date:', '28/09/2026'], ['Role/Position Title:', 'Occupational Therapist'], ['Australian Citizen?', citizen]]),
  p('Emergency Contact Details'),
  tbl([['Name:', 'Jordan Testwell'], ['Relationship to Employee:', 'Sibling'], ['Mobile:', '0491 570 157']]),
  p('Bank Details'),
  tbl([['Account Name:', 'Harper Q Testwell'], ['BSB:', '066-000'], ['Account Number:', '12345678'], ['Superannuation Fund Name:', 'AustralianSuper'], ['Super Member Number / USI:', 'TEST0004567 / USI STA0100AU']]),
  p("Driver's Licence Details"),
  tbl([['Licence Number:', '7654321'], ['State / Territory of Issue:', 'WA'], ['Licence Class:', 'C'], ['Expiry Date:', '14/03/2031'], ["Copy of Driver's Licence (front and back) Attached:", '☐ Attached☐ To follow']]),
  p('Working Rights and Identity Verification'),
  tbl([['Passport Number:', ''], ['Visa Grant Number / VEVO Check (if applicable):', visa]]),
  p('Working With Children Check (WWCC)'),
  tbl([['WWCC Number:', 'WWC0004567'], ['State / Territory of Issue:', 'WA'], ['Expiry Date:', '01/07/2029']]),
  p('Employee Declaration'), p('I, Harper Quinn Testwell consent to this information being collected, held and used for employment and emergency use only.'),
  tbl([['Signature:', 'Harper Quinn Testwell'], ['Date:', '21/09/2026']]),
];

beforeEach(() => { ocr.ocrDocument.mockReset(); });

describe('a certificate with a text layer', () => {
  test('its number and expiry are read from the labels printed on it, with the name and date of birth', async () => {
    const r = await reader.readDocument({ buffer: await certificatePdf("Driver's Licence", [['Full name', 'Harper Quinn Testwell'], ['Date of birth', '14/03/1997'], ['Licence number', '7654321'], ['State of issue', 'WA'], ['Expiry date', '14/03/2031']]), mime: PDF, kindHint: 'drivers_licence' });
    expect(r.text.source).toBe('text_layer');
    expect(r.reading.kind).toBe('drivers_licence');
    expect(cand(r, 'drivers_licence_number')).toBe('7654321');
    expect(cand(r, 'drivers_licence_expiry')).toBe('2031-03-14');
    expect(cand(r, 'surname')).toBe('Testwell');
    expect(cand(r, 'date_of_birth')).toBe('1997-03-14');
    expect(r.reading.check.status).toBe('ok');
    expect(r.reading.candidates.every((c) => c.confidence === 'high')).toBe(true);
    expect(ocr.ocrDocument).not.toHaveBeenCalled();
  });

  test('what is expected and cannot be found is named, never guessed', async () => {
    const r = await reader.readDocument({ buffer: await certificatePdf('Working With Children Check', [['Full name', 'Harper Quinn Testwell'], ['WWCC number', 'WWC0004567']]), mime: PDF, kindHint: 'wwcc' });
    expect(cand(r, 'wwcc_number')).toBe('WWC0004567');
    expect(cand(r, 'wwcc_expiry')).toBeUndefined();
    expect(r.reading.check.status).toBe('attention');
    expect(messages(r).join(' ')).toMatch(/expiry could not be read/i);
  });

  test('the text names the document when the file name does not', async () => {
    const r = await reader.readDocument({ buffer: await certificatePdf('National Police Check Certificate', [['Certificate reference number', 'NPC-TEST-004567'], ['Date of issue', '15/08/2026']]), mime: PDF, kindHint: null });
    expect(r.reading.kind).toBe('police_check');
    expect(cand(r, 'police_check_date')).toBe('2026-08-15');
  });
});

describe('a police certificate in the words its issuers use', () => {
  const read = async (rows) => reader.readDocument({ buffer: await certificatePdf('National Police Check Certificate', rows), mime: PDF, kindHint: 'police_check' });
  test('"Name/s  Primary:" is a label, not part of the name', async () => {
    for (const rows of [[['Name/s', 'Primary HARPER QUINN TESTWELL']], [['Name(s)', 'Primary: HARPER QUINN TESTWELL']], [['Name/s Primary', 'HARPER QUINN TESTWELL']]]) {
      const r = await read([...rows, ['Certificate number', '1234567-7654321']]);
      expect([cand(r, 'legal_first_name'), cand(r, 'middle_name'), cand(r, 'surname')]).toEqual(['HARPER', 'QUINN', 'TESTWELL']);
    }
  });
  test.each(['Date issued', 'Results issued on', 'Certificate date', 'Date of check', 'Date completed'])('its date beside "%s"', async (label) => {
    expect(cand(await read([['Certificate number', '1234567-7654321'], [label, '15 August 2026']]), 'police_check_date')).toBe('2026-08-15');
  });
  test('a date of birth is never taken for it', async () => {
    const r = await read([['Certificate number', '1234567-7654321'], ['Date of birth', '14/03/1997']]);
    expect(cand(r, 'police_check_date')).toBeUndefined();
    expect(messages(r).join(' ')).toMatch(/Police check date could not be read/);
  });
});

describe('a scan or a photograph', () => {
  test('a page with no text layer goes to local OCR; what comes back is proposed for checking, never as certain', async () => {
    ocr.ocrDocument.mockResolvedValue({ status: 'ocr', pages: ['Certificate of Registration\nFull name: Harper Quinn Testwell\nAHPRA registration number: OCC0001234567\nRegistration expiry date: 30/11/2026'], chars: 120, confidence: 88, pageCount: 1, truncated: false });
    const r = await reader.readDocument({ buffer: await scanPdf(), mime: PDF, kindHint: 'ahpra' });
    expect(ocr.ocrDocument).toHaveBeenCalledTimes(1);
    expect(r.text).toMatchObject({ source: 'ocr', confidence: 88 });
    expect(cand(r, 'ahpra_registration_number')).toBe('OCC0001234567');
    expect(cand(r, 'ahpra_expiry')).toBe('2026-11-30');
    expect(r.reading.candidates.every((c) => c.confidence === 'medium')).toBe(true);
    expect(r.reading.check).toMatchObject({ method: 'ocr', textSource: 'ocr', ocrConfidence: 88 });
  });

  test('an image is read the same way', async () => {
    ocr.ocrDocument.mockResolvedValue({ status: 'ocr', pages: ['Working With Children Check\nWWCC number: WWC0004567\nExpiry date: 01/07/2029'], chars: 60, confidence: 91, pageCount: 1, truncated: false });
    const r = await reader.readDocument({ buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]), mime: 'image/png', kindHint: 'wwcc' });
    expect(cand(r, 'wwcc_expiry')).toBe('2029-07-01');
  });

  test('nothing legible is reported as nothing read', async () => {
    ocr.ocrDocument.mockResolvedValue({ status: 'no_text', pages: [''], chars: 0, confidence: null, pageCount: 1, truncated: false });
    const r = await reader.readDocument({ buffer: await scanPdf(), mime: PDF, kindHint: 'ahpra' });
    expect(r).toEqual({ text: expect.objectContaining({ source: 'none' }), reading: null });
  });
});

describe('the Word copy of the New Employee Details', () => {
  test('is read against the same spec as the fillable PDF — sections keep "Name", "Expiry Date" and "State" apart', async () => {
    const r = await reader.readDocument({ buffer: await docx(NED_PARTS()), mime: DOCX, kindHint: null });
    expect(r.text.source).toBe('word');
    expect(r.reading.kind).toBe('new_employee_details');
    expect(cand(r, 'legal_first_name')).toBe('Harper');
    expect(cand(r, 'date_of_birth')).toBe('1997-03-14');
    expect(cand(r, 'emergency_name')).toBe('Jordan Testwell');
    expect(cand(r, 'bsb')).toBe('066-000');
    expect(cand(r, 'super_usi')).toBe('STA0100AU');
    expect(cand(r, 'super_member_number')).toBe('TEST0004567');
    expect(cand(r, 'drivers_licence_expiry')).toBe('2031-03-14');
    expect(cand(r, 'wwcc_expiry')).toBe('2029-07-01');
    expect(r.reading.signed).toBe('present');
  });

  test('a completed section implies its unticked box — a licence number means the licence section applies', async () => {
    const r = await reader.readDocument({ buffer: await docx(NED_PARTS()), mime: DOCX });
    expect(cand(r, 'drivers_licence_number')).toBe('7654321');
  });

  test('but a box the employee ticked is never overruled by what they typed elsewhere', async () => {
    const r = await reader.readDocument({ buffer: await docx(NED_PARTS({ citizen: '☒ Yes☐ No', visa: 'Not applicable - Australian citizen' })), mime: DOCX });
    expect(messages(r).join(' ')).not.toMatch(/more than one box is ticked/);
    expect(messages(r).join(' ')).not.toMatch(/Permanent resident/);
  });
});

describe('the prose contract', () => {
  const CONTRACT = [
    p('This Employment Contract is made on this 21 September 2026 by and between: Opal Therapy, and'),
    p('Harper Quinn Testwell, residing at 27 Sample Street, Victoria Park WA 6100.'),
    p('This agreement will commence on the date on which a signed copy of this agreement is returned by the Employee to the Company.'),
    p('Commencement Date: The Employee’s employment will commence on 28 September 2026.'),
    p("Fixed-term/Indefinite: The Employee's employment is indefinite. The role is full-time."),
    p('The Employee will be based at 11 Rostrata Av, Willetton WA 6155 or any other location as directed by the Employer.'),
    p('The Employee will receive a gross annual salary of AUD 92,000.00.'), p('The salary includes compensation for standard working hours of 38 hours per week'),
    p('Harper Quinn Testwell  (signed electronically)'), p('Signature of Employee'), p('Harper Quinn Testwell'), p('Full name of signatory'), p('Date: 21/09/2026'),
  ];
  test('its terms are read from its sentences; the agreement\'s own "will commence on the date…" clause is not a start date', async () => {
    const r = await reader.readDocument({ buffer: await docx(CONTRACT), mime: DOCX });
    expect(r.reading.kind).toBe('contract');
    expect(cand(r, 'start_date')).toBe('2026-09-28');
    expect(cand(r, 'salary_annual')).toBe('92000');
    expect(cand(r, 'hours_per_week')).toBe('38');
    expect(cand(r, 'employment_type')).toBe('full_time');
    expect(cand(r, 'postcode')).toBe('6100');
    expect(r.reading.signed).toBe('present');
    expect(r.reading.check.status).toBe('ok');
  });

  test('an unsigned contract, or one still carrying its placeholders, is not read as complete', async () => {
    const blank = CONTRACT.slice(0, 8).map((x) => x.replace('AUD 92,000.00', 'AUD--------------')).concat([p('__________________________________'), p('Signature of Employee'), p('__________________________________'), p('Full name of signatory'), p('Date')]);
    const r = await reader.readDocument({ buffer: await docx(blank), mime: DOCX });
    expect(r.reading.signed).toBe('missing');
    expect(cand(r, 'salary_annual')).toBeUndefined();
    expect(messages(r).join(' ')).toMatch(/Annual salary is blank/);
  });
});

describe('the contract the portal composes from the offer', () => {
  const contractDocx = require('../onboarding-contract-docx');
  const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
  const TERMS = { positionTitle: 'Occupational Therapist', employmentType: 'full_time', startDate: '2026-10-19', payBasis: 'annual', payRate: 88000, hoursPerWeek: 38, probationMonths: 6 };
  async function composed(accept) {
    const bytes = await contractDocx.buildContractDocx({ templateBuffer: fs.readFileSync(path.join(__dirname, '..', 'onboarding-templates', 'stage2', 'contract-of-employment.docx')), terms: TERMS, applicant: { name: 'Rowan Mockford', email: 'rowan.mockford@example.com' }, signatory: { name: 'Ann Owner', title: 'Director' }, issuedAt: new Date('2026-09-21T02:00:00Z'), isTreatingTherapist: true });
    if (!accept) return bytes;
    const zip = await JSZip.loadAsync(bytes);
    const xml = new DOMParser().parseFromString((await zip.file('word/document.xml').async('string')).replace(/^\uFEFF/, ''), 'text/xml');
    const text = (n) => Array.from(n.getElementsByTagName('w:t')).map((t) => t.textContent).join('').trim();
    for (const tr of Array.from(xml.getElementsByTagName('w:tr'))) {
      const cells = Array.from(tr.getElementsByTagName('w:tc')); if (cells.length !== 2 || !(text(cells[0]) in accept)) continue;
      const para = cells[1].getElementsByTagName('w:p')[0]; const r = xml.createElement('w:r'); const t = xml.createElement('w:t');
      Array.from(para.getElementsByTagName('w:t')).forEach((old) => { old.textContent = ''; });
      t.appendChild(xml.createTextNode(accept[text(cells[0])])); r.appendChild(t); para.appendChild(r);
    }
    zip.file('word/document.xml', new XMLSerializer().serializeToString(xml));
    return zip.generateAsync({ type: 'nodebuffer' });
  }

  test('its particulars table and the completed acceptance table are read', async () => {
    const r = await reader.readDocument({ buffer: await composed({ 'Full Name': 'Rowan Blake Mockford', Signature: 'Rowan Blake Mockford', Date: '21/09/2026' }), mime: DOCX });
    expect(r.reading.kind).toBe('contract');
    expect(cand(r, 'start_date')).toBe('2026-10-19');
    expect(cand(r, 'salary_annual')).toBe('88000');
    expect(cand(r, 'hours_per_week')).toBe('38');
    expect(cand(r, 'employment_type')).toBe('full_time');
    expect(cand(r, 'surname')).toBe('Mockford');
    expect(r.reading.signed).toBe('present');
    expect(r.reading.check.status).toBe('ok');
  });

  test('sent back without a signature, it says so', async () => {
    const r = await reader.readDocument({ buffer: await composed(null), mime: DOCX });
    expect(r.reading.signed).toBe('missing');
    expect(messages(r).join(' ')).toMatch(/Employee signature is empty/);
    expect(messages(r).join(' ')).toMatch(/Date signed is blank/);
    expect(messages(r).join(' ')).not.toMatch(/Employee address/);
  });
});

describe('the practice\'s own employment contract, signed on the page', () => {
  const PEN = 'M 0 20 C 20 -10 40 40 60 5 C 75 -5 90 30 120 10';
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  /** Label column at the left, value beside it, ruled like the real one; signatures drawn and dates typed on last, a little off the line. */
  async function contract({ employer = true, employee = 'pen', date = '29/10/2026', starts = 'the later of (i) the grant of the visa and (ii) registration taking effect. The Company will confirm it.', heading = 'Signed by the Employee', labels = true } = {}) {
    const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
    const put = (pg, t, x, y, size = 10) => pg.drawText(t, { x, y, size, font });
    const a = doc.addPage([612, 792]);
    [['Employment Contract', 200, 700], ['Employee', 70, 640], ['Harper Quinn Testwell (the Employee)', 215, 640],
      ['(a)', 86, 560], [`Commencement Date: ${starts}`, 115, 560], ['(b)', 86, 540], ['Employment type: full - time and ongoing.', 115, 540],
      ['(c)', 86, 520], ['Location of work: hybrid, across Perth', 115, 520], ['and regional areas (see clause 10).', 115, 507],
      ['(a)', 86, 480], ['Ordinary hours: 38 hours per week, Monday to Friday.', 115, 480],
      ['Annual Salary', 70, 440], ['$82,000 gross per annum, for 38 ordinary hours per week', 215, 440]].forEach(([t, x, y]) => put(a, t, x, y));
    const b = doc.addPage([612, 792]);
    const rows = [['Signed for Opal Therapy Pty Ltd', 58, 662], ['Name', 70, 637], ['Ann Owner', 215, 637], ['Position', 70, 605], ['Director', 215, 605], ['Signature', 70, 567], ['Date', 70, 529],
      [heading, 58, 466], ['Full Name', 70, 441], ['Harper Quinn Testwell', 215, 441], ['Signature', 70, 402], ['Date', 70, 365]];
    if (labels) rows.forEach(([t, x, y]) => put(b, t, x, y));
    for (const y of [650, 620, 590, 545, 515, 455, 422, 384, 352]) b.drawLine({ start: { x: 64, y }, end: { x: 560, y }, thickness: 0.5 });
    if (employer) { b.drawImage(await doc.embedPng(PNG), { x: 215, y: 545, width: 57, height: 42 }); put(b, '26/10/2026', 217, 531); }
    if (employee === 'pen') b.drawSvgPath(PEN, { x: 215, y: 418, borderWidth: 1 });
    if (employee === 'picture') b.drawImage(await doc.embedPng(PNG), { x: 215, y: 385, width: 90, height: 34 });
    if (employee === 'typed') put(b, 'Harper Testwell', 217, 401);
    if (date) put(b, date, 217, 362);
    return Buffer.from(await doc.save());
  }
  const read = async (o) => reader.readDocument({ buffer: await contract(o), mime: PDF });

  test.each(['pen', 'picture', 'typed'])('its terms are read and a signature by %s is seen', async (employee) => {
    const r = await read({ employee });
    expect(r.reading.kind).toBe('contract');
    expect(messages(r)).toEqual([]);
    expect(r.reading.signed).toBe('present');
    expect(r.reading.check.status).toBe('ok');
    expect([cand(r, 'legal_first_name'), cand(r, 'surname'), cand(r, 'employment_type'), cand(r, 'salary_annual'), cand(r, 'hours_per_week')]).toEqual(['Harper', 'Testwell', 'full_time', '82000', '38']);
    expect(cand(r, 'work_location')).toBe('hybrid, across Perth and regional areas');
    // Conditions, not a date: said as it is, never called blank and never guessed.
    expect(cand(r, 'start_date')).toBeUndefined();
    expect(r.reading.check.notes.join(' ')).toMatch(/depends on conditions/);
  });

  test('the employer\'s signature and date are never taken for the employee\'s', async () => {
    const r = await read({ employer: true, employee: null, date: null });
    expect(r.reading.signed).toBe('missing');
    expect(messages(r)).toEqual(expect.arrayContaining(['Employee signature is empty', 'Date signed is blank']));
  });

  test('a start date that is a date is read; the ruled lines of the table are not a signature', async () => {
    const r = await read({ starts: '1 February 2027.', employee: null });
    expect(cand(r, 'start_date')).toBe('2027-02-01');
    expect(r.reading.signed).toBe('missing');
  });

  test('a contract the portal does not know is said to be unknown, not blank', async () => {
    const r = await read({ labels: false });
    expect(r.reading.signed).toBe('unknown');
    expect(r.reading.check.status).toBe('attention');
    expect(messages(r)).toHaveLength(1);
    expect(messages(r)[0]).toMatch(/does not know this contract's layout/);
  });

  test('a scan of it never claims the signature is missing', async () => {
    ocr.ocrDocument.mockResolvedValue({ status: 'ocr', pages: ['Employment Contract\nEmployee Harper Quinn Testwell (the Employee)\nAnnual Salary $82,000 gross per annum, for 38 ordinary hours per week\n(b) Employment type: full-time and ongoing.\nSigned by the Employee\nFull Name Harper Quinn Testwell\nSignature\nDate 29/10/2026'], chars: 300, confidence: 88, pageCount: 1, truncated: false });
    const r = await reader.readDocument({ buffer: await scanPdf(), mime: PDF });
    expect(r.reading.signed).toBe('unknown');
    expect(messages(r).join(' ')).toMatch(/look for the signature yourself/);
    expect(messages(r).join(' ')).not.toMatch(/signature is empty/);
    expect(cand(r, 'salary_annual')).toBe('82000');
  });
});

describe('a value is only taken when it looks like one', () => {
  const read = (kind, text) => reader._internals.readCertificate(kind, text, 'ocr');
  const got = (r, key) => ((r && r.candidates.find((c) => c.key === key)) || {}).value;

  test('labels side by side with their values beneath are not read as each other', () => {
    expect(read('wwcc', 'Card number\nExpiry date\nsomething')).toBeNull();
    const r = read('wwcc', 'Card number: 1234567\nExpiry date\n01/07/2029');
    expect([got(r, 'wwcc_number'), got(r, 'wwcc_expiry')]).toEqual(['1234567', '2029-07-01']);
  });
  test('an AHPRA number is three letters then digits, whatever the scan made of its O and 0', () => {
    expect(got(read('ahpra', 'Registration number 0CC0OO1234567'), 'ahpra_registration_number')).toBe('OCC0001234567');
  });
  test('a passport code whose check digits do not add up is not used', () => {
    const line = (n) => `P<AUSTESTWELL<<HARPER<QUINN<<<<<<<<<\nPA1234567${n}AUS9703142X3105205<<<<<<`;
    const taken = [...'0123456789'].filter((n) => read('passport', line(n)));
    expect(taken.length).toBeLessThanOrEqual(1);
  });
  test('an expiry given in a sentence is read; an issue date is never offered as one', () => {
    expect(got(read('ndis_screening', 'Clearance ID: 87654321\nYour clearance will expire on 15 August 2031.'), 'ndis_screening_expiry')).toBe('2031-08-15');
    const r = read('first_aid', 'Statement of Attainment\nDate issued 18/06/2026');
    expect(got(r, 'first_aid_issue_date')).toBe('2026-06-18');
    expect(got(r, 'first_aid_expiry')).toBeUndefined();
  });
});

describe('no model reads a returned document', () => {
  test('neither the reader nor the OCR module reaches the AI gateway, a vendor SDK or the network', () => {
    for (const file of ['onboarding-document-reader.js', 'onboarding-ocr.js', 'onboarding-ocr-worker.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
      expect(src).not.toMatch(/require\(['"]\.\/ai\/|@anthropic-ai|bedrock|axios|https?:\/\//i);
    }
  });
  test('the OCR language data is shipped with the portal, not fetched when a document arrives', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'onboarding-ocr.js'), 'utf8');
    expect(src).toContain("@tesseract.js-data/eng");
    expect(src).toContain('langPath');
    expect(fs.existsSync(path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int', 'eng.traineddata.gz'))).toBe(true);
  });
});

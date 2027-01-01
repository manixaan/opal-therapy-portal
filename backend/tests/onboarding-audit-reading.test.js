'use strict';

/** The reading faults found in the 1 January 2027 audit, each with made-up documents. */
const forms = require('./fixtures/onboarding-forms');
const { readDocument, _internals: { readCertificate, kindOf } } = require('../onboarding-document-reader');

jest.setTimeout(30000);
const pdf = (buffer, kindHint = null) => readDocument({ buffer, mime: 'application/pdf', kindHint });
const cand = (r, key) => (r.candidates.find((c) => c.key === key) || {}).value;
const ANSWERS = { 'Full name': 'Alex Sample', 'Super fund name': 'Sample Super', ABN: '65714394898', USI: 'STA0100AU', Member: 'TEST0000001', 'Name on account': 'Alex Sample', 'Date signed': '28/09/2026' };
const messages = (r) => r.check.issues.map((i) => i.message).join(' | ');

describe('the super form, filled in on top of the page', () => {
  test.each(['notes', 'fields'])('words added as %s are read, and a drawn signature counts', async (as) => {
    const { reading } = await pdf(await forms.buildFilledOnTopSuperPdf(ANSWERS, { as }));
    expect(messages(reading)).toBe('');
    expect(reading.signed).toBe('present');
    expect(cand(reading, 'super_fund_name')).toBe('Sample Super');
    expect(cand(reading, 'super_fund_abn')).toBe('65714394898');
    expect(cand(reading, 'super_usi')).toBe('STA0100AU');
    expect(cand(reading, 'super_member_number')).toBe('TEST0000001');
  });
  test('without a mark in the signature space it is still unsigned', async () => {
    const { reading } = await pdf(await forms.buildFilledOnTopSuperPdf(ANSWERS, { ink: false }));
    expect(reading.signed).toBe('missing');
  });
  test('the blank form reads as blank, not signed', async () => {
    const { reading } = await pdf(await forms.buildFilledOnTopSuperPdf({}, { ink: false }));
    expect(reading.signed).toBe('missing');
    expect(reading.candidates).toEqual([]);
  });
  test('the form\'s own print is never taken as the fund\'s name', async () => {
    const { PDFDocument, StandardFonts } = require('pdf-lib');
    const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([595, 842]); p1.drawText('Superannuation standard choice form', { x: 40, y: 800, size: 14, font });
    p1.drawText('Full name', { x: 40, y: 700, size: 8, font }); p1.drawText('Alex Sample', { x: 40, y: 684, size: 10, font });
    const p2 = doc.addPage([595, 842]);
    p2.drawText('Super fund name', { x: 40, y: 700, size: 8, font });
    p2.drawText('Super fund Australian business number (ABN) 65 714 394 898', { x: 40, y: 670, size: 8, font });
    const { reading } = await pdf(Buffer.from(await doc.save()));
    expect(cand(reading, 'super_fund_name')).toBeUndefined();
  });
});

describe('the super form as a scan', () => {
  test('words placed in a picture\'s pixels are read as if they were on the page', async () => {
    const reader = require('../onboarding-form-reader'); const { inPoints } = require('../onboarding-document-reader')._internals;
    const pages = await require('../resource-file-quality').pdfPageItems(await forms.buildSuperChoicePdf({ 'Full name': 'Alex Sample', 'Super fund name': 'Sample Super', USI: 'STA0100AU', Member: 'TEST0000001' }));
    const pixels = pages.map((p) => p.filter((w) => String(w.str).trim()).map((w) => ({ ...w, x: w.x * 4.17, y: w.y * 4.17, w: w.w * 4.17, h: w.h * 4.17 })));
    const r = reader.readPositioned(reader.SPECS.SUPER_CHOICE, inPoints(pixels), { scan: true });
    expect(cand(r, 'super_fund_name')).toBe('Sample Super');
    expect(cand(r, 'super_member_number')).toBe('TEST0000001');
  });
  test('its details are suggestions to confirm, its gaps are "not read", and a person looks for the signature', async () => {
    const reader = require('../onboarding-form-reader');
    const pages = await require('../resource-file-quality').pdfPageItems(await forms.buildSuperChoicePdf({ 'Full name': 'Alex Sample', 'Super fund name': 'Sample Super', USI: 'STA0100AU' }));
    const r = reader.readPositioned(reader.SPECS.SUPER_CHOICE, pages, { scan: true });
    expect(r.signed).toBe('unknown');
    expect(r.candidates.every((c) => c.confidence === 'medium')).toBe(true);
    expect(cand(r, 'super_fund_name')).toBe('Sample Super');
    expect(messages(r)).toMatch(/Member account number \(Section B\) was not read from the scan/);
    expect(messages(r)).toMatch(/look for the signature yourself/);
    expect(messages(r)).not.toMatch(/blank/);
    expect(kindOf('Superannuation\nstandard choice form', 'first_aid')).toBe('super_choice');
  });
});

describe('first aid and CPR are two certificates', () => {
  const CPR = 'STATEMENT OF ATTAINMENT\nHLTAID009 Provide cardiopulmonary resuscitation\nName: Alex Sample\nDate of issue: 14/08/2026\nIt is recommended that CPR is renewed every 12 months';
  const FA = 'STATEMENT OF ATTAINMENT\nHLTAID011 Provide First Aid\nName: Alex Sample\nDate of issue: 02/03/2025\nValid for 3 years';
  test('each is known for what it is, and its date goes to its own detail', () => {
    expect(kindOf(CPR, 'first_aid')).toBe('cpr');
    expect(kindOf(FA, 'cpr')).toBe('first_aid');
    expect(cand(readCertificate('cpr', CPR, 'text_layer'), 'cpr_issue_date')).toBe('2026-08-14');
    expect(cand(readCertificate('first_aid', FA, 'text_layer'), 'first_aid_issue_date')).toBe('2025-03-02');
  });
  test('one certificate for both stays first aid', () => {
    expect(kindOf('HLTAID011 Provide First Aid\nHLTAID009 Provide cardiopulmonary resuscitation', null)).toBe('first_aid');
  });
  test('a renewal period is reported as one, never as an expiry date that could not be read', () => {
    const r = readCertificate('cpr', CPR, 'text_layer');
    expect(cand(r, 'cpr_expiry')).toBeUndefined();
    expect(messages(r)).not.toMatch(/could not be read|blank/);
    expect(r.check.issues[0]).toMatchObject({ key: 'cpr_expiry', code: 'not_printed', suggested: '2027-08-14' });
    expect(r.check.issues[0].message).toMatch(/12 months/);
    expect(readCertificate('first_aid', FA, 'text_layer').check.issues.map((i) => i.key)).toEqual(['first_aid_expiry']);
  });
});

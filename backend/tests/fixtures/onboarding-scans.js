'use strict';

/**
 * Made-up returned documents as people send them: a clean scan, a crooked
 * noisy one, a phone photo on a desk, and the same photo sideways. Everyone on
 * them is invented. Used to measure and to protect how well they are read.
 */

const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

// The same letters on every machine: a build server may have no fonts of its own.
const FONTS = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts');
GlobalFonts.registerFromPath(path.join(FONTS, 'LiberationSans-Regular.ttf'), 'Scan');
GlobalFonts.registerFromPath(path.join(FONTS, 'LiberationSans-Bold.ttf'), 'ScanBold');

/** Each: kind, page size, what is printed ([text, x, y, size, weight]), and what a reader should find. */
const DOCS = {
  wwcc: { w: 1000, h: 630, bg: '#e8f1f7', want: { wwcc_number: '1234567', wwcc_expiry: '2029-07-01' }, print: [
    ['GOVERNMENT OF WESTERN AUSTRALIA', 50, 70, 24], ['Working with Children Check', 50, 140, 46, 'bold'], ['Harper Quinn TESTWELL', 50, 260, 38, 'bold'],
    ['Card number', 50, 360, 24], ['Expiry date', 520, 360, 24], ['1234567', 50, 405, 36, 'bold'], ['01/07/2029', 520, 405, 36, 'bold'], ['Employee', 50, 500, 28]] },
  drivers_licence: { w: 1000, h: 630, bg: '#f3efe2', want: { drivers_licence_number: '7654321', drivers_licence_expiry: '2030-04-03' }, print: [
    ["DRIVER'S LICENCE", 50, 80, 44, 'bold'], ['Western Australia', 620, 80, 32], ['TESTWELL', 380, 170, 34, 'bold'], ['HARPER QUINN', 380, 215, 32], ['27 SAMPLE STREET', 380, 270, 26], ['VICTORIA PARK WA 6100', 380, 305, 26],
    ['LICENCE No. 7654321', 380, 380, 30, 'bold'], ['DATE OF BIRTH', 380, 440, 20], ['EXPIRY DATE', 700, 440, 20], ['14 MAR 1997', 380, 475, 28], ['03 APR 2030', 700, 475, 28], ['CLASS C', 380, 540, 26]] },
  passport: { w: 1250, h: 880, bg: '#f4f2ee', want: { passport_number: 'PA1234567', passport_expiry: '2031-05-20' }, print: [
    ['PASSPORT', 60, 70, 34, 'bold'], ['AUSTRALIA', 480, 70, 34, 'bold'], ['Type', 480, 120, 18], ['Code of issuing State', 620, 120, 18], ['Document No.', 930, 120, 18], ['P', 480, 155, 28], ['AUS', 620, 155, 28], ['PA1234567', 930, 155, 28],
    ['Name', 480, 210, 18], ['TESTWELL', 480, 245, 28], ['HARPER QUINN', 480, 282, 28], ['Nationality', 480, 335, 18], ['AUSTRALIAN', 480, 370, 28], ['Date of birth', 480, 420, 18], ['14 MAR 1997', 480, 455, 28],
    ['Date of issue', 480, 505, 18], ['20 MAY 2021', 480, 540, 28], ['Date of expiry', 480, 590, 18], ['20 MAY 2031', 480, 625, 28],
    ['P<AUSTESTWELL<<HARPER<QUINN<<<<<<<<<<<<<<<<<', 60, 760, 40, 'mono'], ['PA12345673AUS9703142X3105205<<<<<<<<<<<<<<02', 60, 825, 40, 'mono']] },
  ahpra: { w: 1240, h: 1754, bg: '#ffffff', want: { ahpra_registration_number: 'OCC0001234567', ahpra_expiry: '2027-11-30' }, print: [
    ['Australian Health Practitioner Regulation Agency', 90, 130, 30, 'bold'], ['Certificate of Registration', 90, 240, 52, 'bold'], ['This is to certify that', 90, 340, 28], ['Harper Quinn Testwell', 90, 400, 40, 'bold'], ['is registered with the Occupational Therapy Board of Australia', 90, 460, 28],
    ['Registration number', 90, 580, 26], ['OCC0001234567', 560, 580, 28, 'bold'], ['Registration type', 90, 640, 26], ['General', 560, 640, 28], ['Date of first registration', 90, 700, 26], ['01/12/2026', 560, 700, 28], ['Registration expiry date', 90, 760, 26], ['30/11/2027', 560, 760, 28, 'bold'], ['Conditions', 90, 820, 26], ['None', 560, 820, 28]] },
  ndis_screening: { w: 1240, h: 1754, bg: '#ffffff', want: { ndis_screening_number: '87654321', ndis_screening_expiry: '2031-08-15' }, print: [
    ['Department of Communities', 90, 130, 32, 'bold'], ['NDIS Worker Screening Unit', 90, 180, 28], ['15 August 2026', 90, 280, 26], ['Dear Harper Testwell', 90, 350, 28], ['Your NDIS Worker Screening Check has been approved and you have been', 90, 420, 28], ['granted a clearance.', 90, 460, 28],
    ['Clearance ID: 87654321', 90, 560, 30, 'bold'], ['Your clearance will expire on 15 August 2031.', 90, 620, 28], ['You must notify the Unit if your details change.', 90, 700, 28]] },
  police_check: { w: 1240, h: 1754, bg: '#ffffff', want: { police_check_reference: 'NPC2026118834', police_check_date: '2026-12-12' }, print: [
    ['NATIONAL POLICE CERTIFICATE', 90, 150, 46, 'bold'], ['Name', 90, 300, 26], ['HARPER QUINN TESTWELL', 520, 300, 28, 'bold'], ['Date of birth', 90, 360, 26], ['14/03/1997', 520, 360, 28], ['Certificate number', 90, 420, 26], ['NPC2026118834', 520, 420, 28, 'bold'], ['Date of issue', 90, 480, 26], ['12 December 2026', 520, 480, 28],
    ['At the date of issue there are no disclosable court outcomes recorded', 90, 620, 28], ['against the name of the person above.', 90, 660, 28]] },
  first_aid: { w: 1754, h: 1240, bg: '#ffffff', want: { first_aid_expiry: '2029-05-05', cpr_expiry: '2027-05-05' }, print: [
    ['Statement of Attainment', 480, 170, 60, 'bold'], ['This is a statement that', 700, 270, 28], ['Harper Quinn Testwell', 620, 340, 44, 'bold'], ['has attained', 780, 410, 28],
    ['HLTAID009 Provide cardiopulmonary resuscitation', 300, 520, 30], ['HLTAID011 Provide First Aid', 300, 570, 30], ['Date of issue: 05/05/2026', 300, 720, 30], ['CPR valid until: 05/05/2027', 300, 780, 30], ['First aid valid until: 05/05/2029', 300, 840, 30], ['Certificate No. FA-88213', 1100, 720, 28]] },
  // Written after the rules, to see how they do on wording and layouts they were not made from.
  wwcc_nsw: { w: 1240, h: 900, bg: '#ffffff', want: { wwcc_number: 'WWC0045678E', wwcc_expiry: '2030-02-09' }, print: [
    ["Office of the Children's Guardian", 80, 90, 34, 'bold'], ['Working with Children Check clearance', 80, 170, 30], ['Dear Harper Testwell,', 80, 260, 26], ['Your application has been cleared for paid work.', 80, 310, 26],
    ['Name:', 80, 400, 24], ['Harper Quinn TESTWELL', 400, 400, 26], ['WWC Number:', 80, 450, 24], ['WWC0045678E', 400, 450, 26], ['Clearance type:', 80, 500, 24], ['Paid', 400, 500, 26], ['Expiry:', 80, 550, 24], ['9 February 2030', 400, 550, 26]] },
  drivers_licence_vic: { w: 1000, h: 630, bg: '#eaf2ea', want: { drivers_licence_number: '045678912', drivers_licence_expiry: '2028-11-21' }, print: [
    ['VICTORIA', 60, 70, 34, 'bold'], ['DRIVER LICENCE', 620, 70, 34, 'bold'], ['HARPER QUINN TESTWELL', 60, 170, 32, 'bold'], ['UNIT 4', 60, 220, 26], ['9 MADEUP ROAD', 60, 255, 26], ['PRESTON VIC 3072', 60, 290, 26],
    ['LICENCE NO.', 700, 170, 18], ['045678912', 700, 208, 32, 'bold'], ['LICENCE EXPIRY', 60, 370, 18], ['21-11-2028', 60, 408, 30], ['DATE OF BIRTH', 330, 370, 18], ['14-03-1997', 330, 408, 30], ['LICENCE TYPE', 60, 470, 18], ['CAR', 60, 505, 28], ['CONDITIONS', 330, 470, 18], ['S', 330, 505, 28]] },
  ahpra_register: { w: 1240, h: 1100, bg: '#ffffff', want: { ahpra_registration_number: 'OCC0009876501', ahpra_expiry: '2027-11-30' }, print: [
    ['Ahpra & National Boards', 80, 90, 34, 'bold'], ['Register of practitioners', 80, 150, 28], ['Miss Harper Quinn Testwell', 80, 240, 36, 'bold'], ['Profession', 80, 330, 22], ['Occupational Therapist', 80, 365, 26], ['Registration number', 640, 330, 22], ['OCC0009876501', 640, 365, 26],
    ['Registration status', 80, 440, 22], ['Registered', 80, 475, 26], ['Expiry date', 640, 440, 22], ['30/11/2027', 640, 475, 26], ['Principal place of practice', 80, 550, 22], ['Perth, WA, 6000', 80, 585, 26]] },
  police_table: { w: 1240, h: 1400, bg: '#ffffff', want: { police_check_reference: 'CHK-88213-07', police_check_date: '2026-11-03' }, print: [
    ['Nationally Coordinated Criminal History Check', 80, 110, 36, 'bold'], ['National Police Check Results Report', 80, 160, 26], ['Check reference no.', 80, 270, 22], ['Issue date', 480, 270, 22], ['Purpose of check', 860, 270, 22], ['CHK-88213-07', 80, 310, 26], ['3 Nov 2026', 480, 310, 26], ['Employment', 860, 310, 26],
    ['Applicant name', 80, 420, 22], ['HARPER QUINN TESTWELL', 480, 420, 26], ['Date of birth', 80, 470, 22], ['14/03/1997', 480, 470, 26], ['Result: No disclosable court outcomes', 80, 580, 28]] },
  first_aid_issued: { w: 1240, h: 1754, bg: '#ffffff', want: { first_aid_issue_date: '2026-06-18' }, print: [
    ['STATEMENT OF ATTAINMENT', 280, 200, 46, 'bold'], ['A statement of attainment is issued by a Registered Training Organisation', 170, 280, 24], ['This is to certify that', 480, 420, 26], ['Harper Testwell', 440, 490, 44, 'bold'], ['has achieved the following', 450, 560, 26],
    ['HLTAID009  Provide cardiopulmonary resuscitation (CPR)', 250, 660, 26], ['HLTAID011  Provide First Aid', 250, 705, 26], ['Date Issued', 250, 900, 24], ['18/06/2026', 560, 900, 26], ['Certificate Number', 250, 950, 24], ['SOA-556120', 560, 950, 26]] },
  visa: { w: 1240, h: 1300, bg: '#ffffff', want: { visa_subclass: '482', visa_expiry: '2029-04-17' }, print: [
    ['Visa Entitlement Verification Online (VEVO)', 80, 110, 34, 'bold'], ['Family name', 80, 230, 24], ['TESTWELL', 480, 230, 26], ['Given name(s)', 80, 280, 24], ['HARPER QUINN', 480, 280, 26], ['Visa class / subclass', 80, 380, 24], ['GK / 482', 480, 380, 26], ['Visa grant date', 80, 430, 24], ['17 April 2027', 480, 430, 26], ['Visa expiry date', 80, 480, 24], ['17 April 2029', 480, 480, 26], ['Work entitlements', 80, 530, 24], ['The visa holder may only work for the sponsor', 480, 530, 26]] },
  insurance: { w: 1240, h: 1300, bg: '#ffffff', want: { insurance_policy_expiry: '2027-06-30' }, print: [
    ['Certificate of Currency', 80, 120, 42, 'bold'], ['Professional Indemnity Insurance', 80, 180, 28], ['Insured', 80, 300, 24], ['Harper Quinn Testwell', 480, 300, 26], ['Policy number', 80, 350, 24], ['PI-4471203', 480, 350, 26], ['Period of insurance', 80, 400, 24], ['30/06/2026 to 30/06/2027', 480, 400, 26], ['Limit of indemnity', 80, 450, 24], ['$10,000,000 any one claim', 480, 450, 26]] },
};

/** The document as it was printed. */
function print(doc) {
  const c = createCanvas(doc.w, doc.h); const x = c.getContext('2d');
  x.fillStyle = doc.bg; x.fillRect(0, 0, doc.w, doc.h); x.fillStyle = '#1a1a1a';
  for (const [text, px, py, size, weight] of doc.print) { x.font = `${size}px ${weight === 'bold' ? 'ScanBold' : 'Scan'}`; x.fillText(text, px, py); }
  return c;
}
/** The same noise every time. */
function noise(ctx, w, h, amount, seed = 7) {
  const img = ctx.getImageData(0, 0, w, h); let s = seed;
  for (let i = 0; i < img.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const n = ((s >> 12) % (amount * 2 + 1)) - amount; for (let k = 0; k < 3; k += 1) img.data[i + k] = Math.max(0, Math.min(255, img.data[i + k] + n)); }
  ctx.putImageData(img, 0, 0);
}
const HOW = ['clean', 'crooked', 'photo', 'sideways'];

/** → { buffer, mime } of one document in one condition. */
async function scan(kind, how) {
  const src = print(DOCS[kind]);
  if (how === 'clean') return { buffer: src.toBuffer('image/png'), mime: 'image/png' };
  if (how === 'crooked') {
    const c = createCanvas(src.width + 120, src.height + 120); const x = c.getContext('2d');
    x.fillStyle = '#fbfbf9'; x.fillRect(0, 0, c.width, c.height); x.translate(c.width / 2, c.height / 2); x.rotate(2.2 * Math.PI / 180); x.drawImage(src, -src.width / 2, -src.height / 2);
    x.setTransform(1, 0, 0, 1, 0, 0); noise(x, c.width, c.height, 22);
    return { buffer: c.toBuffer('image/jpeg', 70), mime: 'image/jpeg' };
  }
  // A phone photo: a darker desk around it, uneven light, soft focus, a slight turn.
  const k = Math.max(1, 1500 / Math.max(src.width, src.height)); const w = Math.round(src.width * k * 1.35); const h = Math.round(src.height * k * 1.35);
  const c = createCanvas(w, h); const x = c.getContext('2d');
  x.fillStyle = '#5b4a3a'; x.fillRect(0, 0, w, h); x.filter = 'blur(1.1px)'; x.translate(w / 2, h / 2); x.rotate(-3 * Math.PI / 180); x.drawImage(src, -src.width * k / 2, -src.height * k / 2, src.width * k, src.height * k);
  x.setTransform(1, 0, 0, 1, 0, 0); x.filter = 'none';
  const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.5)'); x.fillStyle = g; x.fillRect(0, 0, w, h); noise(x, w, h, 12);
  if (how === 'photo') return { buffer: c.toBuffer('image/jpeg', 75), mime: 'image/jpeg' };
  const t = createCanvas(h, w); const y = t.getContext('2d'); y.translate(h, 0); y.rotate(Math.PI / 2); y.drawImage(await loadImage(c.toBuffer('image/png')), 0, 0);
  return { buffer: t.toBuffer('image/jpeg', 75), mime: 'image/jpeg' };
}

/** The pack's own forms, printed as the ruled tables they are, filled in and scanned a little crooked. */
const FORMS = {
  new_employee_details: { rows: ['New Employee Details', ['Organisation Name', 'Opal Therapy'], 'Employee Details', ['First Name', 'Harper'], ['Middle Name', 'Quinn'], ['Last Name', 'Testwell'], ['Date of Birth', '14/03/1997'], ['Role/Position Title', 'Occupational Therapist'],
    'Emergency Contact Details', ['Name', 'Jordan Testwell'], ['Relationship to Employee', 'Sibling'], ['Mobile', '0400 000 001'], 'Bank Details', ['Account Name', 'Harper Testwell'], ['BSB', '066-000'], ['Account Number', '12345678'],
    "Driver's Licence Details", ['Licence Number', '7654321'], ['State/Territory of Issue', 'WA'], ['Expiry Date', '14/03/2031'], 'AHPRA Registration Details', ['AHPRA Registration Number', 'OCC0001234567'], ['Registration Expiry Date', '30/11/2027'], 'Working With Children Check', ['WWCC Number', '1234567'], ['Expiry Date', '01/07/2029']],
  want: { legal_first_name: 'Harper', surname: 'Testwell', date_of_birth: '1997-03-14', emergency_name: 'Jordan Testwell', bsb: '066-000', account_number: '12345678', drivers_licence_expiry: '2031-03-14', ahpra_registration_number: 'OCC0001234567', ahpra_expiry: '2027-11-30', wwcc_expiry: '2029-07-01' } },
  contract: { rows: ['Employment Contract', ['Employee', 'Harper Quinn Testwell (the Employee)'], ['(a)', 'Commencement Date: 1 February 2027.'], ['(b)', 'Employment type: full-time and ongoing.'], ['(c)', 'Location of work: Perth.'], ['(a)', 'Ordinary hours: 38 hours per week.'], ['Annual Salary', '$82,000 gross per annum'],
    'Signed by the Employee', ['Full Name', 'Harper Quinn Testwell'], ['Signature', ''], ['Date', '29/10/2026']],
  want: { legal_first_name: 'Harper', surname: 'Testwell', employment_type: 'full_time', start_date: '2027-02-01', salary_annual: '82000', hours_per_week: '38' } },
};
function scanForm(kind, lean = 1.8) {
  const c = createCanvas(1240, 1754); const x = c.getContext('2d'); let y = 90;
  x.fillStyle = '#fff'; x.fillRect(0, 0, 1240, 1754); x.translate(620, 877); x.rotate(lean * Math.PI / 180); x.translate(-620, -877); x.strokeStyle = '#777';
  for (const r of FORMS[kind].rows) {
    x.fillStyle = '#111';
    if (typeof r === 'string') { x.font = '28px ScanBold'; x.fillText(r, 80, y); } else {
      x.font = '21px Scan'; x.fillText(r[0], 90, y); x.fillText(r[1], 520, y);
      x.strokeRect(80, y - 28, 1080, 40); x.beginPath(); x.moveTo(505, y - 28); x.lineTo(505, y + 12); x.stroke();
    }
    y += 42;
  }
  return { buffer: c.toBuffer('image/jpeg', 70), mime: 'image/jpeg' };
}

module.exports = { DOCS, HOW, scan, FORMS, scanForm };

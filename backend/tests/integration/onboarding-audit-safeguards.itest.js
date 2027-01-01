'use strict';

/** The record-keeping faults found in the 1 January 2027 audit, each against a real database with a made-up person. */
const http = require('http');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');

jest.setTimeout(60000);
let app; let server; let org; let n = 0;
const OT = {
  name: 'Alex Sample', personalEmail: 'alex.sample@example.com', position: 'Occupational Therapist', roleCategory: 'occupational_therapist',
  employmentType: 'full_time', proposedRole: 'therapist', isTreatingTherapist: true, mobileCommunityRole: true, usesOwnVehicle: true,
  childRelatedWork: 'yes', ndisRiskAssessedRole: 'yes', startDate: '2026-11-02', payBasis: 'annual', payRate: 92000, hoursPerWeek: 38,
};
async function owner() {
  const user = await seedUser({ password_hash: await bcrypt.hash('AuditPass1', 4), organisation_id: org.id, role: 'owner', email: 'owner@example.com' });
  const agent = request.agent(server); n += 1;
  expect((await agent.post('/api/auth/login').set('X-Forwarded-For', `10.9.0.${n}`).send({ email: user.email, password: 'AuditPass1' })).status).toBe(200);
  return agent;
}
async function start(agent, over = {}) {
  const res = await agent.post('/api/onboarding/journey/records').send({ ...OT, entryMode: 'manual', ...over });
  expect(res.status).toBe(201);
  return { id: res.body.record.id, base: `/api/onboarding/journey/records/${res.body.record.id}` };
}
async function page(title, rows) {
  const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica); const p = doc.addPage([595, 842]);
  p.drawText(title, { x: 50, y: 760, size: 16, font });
  rows.forEach((r, i) => p.drawText(Array.isArray(r) ? `${r[0]}: ${r[1]}` : r, { x: 50, y: 700 - i * 30, size: 11, font }));
  return Buffer.from(await doc.save());
}
const send = async (agent, base, ...files) => {
  const res = await agent.post(`${base}/returns`).send({ files: files.map(([fileName, buffer]) => ({ fileName, fileMime: 'application/pdf', fileData: buffer.toString('base64') })) });
  expect(res.status).toBe(201); return res.body;
};
const record = async (agent, base) => (await agent.get(base)).body;
const itemOf = async (agent, base, code) => (await record(agent, base)).pack.items.find((i) => i.code === code);
const person = async () => (await db.pool.query('SELECT id FROM users WHERE email = $1', [OT.personalEmail])).rows[0].id;
const WWCC = (extra = [['Expiry date', '01/07/2029']]) => page('Working With Children Check', [['Full name', 'Alex Sample'], ['WWCC number', 'WWC0000001'], ...extra]);

beforeAll(() => {
  process.env.ONBOARDING_ENCRYPTION_KEY = 'ce'.repeat(32); process.env.APP_BASE_URL = 'https://portal.test.invalid';
  app = express(); app.set('trust proxy', 1); app.use(bodyParser.json({ limit: '16mb' }));
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  for (const r of ['auth', 'onboarding-employee-routes', 'onboarding-workflow-routes', 'onboarding-journey-routes', 'onboarding-pack-routes', 'onboarding-returns-routes', 'onboarding-payroll-routes', 'onboarding-assignment-routes', 'onboarding-routes']) app.use('/', require(`../../${r}`));
  server = http.createServer(app);
  return new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
});
afterAll(async () => { await new Promise((r) => { server.close(r); }); await closePool(); });
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  org = await seedOrganisation('Opal Therapy Test');
  await require('../../onboarding-seed').seedOnboarding({ organisationId: org.id });
  await require('./onboarding-fixtures').configurePackDefaults(org.id);
});

test('a first aid certificate and a CPR certificate on one item do not contradict each other', async () => {
  const agent = await owner(); const { base } = await start(agent);
  await send(agent, base,
    ['First aid.pdf', await page('Statement of Attainment', ['HLTAID011 Provide First Aid', ['Name', 'Alex Sample'], ['Date of issue', '02/03/2025'], 'Valid for 3 years'])],
    ['First aid CPR.pdf', await page('Statement of Attainment', ['HLTAID009 Provide cardiopulmonary resuscitation', ['Name', 'Alex Sample'], ['Date of issue', '14/08/2026'], 'Renewed every 12 months'])]);
  const r = await record(agent, base);
  expect(r.attention.filter((a) => a.kind === 'conflict')).toEqual([]);
  const item = r.pack.items.find((i) => i.code === 'PACK_FIRST_AID');
  expect(r.returnedDocuments.filter((d) => d.packItemId === item.id)).toHaveLength(2);
  const { rows } = await db.pool.query("SELECT credential_type, issue_date::text FROM credentials WHERE credential_type IN ('first_aid','cpr') ORDER BY 1");
  expect(rows).toEqual([{ credential_type: 'cpr', issue_date: '2026-08-14' }, { credential_type: 'first_aid', issue_date: '2025-03-02' }]);
});

test('every file on an item is looked at: a good second file does not hide gaps in the first', async () => {
  const agent = await owner(); const { base } = await start(agent);
  await send(agent, base, ['Drivers licence front.pdf', await page("Driver's Licence", [['Licence number', '7654321'], ['State of issue', 'WA']])]);
  await send(agent, base, ['Drivers licence back.pdf', await page("Driver's Licence", [['Licence number', '7654321'], ['Expiry date', '14/03/2031']])]);
  // Between them the two sides say everything, so nothing is outstanding.
  expect((await itemOf(agent, base, 'REQ_DRIVERS_LICENCE')).progress).toBe('verified');
  await send(agent, base, ['CPR.pdf', await page('Statement of Attainment', ['HLTAID009 Provide cardiopulmonary resuscitation', ['Name', 'Alex Sample'], ['Date of issue', '14/08/2026'], 'Renewed every 12 months'])]);
  await send(agent, base, ['First aid.pdf', await page('First Aid Certificate', ['HLTAID011 Provide First Aid', ['Name', 'Alex Sample'], ['Expiry date', '02/03/2028']])]);
  expect((await itemOf(agent, base, 'PACK_FIRST_AID')).progress).toBe('attention');
});

test('a rejected document stays rejected through later processing, until a new file arrives', async () => {
  const agent = await owner(); const { base } = await start(agent);
  await send(agent, base, ['Drivers licence.pdf', await page("Driver's Licence", [['Licence number', '7654321'], ['State of issue', 'WA'], ['Expiry date', '14/03/2031']])]);
  const item = await itemOf(agent, base, 'REQ_DRIVERS_LICENCE');
  expect((await agent.post(`${base}/pack/items/${item.id}/reject`).send({ reason: 'Wrong person' })).status).toBe(200);
  await agent.post(`${base}/returns/process`).send({ read: 'none' });
  await send(agent, base, ['WWCC card.pdf', await WWCC()]);
  const { rows } = await db.pool.query('SELECT verification_status, verification_mode, attention_reason FROM onboarding_pack_items WHERE id = $1', [item.id]);
  expect(rows[0]).toEqual({ verification_status: 'rejected', verification_mode: 'owner', attention_reason: 'Wrong person' });
  await send(agent, base, ['Drivers licence new.pdf', await page("Driver's Licence (new copy)", [['Licence number', '7654321'], ['State of issue', 'WA'], ['Expiry date', '14/03/2031']])]);
  const after = (await db.pool.query('SELECT verification_status FROM onboarding_pack_items WHERE id = $1', [item.id])).rows[0];
  expect(after.verification_status).not.toBe('rejected');
});

test('verifying over missing details has to be said out loud, and a register check is only recorded when one was made', async () => {
  const agent = await owner(); const { base } = await start(agent);
  await send(agent, base, ['WWCC card.pdf', await WWCC([])]);
  const item = await itemOf(agent, base, 'REQ_WWCC'); const url = `${base}/pack/items/${item.id}/verify`;
  const first = await agent.post(url).send({});
  expect(first.status).toBe(409);
  expect(first.body).toMatchObject({ code: 'confirm_needed', outstanding: [expect.stringMatching(/WWCC expiry/)] });
  expect((await itemOf(agent, base, 'REQ_WWCC')).progress).not.toBe('verified');
  expect((await agent.post(url).send({ confirmed: true })).status).toBe(200);
  const method = async () => (await db.pool.query("SELECT verification_method, verification_reference FROM credentials WHERE credential_type = 'wwcc'")).rows[0];
  expect(await method()).toEqual({ verification_method: 'document_sighted', verification_reference: null });
  expect((await agent.post(url).send({ confirmed: true, registerChecked: true, reference: 'REG-1' })).status).toBe(200);
  expect(await method()).toEqual({ verification_method: 'register_lookup', verification_reference: 'REG-1' });
  const { rows } = await db.pool.query("SELECT metadata FROM audit_logs WHERE action LIKE '%pack_item_verified' ORDER BY created_at LIMIT 1");
  expect(rows[0].metadata).toMatchObject({ overrode: 1 });
});

test('identity is never vouched for when nothing could be read, whichever way the person was onboarded', async () => {
  const agent = await owner();
  const res = await agent.post('/api/onboarding/journey/records').send(OT); const base = `/api/onboarding/journey/records/${res.body.record.id}`;
  await agent.post(`${base}/offer/skip`); await agent.post(`${base}/pack/prepare`); await agent.post(`${base}/pack/mark-sent`);
  await send(agent, base, ['Passport.pdf', await page('Holiday photos', ['Nothing that says who this is, only some words on a page'])]);
  const item = (await record(agent, base)).pack.items.find((i) => ['REQ_IDENTITY', 'REQ_RIGHT_TO_WORK', 'PACK_PASSPORT_VISA'].includes(i.code) && i.returnedAt);
  expect(item.progress).toBe('attention');
});

test('an account name alone is not "bank details received", and a later part never wipes an earlier one', async () => {
  const agent = await owner(); const { id, base } = await start(agent); const odb = require('../../onboarding-db');
  const uid = await person(); const bank = async () => (await db.pool.query('SELECT bank_status, account_holder_name, bsb_masked, account_number_last4 FROM payroll_profiles WHERE user_id = $1', [uid])).rows[0];
  await odb.savePayrollBank(uid, org.id, { assignmentId: id, accountHolderName: 'Alex Sample' }, null);
  expect(await bank()).toMatchObject({ bank_status: 'not_started', account_holder_name: 'Alex Sample' });
  expect((await agent.get(`${base}/attention`)).body.attention.map((a) => a.kind)).not.toContain('payroll_approval');
  const row = (await agent.get(`${base}/payroll-setup`)).body.payroll.rows.find((r) => r.key === 'bank');
  expect(row).toMatchObject({ status: 'partial', note: expect.stringMatching(/BSB and account number/) });
  await odb.savePayrollBank(uid, org.id, { assignmentId: id, bsb: '066-000', accountNumber: '12345678' }, null);
  expect(await bank()).toEqual({ bank_status: 'provided', account_holder_name: 'Alex Sample', bsb_masked: expect.any(String), account_number_last4: '5678' });
});

test('settling a tax summary again keeps the residency and choices already on file, and super keeps its ABN', async () => {
  const agent = await owner(); const { id, base } = await start(agent); const odb = require('../../onboarding-db'); const uid = await person();
  await send(agent, base, ['Tax summary.pdf', await page('Employee tax details summary', ['Completed in ATO online services by the employee'])]);
  await odb.savePayrollTax(uid, org.id, { assignmentId: id, residencyStatus: 'australian_resident', claimsTaxFreeThreshold: true, hasStudyLoan: false }, null);
  await odb.savePayrollSuper(uid, org.id, { assignmentId: id, superChoiceType: 'apra_fund', superFundName: 'Sample Super', superFundAbn: '65714394898' }, null);
  await agent.post(`${base}/returns/process`).send({ read: 'none' });
  await send(agent, base, ['Super choice.pdf', await require('../fixtures/onboarding-forms').buildFilledOnTopSuperPdf({ 'Full name': 'Alex Sample', 'Super fund name': 'Sample Super', USI: 'STA0100AU' })]);
  const { rows } = await db.pool.query('SELECT residency_status, claims_tax_free_threshold, has_study_loan, super_fund_abn, super_fund_usi, super_choice_type FROM payroll_profiles WHERE user_id = $1', [uid]);
  expect(rows[0]).toEqual({ residency_status: 'australian_resident', claims_tax_free_threshold: true, has_study_loan: false, super_fund_abn: '65714394898', super_fund_usi: 'STA0100AU', super_choice_type: 'apra_fund' });
});

test('a detail put on the record by an older reading is asked about when the document no longer says it', async () => {
  const agent = await owner(); const { id, base } = await start(agent);
  await send(agent, base, ['WWCC card.pdf', await page('Working With Children Check', [['Full name', 'Alex Alex Jo Sample'], ['WWCC number', 'WWC0000001'], ['Expiry date', '01/07/2029']])]);
  // What the reader of an earlier version had left behind.
  await db.pool.query("UPDATE onboarding_extracted_fields SET value_text = 'Primary Alex' WHERE assignment_id = $1 AND field_key = 'middle_name'", [id]);
  await db.pool.query("UPDATE onboarding_field_candidates SET value_text = 'Primary Alex' WHERE assignment_id = $1 AND field_key = 'middle_name'", [id]);
  await db.pool.query("UPDATE employee_personal_details SET middle_name = 'Primary Alex' WHERE user_id = $1", [await person()]);
  const row = (await agent.get(`${base}/payroll-setup`)).body.payroll.rows.find((r) => r.key === 'name');
  expect(row.status).toBe('review');
  const rdb = require('../../onboarding-returns-db'); const doc = (await rdb.listReturns(id))[0];
  await rdb.reopenMisread(id, doc.id, [{ key: 'legal_first_name', value: 'Alex' }]);
  await rdb.dropOldReadings(id, doc.id, ['legal_first_name']);
  const field = (await rdb.listResolved(id)).find((f) => f.field_key === 'middle_name');
  expect(field).toMatchObject({ status: 'proposed', outcome: 'review', outcome_reason: expect.stringMatching(/no longer/i) });
  // Nothing is taken off the person's record without somebody saying so, however often it is processed.
  const assignment = await require('../../onboarding-db').getAssignment(org.id, id);
  await require('../../onboarding-returns-routes')._internals.processReturns({ user: null }, assignment, { read: 'none' });
  expect((await rdb.listResolved(id)).find((f) => f.field_key === 'middle_name').status).toBe('proposed');
  expect((await db.pool.query('SELECT middle_name FROM employee_personal_details')).rows[0].middle_name).toBe('Primary Alex');
});

test('when the details cannot be stored safely, the document is not blamed for it', async () => {
  const agent = await owner(); const { base } = await start(agent); const key = process.env.ONBOARDING_ENCRYPTION_KEY;
  const routes = require('../../onboarding-returns-routes')._internals; const rdb = require('../../onboarding-returns-db');
  const licence = await page("Driver's Licence", [['Licence number', '7654321'], ['Expiry date', '14/03/2031']]);
  jest.spyOn(rdb, 'upsertCandidate').mockImplementation(async () => { const e = new Error('encryption unavailable'); e.code = 'ENCRYPTION_UNAVAILABLE'; throw e; });
  await agent.post(`${base}/returns`).send({ background: true, files: [{ fileName: 'Drivers licence.pdf', fileMime: 'application/pdf', fileData: licence.toString('base64') }] });
  for (let i = 0; i < 40 && (await agent.get(`${base}/returns/status`)).body.reading; i += 1) await new Promise((r) => { setTimeout(r, 200); });
  jest.restoreAllMocks(); process.env.ONBOARDING_ENCRYPTION_KEY = key; expect(routes).toBeTruthy();
  const doc = (await record(agent, base)).returnedDocuments[0];
  expect(doc.check.issues[0]).toMatchObject({ code: 'storage_unavailable' });
  expect(doc.check.issues[0].message).toMatch(/portal could not store/i);
});

'use strict';

/**
 * PHASE 3 + PAYROLL + THE ONE SCREEN — against a real database.
 *
 *   payroll setup assembles itself from what onboarding gathered and is
 *   Ready for Review only when nothing is missing or in conflict → Phase 3
 *   says exactly what blocks it → once ready, the induction pack (role-keyed,
 *   editable, restorable) goes out as an Outlook draft → returned agreements
 *   are recognised and complete their items; accounts complete when their
 *   set-up task is done → everything required done = Phase 3 complete,
 *   onboarding complete, employee active → the board shows the six lines.
 */

const http = require('http');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const graphMail = require('../../graph-mail');

jest.setTimeout(90000);
const PASSWORD = 'InductPass1';

function buildApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/onboarding', bodyParser.json({ limit: '16mb' }));
  app.use(bodyParser.json({ limit: '10mb' }));
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  for (const r of ['auth', 'app-routes', 'onboarding-employee-routes', 'onboarding-workflow-routes', 'onboarding-journey-routes', 'onboarding-pack-routes', 'onboarding-returns-routes', 'onboarding-payroll-routes', 'onboarding-assignment-routes', 'onboarding-routes']) {
    app.use('/', require(`../../${r}`));
  }
  return app;
}

let app; let server; let org;
let ipCounter = 0;
const nextIp = () => `10.6.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const ALL = ['onboarding.view', 'onboarding.assign', 'onboarding.review', 'onboarding.verify', 'onboarding.activate', 'onboarding.payroll', 'onboarding.sensitive_identity'];

async function agentFor({ permissions, ...overrides } = {}) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, organisation_id: org.id, ...overrides });
  if (permissions) await db.pool.query('UPDATE users SET permissions = $2 WHERE id = $1', [user.id, JSON.stringify(permissions)]);
  const agent = request.agent(server);
  const res = await agent.post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}
function stubModel(fields, documents) {
  const gateway = require('../../ai/ai-gateway');
  return jest.spyOn(gateway, 'generate').mockResolvedValue({ text: null, toolUse: { type: 'tool_use', name: 'record_employee_details', input: { fields, documents, notes: '' } }, metadata: { aiUsed: true, interactionId: null, modelKey: 'mock', provider: 'mock' } });
}
function stubOutlook() {
  jest.spyOn(graphMail, 'unavailableReason').mockReturnValue(null);
  jest.spyOn(graphMail, 'isAvailable').mockReturnValue(true);
  jest.spyOn(graphMail, 'getAccessToken').mockResolvedValue('token');
  return jest.spyOn(graphMail, 'createDraft').mockResolvedValue({ ok: true, id: 'AAMk-ind-1', webLink: 'https://outlook.office.com/mail/drafts/ind' });
}
async function publishFiles(codes) {
  const odb = require('../../onboarding-db');
  for (const doc of await odb.listDocuments(org.id)) {
    if (!codes.includes(doc.code)) continue;
    const v = await odb.createDocumentVersion(doc.id, { title: doc.title, fileName: `${doc.code}.pdf`, fileMime: 'application/pdf', fileData: Buffer.from(`%PDF-1.4 ${doc.code}`).toString('base64'), fileSizeBytes: 20, effectiveDate: '2026-08-01', changeNote: 't' });
    if (v) await odb.publishDocumentVersion(doc.id, v.id, null);
  }
}
const text = (s) => ({ fileMime: 'text/plain', fileData: Buffer.from(s.padEnd(60, ' ')).toString('base64') });
const pdf = (buffer) => ({ fileMime: 'application/pdf', fileData: buffer.toString('base64') });
// Since d208d3e the returned forms are read by fixed rules, not a model, so
// the pack comes back as the real PDF forms filled in on Bob's offer terms
// (full-time, $70,000, 38 hours, 7 October 2026).
const forms = require('../fixtures/onboarding-forms');
const BOB_CONTRACT = { ...forms.CONTRACT_COMPLETE, letter_date: '1 September 2026', recipient_name: 'Bob Brown', salutation_name: 'Bob', recipient_address: '1 High St, Perth WA 6000',
  contract_date: '01/09/2026', commencement_date: '7 October 2026', employee_full_name: 'Bob Brown', employee_address: '1 High St, Perth WA 6000',
  employment_type: 'Full-time', signatory_full_name: 'Bob Brown', signature_date: '02/09/2026', annual_salary_aud: '70,000.00', standard_hours: '38' };
const BOB_DETAILS = { values: { ...forms.NED_COMPLETE.values,
  p1_name_and_role_of_person_completing_th: 'Bob Brown - Administration Officer (new employee)', p1_date_the_form_was_completed: '02/09/2026',
  p2_first_name: 'Bob', p2_preferred_name: 'Bob', p2_middle_name: '', p2_last_name: 'Brown', p2_date_of_birth: '02/01/1988',
  p2_employment_start_date: '07/10/2026', p2_role_position_title: 'Administration Officer', p2_car_registration_details_if_applicabl: '',
  p3_name_2: 'Beth Brown', p3_relationship_to_employee: 'Sister', p3_address_2: '2 High St, Perth WA 6000', p3_mobile: '0400 000 003', p3_email_2: 'beth@example.com',
  p4_account_name: 'Bob Brown', p4_bsb: '066-123', p4_account_number: '12345678', p4_superannuation_fund_name: 'AustralianSuper', p4_super_member_number_usi: 'TEST0000002 / USI STA0100AU',
  p6_i: 'Bob Brown', p6_signature: 'Bob Brown', p6_date: '02/09/2026' },
  // An admin returns no licence, NDIS screening or WWCC copies: the "attached" questions are answered No.
  ticks: [...forms.NED_COMPLETE.ticks.filter((t) => !['p4_copy_of_driver_s_licence_front_and_ba', 'p5_copy_of_ndis_worker_screening_clearan', 'p6_copy_of_wwcc_clearance_attached_attac'].includes(t)),
    'p4_copy_of_driver_s_licence_front_and_ba_2', 'p5_copy_of_ndis_worker_screening_clearan_2', 'p6_copy_of_wwcc_clearance_attached_to'] };
const BOB_SUPER = { ...forms.SUPER_COMPLETE, 'Full name': 'Bob Brown', Member: 'TEST0000002', 'Name on account': 'Bob Brown' };
const ADMIN = { name: 'Bob Brown', personalEmail: 'bob@example.com', position: 'Administration Officer', roleCategory: 'administration', employmentType: 'full_time', proposedRole: 'admin', isTreatingTherapist: false, startDate: '2026-10-07', payBasis: 'annual', payRate: 70000, hoursPerWeek: 38 };

beforeAll(() => {
  process.env.ONBOARDING_ENCRYPTION_KEY = 'dd'.repeat(32);
  process.env.APP_BASE_URL = 'https://portal.test.invalid';
  process.env.AWS_REGION = 'ap-southeast-2';
  process.env.BEDROCK_MODEL_ID = 'au.anthropic.test-profile-synthetic';
  app = buildApp(); server = http.createServer(app);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(async () => { delete process.env.AWS_REGION; delete process.env.BEDROCK_MODEL_ID; await new Promise((r) => server.close(r)); await closePool(); });
beforeEach(async () => {
  await truncateAll();
  require('../../onboarding-employee-routes')._resetInviteRateLimit();
  require('../../auth')._resetLoginRateLimit();
  org = await seedOrganisation('Opal Therapy Test');
  await require('../../onboarding-seed').seedOnboarding({ organisationId: org.id });
  await require('./onboarding-fixtures').configurePackDefaults(org.id);
  // Since 26abb43 the induction pack sends every policy and agreement, and
  // nothing goes out while any of them lacks a file — so the practice's whole
  // library is stood up with a file, as it would be after Edit Onboarding.
  await publishFiles((await require('../../onboarding-db').listDocuments(org.id)).map((d) => d.code));
  jest.restoreAllMocks();
});

/** Start an admin employee, settle Phase 1, send Phase 2, return every required document reliably. */
async function throughPhase2(agent) {
  const res = await agent.post('/api/onboarding/journey/records').send(ADMIN);
  const id = res.body.record.id; const base = `/api/onboarding/journey/records/${id}`;
  await agent.post(`${base}/offer/skip`);
  // The paper document pack is now a secondary route, prepared on request (owner decision 1).
  await agent.post(`${base}/pack/prepare`);
  await agent.post(`${base}/pack/mark-sent`);
  return { id, base };
}

describe('the one screen', () => {
  test('the board and the record carry the six summary lines', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com', permissions: ALL });
    const { base } = await throughPhase2(agent);
    const rec = await agent.get(base);
    const s = rec.body.journey.summary;
    expect(s.offer.label).toBe('Complete');
    expect(s.documentation.label).toMatch(/0 of \d+ items complete/);
    expect(s.documentation.detail).toBe('Awaiting employee');
    expect(s.setup.label).toMatch(/\d of \d setup tasks done/);
    expect(s.payroll.label).toBe('Gathering information');
    expect(s.induction.label).toBe('Not yet sent');
    expect(typeof s.attention).toBe('number');
    const board = await agent.get('/api/onboarding/journey/board');
    expect(board.body.records[0].summary.offer.label).toBe('Complete');
    // The induction pack exists from the start, role-keyed: an admin gets no Splose instructions.
    expect(rec.body.induction.prepared).toBe(true);
    const codes = rec.body.induction.items.filter((i) => i.status === 'included').map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['IND_OUTLOOK_SETUP', 'IND_PORTAL_SETUP', 'IND_PRIVACY_AGREEMENT', 'IND_CODE_OF_CONDUCT', 'IND_OUTLOOK_ACTIVE', 'IND_PORTAL_ACTIVE', 'IND_TRAINING']));
    expect(codes).not.toContain('IND_SPLOSE_SETUP');
    expect(codes).not.toContain('IND_SPLOSE_ACTIVE');
    // Phase 2's pack no longer carries the policy acknowledgements; Phase 3 does.
    expect(rec.body.pack.items.some((i) => /^REQ_ACK_/.test(i.code))).toBe(false);
    expect(codes.some((c) => /^REQ_ACK_/.test(c))).toBe(true);
  });
});

describe('Payroll Setup and Phase 3', () => {
  test('payroll assembles itself; Phase 3 names its blockers; the pack goes out; returns complete it; the employee becomes active', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com', permissions: ALL });
    const { base } = await throughPhase2(agent);

    // Before anything comes back: payroll is gathering, Phase 3 is blocked and says why.
    let rec = await agent.get(base);
    expect(rec.body.payroll.status).toBe('gathering');
    expect(rec.body.induction.readiness.ready).toBe(false);
    expect(rec.body.induction.readiness.blockers).toEqual(expect.arrayContaining(['Outlook account still needs to be set up', 'Contract of Employment has not been returned']));
    expect(rec.body.journey.stages[2].summary).toMatch(/Phase 3 is not ready because: /);
    expect((await agent.post(`${base}/induction/email/draft`)).body.code).toBe('not_ready');
    expect((await agent.post(`${base}/payroll-setup/approve`)).body.code).toBe('not_ready');

    // The documents come back, reliably read.
    stubModel([
      { key: 'legal_first_name', value: 'Bob', confidence: 'high', documentIndex: 2 }, { key: 'surname', value: 'Brown', confidence: 'high', documentIndex: 2 },
      { key: 'date_of_birth', value: '1988-01-02', confidence: 'high', documentIndex: 2 }, { key: 'address_line1', value: '1 High St', confidence: 'high', documentIndex: 2 },
      { key: 'suburb', value: 'Perth', confidence: 'high', documentIndex: 2 }, { key: 'state', value: 'WA', confidence: 'high', documentIndex: 2 }, { key: 'postcode', value: '6000', confidence: 'high', documentIndex: 2 },
      { key: 'hours_per_week', value: '38', confidence: 'high', documentIndex: 1 }, { key: 'salary_annual', value: '70000', confidence: 'high', documentIndex: 1 },
      { key: 'bsb', value: '066-123', confidence: 'high', documentIndex: 2 }, { key: 'account_number', value: '12345678', confidence: 'high', documentIndex: 2 }, { key: 'account_holder_name', value: 'Bob Brown', confidence: 'high', documentIndex: 2 },
      { key: 'super_fund_name', value: 'AustralianSuper', confidence: 'high', documentIndex: 3 }, { key: 'super_usi', value: 'STA0100AU', confidence: 'high', documentIndex: 3 },
    ], [
      { documentIndex: 1, kind: 'contract', confidence: 'high', signed: 'yes' }, { documentIndex: 2, kind: 'new_employee_details', confidence: 'high', signed: 'yes' },
      { documentIndex: 3, kind: 'super_choice', confidence: 'high', signed: 'yes' }, { documentIndex: 4, kind: 'tax_summary', confidence: 'high', signed: 'unknown' },
      { documentIndex: 5, kind: 'passport', confidence: 'high', signed: 'unknown' }, { documentIndex: 6, kind: 'police_check', confidence: 'high', signed: 'unknown' },
    ]);
    const up = await agent.post(`${base}/returns`).send({ files: [
      { fileName: '01 - Contract of Employment.pdf', ...pdf(await forms.buildContractPdf(BOB_CONTRACT, { signature: 'Bob Brown' })) },
      { fileName: '04 - New Employee Details.pdf', ...pdf(await forms.buildEmployeeDetailsPdf(BOB_DETAILS)) },
      { fileName: '02 - Superannuation Form.pdf', ...pdf(await forms.buildSuperChoicePdf(BOB_SUPER, { signature: 'Bob Brown', signedDate: '02092026' })) },
      { fileName: 'tax summary.txt', ...text('EMPLOYEE TAX DETAILS SUMMARY ATO myGov') },
      { fileName: 'passport.txt', ...text('PASSPORT Bob Brown Australia') }, { fileName: 'police.txt', ...text('NATIONAL POLICE CHECK no disclosable court outcomes') },
    ] });
    expect(up.status).toBe(201);
    expect(up.body.processed.matched).toBe(6);

    rec = await agent.get(base);
    expect(rec.body.payroll.status).toBe('ready_for_review');
    expect(rec.body.payroll.rows.map((r) => r.status)).toEqual(Array(10).fill('ready'));
    expect(rec.body.journey.summary.payroll.label).toBe('Ready for Review');
    // Police check is statutory: it waits for the register.
    expect(rec.body.induction.readiness.blockers).toEqual(expect.arrayContaining(['Outlook account still needs to be set up', 'National Police Check certificate has not been verified against the register']));
    expect(rec.body.pack.items.find((i) => i.code === 'PACK_CONTRACT').progress).toBe('verified');

    // Approve payroll.
    const approved = await agent.post(`${base}/payroll-setup/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body.payroll.status).toBe('approved');
    const { rows: pay } = await db.pool.query('SELECT bank_status, payroll_setup_status, payroll_approved_at FROM payroll_profiles WHERE user_id = $1', [rec.body.record.userId]);
    expect(pay[0]).toMatchObject({ bank_status: 'verified', payroll_setup_status: 'setup_required' });
    expect(pay[0].payroll_approved_at).toBeTruthy();

    // The forms were read by the rules with nothing to query: no document needs a look.
    // Only the passport does: nothing was read on it, and identity is never vouched for from a file's name.
    const identity = rec.body.pack.items.find((i) => i.code === 'REQ_IDENTITY');
    expect(identity.progress).toBe('attention');
    expect(rec.body.attention.filter((a) => a.kind === 'incorrect_document').every((a) => a.action.packItemId === identity.id)).toBe(true);
    await agent.post(`${base}/pack/items/${identity.id}/verify`).send({ confirmed: true });
    // Unblock Phase 3: verify the police check against the register, mark Outlook done.
    const police = rec.body.pack.items.find((i) => i.code === 'PACK_POLICE_CHECK');
    await agent.post(`${base}/pack/items/${police.id}/verify`).send({ reference: 'ACIC 2026' });
    // A desk-based admin has no licence, NDIS screening or WWCC to return: the Owner sets those aside (8007b84).
    for (const code of ['REQ_DRIVERS_LICENCE', 'REQ_NDIS_SCREENING', 'REQ_WWCC']) {
      const item = rec.body.pack.items.find((i) => i.code === code);
      if (item) expect((await agent.post(`${base}/pack/items/${item.id}/not-applicable`).send({ note: 'Not required for this role' })).status).toBe(200);
    }
    await agent.post(`${base}/tasks/work_email/complete`).send({ note: 'bob@opaltherapy.com.au' });
    // The account counts only once Bob signs in with a password he chose (audit B-3).
    await db.pool.query(
      `UPDATE users SET password_hash = 'chosen-by-bob', password_is_temporary = FALSE, must_change_password = FALSE
        WHERE id = (SELECT user_id FROM onboarding_assignments WHERE id = $1)`, [rec.body.record.id]);
    rec = await agent.get(base);
    if (!rec.body.induction.readiness.ready) console.log('BLOCKERS', JSON.stringify(rec.body.induction.readiness.blockers));
    expect(rec.body.induction.readiness.ready).toBe(true);
    expect(rec.body.journey.stages[1].state).toBe('complete');
    // Owner decision 2 (Oct 2026): the documentation being verified NEVER
    // activates anyone. The task says what is left; the Owner presses Activate.
    expect(rec.body.record.status).not.toBe('activated');
    const { rows: acct } = await db.pool.query(
      "SELECT status, note FROM onboarding_internal_tasks WHERE code = 'portal_access' AND assignment_id = $1", [rec.body.record.id]);
    expect(acct[0].status).toBe('pending');
    expect(acct[0].note).toMatch(/Waiting on/);
    // The account item follows its task.
    expect(rec.body.induction.items.find((i) => i.code === 'IND_OUTLOOK_ACTIVE').progress).toBe('verified');

    // Edit the induction pack, then restore the defaults.
    const cc = rec.body.induction.items.find((i) => i.code === 'IND_CODE_OF_CONDUCT');
    await agent.post(`${base}/induction/items/${cc.id}/remove`).send({ reason: 'signed at interview' });
    const restored = await agent.post(`${base}/induction/restore-defaults`);
    expect(restored.body.pack.items.find((i) => i.code === 'IND_CODE_OF_CONDUCT').status).toBe('included');
    expect((await agent.get(`${base}/induction/items/${cc.id}/preview`)).status).toBe(200);

    // Email 3 → Outlook draft with the induction ZIP.
    const createDraft = stubOutlook();
    const drafted = await agent.post(`${base}/induction/email/draft`);
    expect(drafted.status).toBe(201);
    expect(drafted.body.pack.email.subject).toBe('Opal Therapy Internal Induction Pack');
    expect(drafted.body.pack.email.body).toContain('Hi Bob,');
    expect(drafted.body.pack.email.body).toMatch(/within seven days, by \d{2}\/\d{2}\/\d{4}\./);
    expect(createDraft.mock.calls[0][0].attachmentName).toBe('Opal Therapy Test - Bob Brown - Internal Induction Pack.zip');
    expect(drafted.body.pack.zip.manifest.map((m) => m.title)).toEqual(expect.arrayContaining(['Outlook setup instructions', 'Opal Portal setup instructions', 'Privacy and Confidentiality Agreement', 'Opal Therapy Code of Conduct Agreement']));
    // The record still holds Phase 2's own ZIP summary separately.
    expect(drafted.body.pack.phase).toBe('induction');

    const sent = await agent.post(`${base}/induction/mark-sent`);
    expect(sent.status).toBe(200);
    rec = await agent.get(base);
    expect(rec.body.record.status).not.toBe('completed');
    expect(rec.body.journey.stages[2].summary).toMatch(/^Internal Induction Sent — due \d{2}\/\d{2}\/\d{4}\./);
    expect(rec.body.journey.summary.induction.label).toMatch(/^Sent — \d+ of \d+ complete/);
    expect(rec.body.journey.next.actor).toBe('employee');

    // Signed agreements come back; the portal recognises and completes them. Training and accounts follow their tasks.
    stubModel([], [{ documentIndex: 7, kind: 'privacy_agreement', confidence: 'high', signed: 'yes' }, { documentIndex: 8, kind: 'code_of_conduct', confidence: 'high', signed: 'yes' }]);
    const ret = await agent.post(`${base}/returns`).send({ files: [
      { fileName: 'privacy signed.txt', ...text('PRIVACY AND CONFIDENTIALITY AGREEMENT signed Bob Brown') },
      { fileName: 'Opal Therapy Code of Conduct Agreement signed.txt', ...text('OPAL THERAPY CODE OF CONDUCT AGREEMENT signed Bob Brown') },
    ] });
    expect(ret.status).toBe(201);
    rec = await agent.get(base);
    expect(rec.body.induction.items.find((i) => i.code === 'IND_PRIVACY_AGREEMENT').progress).toBe('verified');
    expect(rec.body.induction.items.find((i) => i.code === 'IND_CODE_OF_CONDUCT').progress).toBe('verified');
    expect(rec.body.record.status).not.toBe('completed'); // training + handbook + policy acks still open

    // Remaining required items: policy acknowledgements (auto on return), training (task), handbook is optional.
    const open = rec.body.induction.items.filter((i) => i.status === 'included' && i.required && i.progress !== 'verified' && i.progress !== 'sent' && i.progress !== 'n/a');
    for (const i of open.filter((x) => x.itemKind === 'document')) await agent.post(`${base}/induction/items/${i.id}/remove`).send({ reason: 'covered in person' }).catch(() => {});
    // The portal created the whole Internal Setup checklist when it activated
    // the person, and the record closes only when every task on it is done —
    // so the remaining manual ones (payroll, systems, equipment) are ticked
    // here before the walkthrough, exactly as an admin would.
    const internal = rec.body.internalTasks || rec.body.tasks || [];
    for (const t of internal.filter((x) => ['pending', 'in_progress'].includes(x.status) && !x.automation && x.code !== 'induction_walkthrough')) {
      const done = await agent.post(`${base}/tasks/${t.code}/complete`).send({ note: 'done in test' });
      expect([200, 201]).toContain(done.status);
    }
    await agent.post(`${base}/tasks/induction_walkthrough/complete`);
    rec = await agent.get(base);
    // Everything else done: still not active until the Owner presses Activate.
    expect(rec.body.record.status).not.toBe('activated');
    const activated = await agent.post(`${base}/tasks/portal_access/run`);
    expect(activated.status).toBe(200);
    rec = await agent.get(base);
    expect(rec.body.record.status).toBe('completed');
    expect(rec.body.journey.stage.key).toBe('complete');
    expect(rec.body.journey.summary.induction.label).toBe('Complete');
    expect(rec.body.journey.summary.employee).toBe('Active — ready for commencement');
    const { rows: u } = await db.pool.query('SELECT role, activated_from_onboarding_at FROM users WHERE id = $1', [rec.body.record.userId]);
    expect(u[0].role).toBe('admin');
    expect(u[0].activated_from_onboarding_at).toBeTruthy();
    const { rows: audit } = await db.pool.query("SELECT action FROM audit_logs WHERE action IN ('onboarding.payroll_setup_approved', 'onboarding.induction_email_drafted', 'onboarding.induction_marked_sent', 'onboarding.onboarding_completed')");
    expect(audit.map((a) => a.action).sort()).toEqual(['onboarding.induction_email_drafted', 'onboarding.induction_marked_sent', 'onboarding.onboarding_completed', 'onboarding.payroll_setup_approved']);
  });
});

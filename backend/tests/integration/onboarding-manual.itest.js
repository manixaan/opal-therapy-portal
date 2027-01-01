'use strict';

/**
 * MANUAL ONBOARDING — against a real database.
 *
 * The rule under test: a person whose paperwork was handled outside the portal
 * gets an account that nobody can use, and no invitation of any kind, until the
 * Owner approves it in Users & Roles. Then what was supplied on paper is
 * already ticked off, and later uploads appear in the starter's onboarding.
 */

const http = require('http');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');

jest.setTimeout(60000);
const PASSWORD = 'ReturnPass1';

function buildApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/onboarding', bodyParser.json({ limit: '16mb' }));
  app.use(bodyParser.json({ limit: '10mb' }));
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  for (const r of ['auth', 'app-routes', 'onboarding-employee-routes', 'onboarding-workflow-routes', 'onboarding-journey-routes', 'onboarding-pack-routes', 'onboarding-returns-routes', 'onboarding-assignment-routes', 'onboarding-routes', 'profile-routes']) {
    app.use('/', require(`../../${r}`));
  }
  return app;
}

let app; let server; let org;
let ipCounter = 0;
const nextIp = () => `10.7.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

async function agentFor({ permissions, ...overrides } = {}) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, organisation_id: org.id, ...overrides });
  if (permissions) await db.pool.query('UPDATE users SET permissions = $2 WHERE id = $1', [user.id, JSON.stringify(permissions)]);
  const agent = request.agent(server);
  const res = await agent.post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}

/** The pack's own forms, built with the real field names and labels; read by fixed rules, no model. */
const forms = require('../fixtures/onboarding-forms');
const pdf = (buffer) => ({ fileMime: 'application/pdf', fileData: buffer.toString('base64') });
/** A complete contract on the offer's terms (full-time, $92,000, 38 hours, 2 November 2026). */
const CONTRACT_ON_OFFER = { ...forms.CONTRACT_COMPLETE, employment_type: 'Full-time', annual_salary_aud: '92,000.00', commencement_date: '2 November 2026' };
/** The details form agreeing with the offer (title and start date). */
const NED_ON_OFFER = { values: { ...forms.NED_COMPLETE.values, p2_role_position_title: 'Occupational Therapist', p2_employment_start_date: '02/11/2026' }, ticks: forms.NED_COMPLETE.ticks };

const OT = {
  name: 'Jane Doe', personalEmail: 'jane.doe@example.com', position: 'Occupational Therapist',
  roleCategory: 'occupational_therapist', employmentType: 'full_time', proposedRole: 'therapist', isTreatingTherapist: true,
  mobileCommunityRole: true, usesOwnVehicle: true, childRelatedWork: 'yes', ndisRiskAssessedRole: 'yes',
  startDate: '2026-11-02', payBasis: 'annual', payRate: 92000, hoursPerWeek: 38,
};

const text = (s) => ({ fileMime: 'text/plain', fileData: Buffer.from(s.padEnd(60, ' ')).toString('base64') });


const ALL = ['onboarding.view', 'onboarding.assign', 'onboarding.review', 'onboarding.verify', 'onboarding.payroll', 'onboarding.sensitive_identity', 'onboarding.activate'];
const MANUAL = { ...OT, entryMode: 'manual' };
const count = async (sql, params = []) => (await db.pool.query(sql, params)).rows[0].n;
const invites = () => count('SELECT COUNT(*)::int AS n FROM user_invites');
const starter = async () => (await db.pool.query('SELECT * FROM users WHERE email = $1', [OT.personalEmail])).rows[0];

async function start(agent, over = {}) {
  const res = await agent.post('/api/onboarding/journey/records').send({ ...MANUAL, ...over });
  expect(res.status).toBe(201);
  return { id: res.body.record.id, base: `/api/onboarding/journey/records/${res.body.record.id}`, body: res.body };
}
async function publishAllDocuments() {
  const odb = require('../../onboarding-db');
  for (const doc of await odb.listDocuments(org.id)) {
    const version = await odb.createDocumentVersion(doc.id, {
      title: doc.title, body: `${doc.title}\n\nContent supplied for testing.`,
      effectiveDate: '2026-08-01', changeNote: 'Initial content',
    });
    if (version) await odb.publishDocumentVersion(doc.id, version.id, null);
  }
  for (const pkg of await odb.listPackages(org.id, { kind: 'package' })) {
    const fresh = await odb.getPackage(org.id, pkg.id);
    await odb.publishPackage(org.id, fresh, null, 'Pin published policy versions');
  }
}

const ownerAgent = () => agentFor({ role: 'owner', email: 'owner@example.com' });
const codes = (rows) => rows.map((r) => r.code);

beforeAll(() => {
  process.env.ONBOARDING_ENCRYPTION_KEY = 'ce'.repeat(32);
  process.env.APP_BASE_URL = 'https://portal.test.invalid';
  process.env.AWS_REGION = 'ap-southeast-2';
  process.env.BEDROCK_MODEL_ID = 'au.anthropic.test-profile-synthetic';
  app = buildApp();
  server = http.createServer(app);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(async () => {
  delete process.env.AWS_REGION; delete process.env.BEDROCK_MODEL_ID;
  await new Promise((resolve) => server.close(resolve)); await closePool();
});
beforeEach(async () => {
  await truncateAll();
  require('../../onboarding-employee-routes')._resetInviteRateLimit();
  require('../../auth')._resetLoginRateLimit();
  org = await seedOrganisation('Opal Therapy Test');
  await require('../../onboarding-seed').seedOnboarding({ organisationId: org.id });
  await require('./onboarding-fixtures').configurePackDefaults(org.id);
  await publishAllDocuments();
  jest.restoreAllMocks();
});



test('starting creates an unusable account, the document list and no invitation', async () => {
  const { agent } = await ownerAgent();
  const { base, body } = await start(agent);
  expect(body.manual).toMatchObject({ held: true, received: 0, complete: 0 });
  expect(body.route).toBe('portal');
  expect(body.journey.stage.key).toBe('documentation');
  expect(body.journey.next.action).toBe('upload_returns');
  expect(codes(body.manual.missing)).toEqual(expect.arrayContaining(['PACK_CONTRACT', 'PACK_NEW_EMPLOYEE_DETAILS', 'PACK_SUPER_CHOICE', 'REQ_AHPRA', 'REQ_NDIS_SCREENING', 'REQ_WWCC']));

  expect(await starter()).toMatchObject({ role: 'pre_employee', is_active: false, password_hash: null });
  expect(await invites()).toBe(0);
  const { rows: [a] } = await db.pool.query('SELECT entry_mode, released_at, invite_approved_at FROM onboarding_assignments');
  expect(a).toEqual({ entry_mode: 'manual', released_at: null, invite_approved_at: null });

  const board = await agent.get('/api/onboarding/journey/board');
  expect(board.body.records[0]).toMatchObject({ entryMode: 'manual', next: { action: 'upload_returns' } });
  expect((await agent.get(base)).status).toBe(200);
});

test('the list follows the role and employment type', async () => {
  const { agent } = await ownerAgent();
  const clinical = await start(agent);
  const admin = await start(agent, { name: 'Sam Desk', personalEmail: 'sam@example.com', roleCategory: 'administration', position: 'Administrator', proposedRole: 'admin', isTreatingTherapist: false, mobileCommunityRole: false, usesOwnVehicle: false, childRelatedWork: 'no', ndisRiskAssessedRole: 'no', employmentType: 'casual', payBasis: 'hourly', payRate: 40 });
  expect(codes(clinical.body.manual.missing)).toContain('REQ_AHPRA');
  // Not required of an administrator: listed only as "if it applies".
  expect(codes(admin.body.manual.missing)).not.toContain('REQ_AHPRA');
  expect(codes(admin.body.manual.missing)).toContain('PACK_CONTRACT');
  const titles = (b) => b.pack.items.filter((i) => i.status === 'included').map((i) => i.code).sort();
  expect(titles(admin.body)).not.toEqual(titles(clinical.body));
});

test('while on hold nothing can let the person in', async () => {
  const { agent } = await ownerAgent();
  const { id, base } = await start(agent);
  const u = await starter();
  const held = [
    ['post', `${base}/release`], ['post', `/api/onboarding/assignments/${id}/release`],
    ['post', `/api/onboarding/assignments/${id}/account`], ['post', `/api/onboarding/assignments/${id}/account/reissue-password`],
    ['post', `/api/onboarding/assignments/${id}/account/invite`],
    ['patch', `/api/admin/users/${u.id}/role`], ['patch', `/api/admin/users/${u.id}/suspend`],
    ['patch', `/api/admin/users/${u.id}/deactivate`], ['patch', `/api/admin/users/${u.id}/activate`],
  ];
  for (const [verb, url] of held) {
    const res = await agent[verb](url).send({ role: 'therapist', reason: 'x' });
    expect([url, res.status, res.body.code]).toEqual([url, 409, 'invite_on_hold']);
  }
  expect((await agent.post(`/api/onboarding/assignments/${id}/resend-invite`).send({})).status).toBeGreaterThanOrEqual(400);
  expect((await agent.post(`/api/onboarding/assignments/${id}/activate`).send({})).status).toBeGreaterThanOrEqual(400);

  await request(server).post('/api/auth/forgot-password').set('X-Forwarded-For', nextIp()).send({ email: OT.personalEmail });
  const after = await starter();
  expect(after).toMatchObject({ is_active: false, password_hash: null, role: 'pre_employee' });
  expect(after.password_reset_token || null).toBeNull();
  expect(await invites()).toBe(0);
});

test('uploads are read, sorted and counted; an unknown file is listed, not lost', async () => {
  const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com', permissions: ALL });
  const { base } = await start(agent);
  const up = await agent.post(`${base}/returns`).send({ files: [
    { fileName: '01 - Contract of Employment.pdf', ...pdf(await forms.buildContractPdf(CONTRACT_ON_OFFER, { signature: 'Jane Marie Doe' })) },
    { fileName: '04 - New Employee Details.pdf', ...pdf(await forms.buildEmployeeDetailsPdf(NED_ON_OFFER)) },
    { fileName: 'passport.txt', ...text('hello') },
    { fileName: 'degree.txt', ...text('hello again') },
    { fileName: 'zzqqx.txt', ...text('nothing to go on') },
  ] });
  expect(up.status).toBe(201);
  const m = (await agent.get(base)).body.manual;
  expect(m.unplaced).toBe(1);
  expect(codes(m.missing)).not.toContain('PACK_CONTRACT');
  // A passport known only by its file name is never vouched for by the portal.
  expect(codes(m.toCheck)).toContain('REQ_IDENTITY');
  expect(codes(m.toCheck)).toContain('REQ_QUALIFICATION');
  expect(m.ready).toBe(false);
  expect(await invites()).toBe(0);
});

test('only the owner approves; anything outstanding needs a second yes; one press sends one invitation', async () => {
  const { agent } = await ownerAgent();
  await start(agent);
  const u = await starter();
  const url = `/api/admin/people/${u.id}/approve-invite`;

  const { agent: admin } = await agentFor({ role: 'admin', email: 'admin@example.com', permissions: ALL });
  expect((await admin.post(url).send({ confirmOutstanding: true })).status).toBe(403);
  expect((await request(server).post(url).send({})).status).toBe(401);
  const elsewhere = await seedOrganisation('Elsewhere');
  const { agent: stranger } = await agentFor({ role: 'owner', email: 'other@example.com', organisation_id: elsewhere.id });
  expect((await stranger.post(url).send({ confirmOutstanding: true })).status).toBe(404);

  const row = (await agent.get('/api/admin/people')).body.people.find((p) => p.id === u.id);
  expect(row.inviteHold).toMatchObject({ ready: false, role: 'therapist' });
  expect(row.inviteHold.missing.length).toBeGreaterThan(5);

  const first = await agent.post(url).send({});
  expect(first.status).toBe(409);
  expect(first.body.code).toBe('documents_outstanding');
  expect(await invites()).toBe(0);

  const both = await Promise.all([agent.post(url).send({ confirmOutstanding: true }), agent.post(url).send({ confirmOutstanding: true })]);
  expect(both.map((r) => r.status).filter((s) => s === 201)).toHaveLength(1);
  expect(await invites()).toBe(1);
  const { rows: [a] } = await db.pool.query('SELECT status, released_at, invite_approved_at, invite_approved_by FROM onboarding_assignments');
  expect(a.status).toBe('invite_sent');
  expect(a.released_at && a.invite_approved_at).toBeTruthy();
  expect(await count(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE action LIKE '%manual_invitation_approved'`)).toBe(1);
  expect((await agent.get('/api/admin/people')).body.people.find((p) => p.id === u.id).inviteHold).toBeNull();
});

test('after approval: paper is ticked off, later uploads appear, only for them, and a rejection takes it back', async () => {
  const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com', permissions: ALL });
  const { base } = await start(agent);
  await agent.post(`${base}/returns`).send({ files: [
    { fileName: '01 - Contract of Employment.pdf', ...pdf(await forms.buildContractPdf(CONTRACT_ON_OFFER, { signature: 'Jane Marie Doe' })) },
    { fileName: '04 - New Employee Details.pdf', ...pdf(await forms.buildEmployeeDetailsPdf(NED_ON_OFFER)) },
    { fileName: 'zzqqx.txt', ...text('nothing to go on') },
  ] });
  const u = await starter();
  const ok = await agent.post(`/api/admin/people/${u.id}/approve-invite`).send({ confirmOutstanding: true });
  expect(ok.status).toBe(201);
  const reqStatus = async (code) => (await db.pool.query('SELECT status FROM onboarding_requirements WHERE template_code = $1', [code])).rows[0].status;
  expect(await reqStatus('REQ_CONTRACT')).toBe('complete');
  expect(await reqStatus('REQ_PERSONAL_DETAILS')).toBe('complete');
  expect(await reqStatus('REQ_AHPRA')).toBe('not_started');

  // The starter accepts the invitation and signs in.
  const token = (await db.pool.query('SELECT invite_token FROM user_invites')).rows[0].invite_token;
  const jane = request.agent(server);
  const accept = await jane.post('/api/onboarding-invite/accept').set('X-Forwarded-For', nextIp()).send({ token, password: 'JanePass123!', name: 'Jane Doe' });
  expect(accept.status).toBe(200);
  let me = await jane.get('/api/onboarding/me');
  expect(me.body.documentsOnFile).toHaveLength(2);            // the unplaced file is not shown

  // Something new from the owner appears in their onboarding.
  await agent.post(`${base}/returns`).send({ files: [{ fileName: 'wwcc.txt', ...text('WORKING WITH CHILDREN CHECK') }] });
  me = await jane.get('/api/onboarding/me');
  expect(me.body.documentsOnFile).toHaveLength(3);
  expect(await reqStatus('REQ_WWCC')).toBe('awaiting_verification');
  const mine = me.body.documentsOnFile[0];
  const file = await jane.get(mine.url);
  expect(file.status).toBe(200);
  expect(file.headers['cache-control']).toContain('no-store');

  const { rows: [loose] } = await db.pool.query(`SELECT id FROM onboarding_returned_documents WHERE pack_item_id IS NULL`);
  expect((await jane.get(`/api/onboarding/me/files/${loose.id}`)).status).toBe(404);
  const { agent: other } = await agentFor({ role: 'therapist', email: 'other@example.com' });
  expect((await other.get(mine.url)).status).toBe(404);
  expect((await request(server).get(mine.url)).status).toBe(401);

  // Taken back: the starter is asked for it again.
  const item = (await db.pool.query(`SELECT id FROM onboarding_pack_items WHERE code = 'REQ_WWCC'`)).rows[0];
  expect((await agent.post(`${base}/pack/items/${item.id}/reject`).send({ reason: 'Wrong person' })).status).toBe(200);
  expect(await reqStatus('REQ_WWCC')).toBe('not_started');
});

test('an open team invitation is refused up front, cancelling closes the hold, and a guided start is unchanged', async () => {
  const { agent, user } = await ownerAgent();
  await db.pool.query(`INSERT INTO user_invites (organisation_id, email, role, invited_by_user_id, invite_token, expires_at) VALUES ($1, $2, 'therapist', $3, 'tok-team', NOW() + INTERVAL '7 days')`, [org.id, OT.personalEmail, user.id]);
  const refused = await agent.post('/api/onboarding/journey/records').send(MANUAL);
  expect([refused.status, refused.body.code]).toEqual([409, 'invite_open']);
  await db.pool.query('DELETE FROM user_invites');
  expect((await agent.post('/api/onboarding/journey/records').send({ ...OT, entryMode: 'other' })).status).toBe(400);

  const { id } = await start(agent);
  const u = await starter();
  expect((await agent.post(`/api/onboarding/assignments/${id}/cancel`).send({ reason: 'Changed plans' })).status).toBe(200);
  expect((await agent.post(`/api/admin/people/${u.id}/approve-invite`).send({ confirmOutstanding: true })).status).toBe(404);

  const guided = await agent.post('/api/onboarding/journey/records').send({ ...OT, personalEmail: 'guided@example.com' });
  expect(guided.status).toBe(201);
  expect(guided.body.manual).toBeNull();
  expect(guided.body.record.status).toBe('created');
});

describe('uploads are stored at once and read in the background', () => {
  const returnsRoutes = require('../../onboarding-returns-routes');
  const { readingQueue } = returnsRoutes._internals;
  const documentReader = require('../../onboarding-document-reader');
  const docsOf = (id) => db.pool.query("SELECT * FROM onboarding_returned_documents WHERE assignment_id = $1 AND status = 'active' ORDER BY uploaded_at, id", [id]).then((r) => r.rows);
  const send = (agent, base, files) => agent.post(`${base}/returns`).send({ background: true, files });
  afterEach(async () => { jest.restoreAllMocks(); await readingQueue.idle(); });

  test('the upload answers while reading is still going, each file is read once, and nothing is ticked off unread', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com' });
    const id = (await start(agent)).body.record.id;
    const base = `/api/onboarding/journey/records/${id}`;
    let release; const gate = new Promise((r) => { release = r; });
    const real = documentReader.readDocument;
    const spy = jest.spyOn(documentReader, 'readDocument').mockImplementation(async (a) => { await gate; return real(a); });

    const up = await send(agent, base, [{ fileName: 'Police check.txt', ...text('NATIONAL POLICE CHECK no disclosable outcome') }]);
    expect(up.status).toBe(202);
    expect(up.body.stored).toHaveLength(1);
    // A second one goes in while the first is being read.
    expect((await send(agent, base, [{ fileName: 'First aid.txt', ...text('FIRST AID certificate') }])).status).toBe(202);

    const during = (await agent.get(`${base}/returns/status`)).body;
    expect(during.reading).toBe(2);
    const { rows: early } = await db.pool.query("SELECT COUNT(*)::int AS n FROM onboarding_pack_items WHERE assignment_id = $1 AND verification_status = 'verified'", [id]);
    expect(early[0].n).toBe(0);
    expect((await agent.get(base)).body.returnedDocuments.every((d) => d.reading)).toBe(true);

    release(); await readingQueue.idle();
    const after = (await agent.get(`${base}/returns/status`)).body;
    expect(after.reading).toBe(0);
    expect(after.documents.every((d) => d.placedAs)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);

    // Adding a third reads the third only.
    await send(agent, base, [{ fileName: 'CPR.txt', ...text('CPR certificate') }]);
    await readingQueue.idle();
    expect(spy).toHaveBeenCalledTimes(3);
  });

  test('a certificate whose details cannot be read is placed by its heading, for a person to check; a passing mention places nothing', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com' });
    const id = (await start(agent)).body.record.id;
    const base = `/api/onboarding/journey/records/${id}`;
    await send(agent, base, [
      { fileName: 'IMG_1.txt', ...text('FIRST AID HLTAID011 awarded to the holder') },
      { fileName: 'IMG_2.txt', ...text(`Curriculum vitae. ${'Worked in community rehabilitation for many years. '.repeat(5)} Holds first aid.`) },
    ]);
    await readingQueue.idle();
    const items = (await agent.get(base)).body.pack.items;
    const [card, cv] = await docsOf(id);
    const slot = items.find((i) => i.code === 'PACK_FIRST_AID');
    expect(card.pack_item_id).toBe(slot.id);
    expect(slot.verificationStatus).not.toBe('verified');
    expect(cv.pack_item_id).toBeNull();
  });

  test('a file put against a document stays there whatever its name says, and only on this record', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com' });
    const id = (await start(agent)).body.record.id;
    const other = (await start(agent, { personalEmail: 'other@example.com', name: 'Other Person' })).body.record.id;
    const base = `/api/onboarding/journey/records/${id}`;
    const item = async (rec, code) => (await db.pool.query('SELECT * FROM onboarding_pack_items WHERE assignment_id = $1 AND code = $2', [rec, code])).rows[0];
    const identity = await item(id, 'REQ_IDENTITY');
    await send(agent, base, [{ fileName: 'drivers licence.txt', ...text('a licence'), packItemId: identity.id }]);
    await readingQueue.idle();
    expect((await docsOf(id))[0].pack_item_id).toBe(identity.id);
    const foreign = await item(other, 'REQ_IDENTITY');
    await send(agent, base, [{ fileName: 'mystery.txt', ...text('zzz'), packItemId: foreign.id }]);
    await readingQueue.idle();
    expect((await docsOf(id)).some((d) => d.pack_item_id === foreign.id)).toBe(false);
  });

  test('unread documents are picked up again after a restart, and one that cannot be read is not tried forever', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com' });
    const id = (await start(agent)).body.record.id;
    const base = `/api/onboarding/journey/records/${id}`;
    await send(agent, base, [{ fileName: 'Police check.txt', ...text('NATIONAL POLICE CHECK') }]);
    await readingQueue.idle();
    // As a restart leaves it: unread, nothing queued.
    await db.pool.query("UPDATE onboarding_returned_documents SET text_status = 'pending', check_result = NULL WHERE assignment_id = $1", [id]);
    await agent.get(`${base}/returns/status`); await readingQueue.idle();
    expect((await agent.get(`${base}/returns/status`)).body.reading).toBe(0);
    // It took the server down twice.
    await db.pool.query(`UPDATE onboarding_returned_documents SET text_status = 'pending', check_result = '{"status":"unchecked","reading":true,"attempts":2,"fields":[],"issues":[]}' WHERE assignment_id = $1`, [id]);
    const spy = jest.spyOn(documentReader, 'readDocument');
    await agent.get(`${base}/returns/status`); await readingQueue.idle();
    expect(spy).not.toHaveBeenCalled();
    expect((await docsOf(id))[0]).toMatchObject({ text_status: 'failed', check_result: { status: 'unreadable' } });
    // Someone without onboarding access learns nothing.
    const { agent: outsider } = await agentFor({ role: 'therapist', email: 'therapist@example.com' });
    expect((await outsider.get(`${base}/returns/status`)).status).toBe(403);
  });

  test('one document can be read again: what was misread goes, what a person settled stays, the others are left alone', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com' });
    const id = (await start(agent)).body.record.id;
    const base = `/api/onboarding/journey/records/${id}`;
    await send(agent, base, [{ fileName: 'wwcc.txt', ...text('Working with Children Check') }, { fileName: 'Police check.txt', ...text('NATIONAL POLICE CHECK') }]);
    await readingQueue.idle();
    const docs = await docsOf(id); const wwcc = docs.find((d) => /wwcc/i.test(d.file_name));
    const says = (pairs) => ({ text: { source: 'ocr', confidence: 90 }, reading: { kind: 'wwcc', signed: 'unknown', candidates: pairs.map(([key, value]) => ({ key, value, confidence: 'medium', page: null })), check: { status: 'ok', method: 'ocr', kind: 'wwcc', fields: [], issues: [] } } });
    const spy = jest.spyOn(documentReader, 'readDocument');
    const again = async (pairs) => { spy.mockResolvedValueOnce(says(pairs)); const r = await agent.post(`${base}/returns/${wwcc.id}/reread`).send({}); expect(r.status).toBe(202); await readingQueue.idle(); };
    const proposed = async () => Object.fromEntries((await db.pool.query('SELECT field_key, value_text FROM onboarding_extracted_fields WHERE assignment_id = $1', [id])).rows.map((r) => [r.field_key, r.value_text]));
    await again([['wwcc_number', '9999999'], ['wwcc_expiry', '2020-01-01'], ['surname', 'Misread']]);
    expect(await proposed()).toMatchObject({ wwcc_number: '9999999' });
    expect(Object.keys(await proposed())).toContain('surname'); // disagrees with the offer: a question for the Owner
    const field = (await db.pool.query("SELECT id FROM onboarding_extracted_fields WHERE assignment_id = $1 AND field_key = 'wwcc_expiry'", [id])).rows[0];
    expect((await agent.post(`${base}/fields/${field.id}/resolve`).send({ decision: 'correct', value: '2029-07-01' })).status).toBe(200);
    spy.mockClear();
    await again([['wwcc_number', '1234567']]);
    expect(spy).toHaveBeenCalledTimes(1);
    const now = await proposed();
    expect(now).toMatchObject({ wwcc_number: '1234567', wwcc_expiry: '2029-07-01' });
    expect(Object.keys(now)).not.toContain('surname'); // the question goes with the misreading that raised it
    expect(await count("SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'onboarding.returned_document_reread'")).toBe(2);
    // On the record by the portal's own doing: a better reading replaces it there too.
    await db.pool.query("UPDATE onboarding_extracted_fields SET status = 'applied', resolution = 'auto' WHERE assignment_id = $1 AND field_key = 'wwcc_number'", [id]);
    await again([['wwcc_number', '7654321']]);
    expect(await proposed()).toMatchObject({ wwcc_number: '7654321', wwcc_expiry: '2029-07-01' });
    // Guarded, and only for this record's own documents.
    const other = (await start(agent, { name: 'Sam Other', personalEmail: 'sam.other@example.com' })).body.record.id;
    expect((await agent.post(`/api/onboarding/journey/records/${other}/returns/${wwcc.id}/reread`).send({})).status).toBe(404);
    const { agent: outsider } = await agentFor({ role: 'therapist', email: 'therapist@example.com' });
    expect((await outsider.post(`${base}/returns/${wwcc.id}/reread`).send({})).status).toBe(403);
    spy.mockRestore();
  });

  test('a member number typed in from the page is saved when the key was stored with a line break after it', async () => {
    const { agent } = await ownerAgent();
    const { id, base } = await start(agent);
    await send(agent, base, [{ fileName: 'Superannuation Form.txt', ...text('Superannuation form') }]);
    await readingQueue.idle();
    const doc = (await docsOf(id))[0];
    const add = () => agent.post(`${base}/returns/${doc.id}/reading/fields`).send({ key: 'super_member_number', value: '10000001' });
    const key = process.env.ONBOARDING_ENCRYPTION_KEY;
    try {
      process.env.ONBOARDING_ENCRYPTION_KEY = `${key.slice(1)}`;
      expect((await add()).status).toBe(503);
      process.env.ONBOARDING_ENCRYPTION_KEY = `${key}\n`;
      const res = await add();
      expect(res.status).toBe(200);
      expect(res.body.reading.fields.find((f) => f.key === 'super_member_number')).toMatchObject({ onRecord: '10000001', settledBy: 'practice' });
    } finally { process.env.ONBOARDING_ENCRYPTION_KEY = key; }
    const row = (await db.pool.query("SELECT value_text, value_encrypted FROM onboarding_extracted_fields WHERE assignment_id = $1 AND field_key = 'super_member_number'", [id])).rows[0];
    expect(row.value_text).toBeNull(); expect(row.value_encrypted).not.toContain('10000001');
  });

  test('"Not provided" comes off the profile too, from either list, and later documents do not put it back', async () => {
    const { agent } = await ownerAgent();
    const { id, base } = await start(agent);
    const userId = (await starter()).id;
    await send(agent, base, [{ fileName: 'wwcc.txt', ...text('Working with Children Check') }]);
    await readingQueue.idle();
    const doc = (await docsOf(id))[0];
    const spy = jest.spyOn(documentReader, 'readDocument');
    const check = { status: 'attention', method: 'text', fields: [], issues: [{ code: 'missing', message: 'WWCC number could not be read from the document' }] };
    const reads = async (pairs) => {
      spy.mockResolvedValueOnce({ text: { source: 'text_layer' }, reading: { kind: 'wwcc', signed: 'unknown', candidates: pairs.map(([key, value]) => ({ key, value, confidence: 'high', page: null })), check } });
      expect((await agent.post(`${base}/returns/${doc.id}/reread`).send({})).status).toBe(202); await readingQueue.idle();
    };
    const middle = async () => ((await db.pool.query('SELECT middle_name FROM employee_personal_details WHERE user_id = $1', [userId])).rows[0] || {}).middle_name;
    const expiry = async () => (await db.pool.query("SELECT expiry_date FROM credentials WHERE user_id = $1 AND credential_type = 'wwcc'", [userId])).rows[0].expiry_date;
    const mark = (key, notProvided = true) => agent.post(`${base}/returns/${doc.id}/reading/not-provided`).send({ key, notProvided });

    await reads([['middle_name', 'Quinn'], ['wwcc_expiry', '2029-07-01']]);
    expect(await middle()).toBe('Quinn'); expect(await expiry()).not.toBeNull();
    expect((await mark('middle_name')).status).toBe(200);
    expect(await middle()).toBeNull();
    const field = (await db.pool.query("SELECT id FROM onboarding_extracted_fields WHERE assignment_id = $1 AND field_key = 'wwcc_expiry'", [id])).rows[0];
    expect((await agent.post(`${base}/fields/${field.id}/resolve`).send({ decision: 'reject' })).status).toBe(200);
    expect(await expiry()).toBeNull();

    // The blank it was flagged for is settled, so it waits for a person to look at it — never ticked off on its own.
    expect((await mark('wwcc_number')).body.reading.document.issues).toEqual([]);
    const item = (await db.pool.query('SELECT verification_status, attention_reason FROM onboarding_pack_items WHERE returned_document_id = $1', [doc.id])).rows[0];
    expect(item.verification_status).not.toBe('verified'); expect(item.attention_reason || '').not.toMatch(/Blank fields/);

    await reads([['middle_name', 'Quincy'], ['wwcc_expiry', '2031-07-01']]);
    expect(await middle()).toBeNull(); expect(await expiry()).toBeNull();
    expect((await mark('middle_name', false)).status).toBe(200);
    expect(await middle()).toBe('Quincy');
    expect(await count("SELECT COUNT(*)::int AS n FROM audit_logs WHERE action IN ('onboarding.field_marked_not_provided', 'onboarding.field_not_provided_undone')")).toBe(3);

    // Every detail the portal keeps can be taken back off a profile.
    const assignment = await require('../../onboarding-db').getAssignment(org.id, id);
    for (const key of Object.keys(require('../../onboarding-extraction').FIELDS)) await require('../../onboarding-profile-sync').clearFromProfile(assignment, key);
    spy.mockRestore();
  });

  test('not applicable needs no reason, but stays the Owner\'s and never sets aside a clinician\'s register check', async () => {
    const { agent } = await agentFor({ role: 'owner', email: 'owner@example.com' });
    const id = (await start(agent)).body.record.id;
    const base = `/api/onboarding/journey/records/${id}`;
    const items = (await agent.get(base)).body.pack.items;
    const by = (code) => items.find((i) => i.code === code);
    expect(by('REQ_VEHICLE').canSetAside).toBe(true);
    expect(by('REQ_NDIS_SCREENING').canSetAside).toBe(false);
    const { agent: reviewer } = await agentFor({ role: 'admin', email: 'rev@example.com', permissions: ALL });
    expect((await reviewer.post(`${base}/pack/items/${by('REQ_VEHICLE').id}/not-applicable`).send({})).status).toBe(403);
    expect((await agent.post(`${base}/pack/items/${by('REQ_NDIS_SCREENING').id}/not-applicable`).send({})).status).toBe(409);
    // Several pressed one after another, without waiting.
    const three = ['REQ_VEHICLE', 'REQ_PII'].filter(by).map((c) => agent.post(`${base}/pack/items/${by(c).id}/not-applicable`).send({}));
    for (const r of await Promise.all(three)) expect(r.status).toBe(200);
    expect(await count("SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'onboarding.pack_item_not_applicable'")).toBe(three.length);
  });
});

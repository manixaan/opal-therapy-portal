'use strict';

/**
 * The super member number at rest (migration 141): saved encrypted, merged
 * without blanking, shown masked, released in full only to the payroll export,
 * and the older plain values moved across without ever being at risk.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const odb = require('../../onboarding-db');
const crypt = require('../../onboarding-crypto');
const { backfillSuperMemberNumbers } = require('../../onboarding-super-backfill');

jest.setTimeout(60000);
const KEYS = ['ONBOARDING_ENCRYPTION_KEY', 'TOKEN_ENCRYPTION_KEY', 'NODE_ENV'];
const env = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const restoreEnv = () => { for (const k of KEYS) if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; };

let org; let user;
beforeEach(async () => {
  restoreEnv(); process.env.ONBOARDING_ENCRYPTION_KEY = 'cd'.repeat(32);
  await truncateAll();
  org = await seedOrganisation('Opal Test');
  user = await seedUser({ organisation_id: org.id, role: 'pre_employee' });
});
afterEach(() => { jest.restoreAllMocks(); restoreEnv(); });
afterAll(closePool);

const row = async (id = user.id) => (await db.pool.query('SELECT super_member_number AS plain, super_member_number_encrypted AS enc, super_member_number_masked AS masked, super_fund_name AS fund FROM payroll_profiles WHERE user_id = $1', [id])).rows[0];
const save = (data, id = user.id) => odb.savePayrollSuper(id, org.id, { superChoiceType: 'apra_fund', superFundName: 'Sample Super', ...data }, null);
/** A row as the version before migration 141 left it. */
const legacy = async (value, id = user.id) => { await save({}, id); await db.pool.query('UPDATE payroll_profiles SET super_member_number = $2 WHERE user_id = $1', [id, value]); };
const exported = async (id = user.id) => (await odb.decryptPayrollForExport(id)).superMemberNumber;

describe('saving', () => {
  test('stores ciphertext and a mask, never the number', async () => {
    const saved = await save({ superMemberNumber: ' TEST0001234 ' });
    const r = await row();
    expect(r).toMatchObject({ plain: null, masked: '••••1234' });
    expect(r.enc).toMatch(/^obenc:/);
    expect(JSON.stringify([saved, await odb.getPayrollProfileMasked(user.id)])).not.toContain('TEST0001234');
    expect(await exported()).toBe('TEST0001234');
  });

  test('a very short number is not given away by its mask', async () => {
    await save({ superMemberNumber: '4321' });
    expect((await row()).masked).toBe('••••'); expect(await exported()).toBe('4321');
  });

  test('a merge keeps the number on file, encrypted or still plain, and a new one replaces both', async () => {
    await save({ superMemberNumber: 'TEST0001234' });
    await save({ merge: true, superFundName: 'Other Super' });
    expect(await row()).toMatchObject({ masked: '••••1234', fund: 'Other Super' }); expect(await exported()).toBe('TEST0001234');

    await legacy('OLD00005678');
    await save({ merge: true, superFundName: 'Third Super' });
    expect((await row()).plain).toBe('OLD00005678'); expect(await exported()).toBe('OLD00005678');
    await save({ merge: true, superMemberNumber: 'NEW00009999' });
    expect(await row()).toMatchObject({ plain: null, masked: '••••9999' }); expect(await exported()).toBe('NEW00009999');
  });

  test('the employee\'s own form replaces: leaving super with no number clears every copy', async () => {
    await legacy('OLD00005678');
    await save({ superChoiceType: 'employer_default' });
    expect(await row()).toMatchObject({ plain: null, enc: null, masked: null });
  });

  test.each([['missing', ''], ['malformed', 'not-a-key']])('with a %s key the save is refused and what is on file stays', async (_, key) => {
    await legacy('OLD00005678');
    process.env.NODE_ENV = 'production'; process.env.ONBOARDING_ENCRYPTION_KEY = key; delete process.env.TOKEN_ENCRYPTION_KEY;
    await expect(save({ merge: true, superMemberNumber: 'NEW00009999' })).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    expect(await row()).toMatchObject({ plain: 'OLD00005678', enc: null }); expect(await exported()).toBe('OLD00005678');
  });

  test('"not provided" takes every copy off the profile', async () => {
    await save({ superMemberNumber: 'TEST0001234' });
    await db.pool.query("UPDATE payroll_profiles SET super_member_number = 'TEST0001234' WHERE user_id = $1", [user.id]);
    await require('../../onboarding-profile-sync').clearFromProfile({ user_id: user.id }, 'super_member_number');
    expect(await row()).toMatchObject({ plain: null, enc: null, masked: null, fund: 'Sample Super' });
  });
});

describe('the payroll screen and export', () => {
  async function setup() {
    const pkg = (await db.pool.query("INSERT INTO onboarding_packages (organisation_id, code, title) VALUES ($1, 'PKG_SUPER_TEST', 'Test') RETURNING id", [org.id])).rows[0];
    const ver = (await db.pool.query("INSERT INTO onboarding_package_versions (package_id, version, title, content) VALUES ($1, 1, 'Test', '{}'::jsonb) RETURNING id", [pkg.id])).rows[0];
    const a = (await db.pool.query(
      `INSERT INTO onboarding_assignments (organisation_id, package_id, package_version_id, applicant_name, applicant_email, proposed_role, employment_type, status, user_id)
       VALUES ($1,$2,$3,'Alex Sample','alex@example.test','therapist','full_time','in_progress',$4) RETURNING id`, [org.id, pkg.id, ver.id, user.id])).rows[0];
    const as = async (role, permissions = []) => {
      const actor = await seedUser({ organisation_id: org.id, role });
      const app = express(); app.use(bodyParser.json());
      app.use((req, _res, next) => { req.user = { ...actor, role, permissions, organisation_id: org.id }; req.session = { userId: actor.id, user: req.user }; req.isAuthenticated = () => true; next(); });
      app.use('/', require('../../onboarding-assignment-routes').router || require('../../onboarding-assignment-routes'));
      return request(app);
    };
    return { base: `/api/onboarding/assignments/${a.id}`, as };
  }

  test.each([['encrypted', () => save({ superMemberNumber: 'TEST0001234' })], ['not backfilled yet', () => legacy('TEST0001234')]])('masked on screen, full in the owner\'s export (%s)', async (_, put) => {
    await put(); const { base, as } = await setup(); const owner = await as('owner');
    const view = await owner.get(`${base}/payroll`);
    expect(view.status).toBe(200); expect(view.body.payroll.superMemberNumberMasked).toBe('••••1234');
    expect(JSON.stringify(view.body)).not.toContain('TEST0001234');
    const out = await owner.post(`${base}/payroll-export`).send({ reason: 'Test' });
    expect(out.status).toBe(200); expect(out.body.payroll.superMemberNumber).toBe('TEST0001234');

    expect((await (await as('therapist')).get(`${base}/payroll`)).status).toBe(403);
    expect((await (await as('admin', ['onboarding.payroll'])).post(`${base}/payroll-export`).send({ reason: 'Test' })).status).toBe(403);
  });

  test('an unreadable number refuses the export instead of leaving it out', async () => {
    await save({ superMemberNumber: 'TEST0001234' }); const { base, as } = await setup();
    process.env.ONBOARDING_ENCRYPTION_KEY = 'ef'.repeat(32);
    const out = await (await as('owner')).post(`${base}/payroll-export`).send({ reason: 'Test' });
    expect(out.status).toBe(503); expect(out.body.code).toBe('ENCRYPTION_UNAVAILABLE');
    expect((await db.pool.query('SELECT payroll_setup_status AS s FROM payroll_profiles')).rows[0].s).not.toBe('exported');
  });
});

describe('the backfill', () => {
  test('counts first, then encrypts, and a second run finds nothing', async () => {
    const other = await seedUser({ organisation_id: org.id }); const blank = await seedUser({ organisation_id: org.id });
    await legacy('OLD00005678'); await save({ superMemberNumber: 'TEST0001234' }, other.id); await legacy(' ', blank.id);
    const before = await row(other.id);
    expect(await backfillSuperMemberNumbers()).toMatchObject({ pending: 2, encrypted: 0, refused: null });
    expect((await row()).plain).toBe('OLD00005678');

    const done = await backfillSuperMemberNumbers({ apply: true });
    expect(done).toEqual({ pending: 2, encrypted: 1, blank: 1, skipped: 0, failed: [], refused: null });
    expect(await row()).toMatchObject({ plain: null, masked: '••••5678' }); expect(await exported()).toBe('OLD00005678');
    expect(await row(other.id)).toEqual(before);
    expect((await backfillSuperMemberNumbers({ apply: true })).pending).toBe(0);
  });

  test('a plain value written since by the older version wins over the ciphertext', async () => {
    await save({ superMemberNumber: 'TEST0001234' });
    await db.pool.query("UPDATE payroll_profiles SET super_member_number = 'NEW00009999' WHERE user_id = $1", [user.id]);
    expect((await odb.getPayrollProfileMasked(user.id)).super_member_number_masked).toBe('••••9999');
    await backfillSuperMemberNumbers({ apply: true });
    expect(await row()).toMatchObject({ plain: null, masked: '••••9999' }); expect(await exported()).toBe('NEW00009999');
  });

  test.each([['missing', '', /not set/], ['malformed', 'not-a-key', /not a valid key/]])('a %s key refuses, even with the sign-in key there, and changes nothing', async (_, key, message) => {
    await legacy('OLD00005678'); process.env.ONBOARDING_ENCRYPTION_KEY = key;
    expect(await backfillSuperMemberNumbers({ apply: true })).toMatchObject({ pending: 1, encrypted: 0, refused: expect.stringMatching(message) });
    expect(await row()).toMatchObject({ plain: 'OLD00005678', enc: null });
  });

  test('a value that does not decrypt back is rolled back and the plain value kept', async () => {
    await legacy('OLD00005678');
    jest.spyOn(crypt, 'encryptField').mockReturnValue('obenc:00:00:00');
    const out = await backfillSuperMemberNumbers({ apply: true });
    expect(out).toMatchObject({ encrypted: 0, failed: [user.id] }); expect(JSON.stringify(out)).not.toContain('5678');
    expect(await row()).toMatchObject({ plain: 'OLD00005678', enc: null, masked: null });
  });
});

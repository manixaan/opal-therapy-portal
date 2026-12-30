'use strict';

/**
 * REFERRAL PROGRAM — suburbs, over real routes and real SQL (migration 138).
 * Every organisation here is invented.
 */

const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const suburbs = require('../../referral-suburbs');

const PASSWORD = 'ReferralPass1';
const API = '/api/referrals';
const code = (name) => [...suburbs.SUBURBS.values()].find((s) => s.name === name).code;
const [JOON, WANN, CANN, BROOME] = ['Joondalup', 'Wanneroo', 'Cannington', 'Broome'].map(code);
let app; let org; let owner;

beforeAll(() => {
  app = express();
  app.use(express.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../referral-routes'));
});
async function agentFor(role, permissions = [], orgId = org.id) {
  const user = await seedUser({ password_hash: await bcrypt.hash(PASSWORD, 4), role, organisation_id: orgId });
  if (permissions.length) await db.pool.query('UPDATE users SET permissions = $2 WHERE id = $1', [user.id, JSON.stringify(permissions)]);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return Object.assign(agent, { user });
}
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  org = await seedOrganisation('Opal Therapy');
  owner = await agentFor('owner');
});
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

const create = async (name, over = {}) => {
  const r = await owner.post(`${API}/profiles`).send({ kind: 'organisation', views: ['prospect'], name, role_type: 'support_coordinator', confirmDistinct: true, ...over });
  expect(r.status).toBe(201);
  return r.body.profile;
};
const rows = (codes, state = 'confirmed') => codes.map((c) => ({ code: c, state }));
const save = (p, body, agent = owner) => agent.put(`${API}/profiles/${p.id}/suburbs`).send({ version: p.version, coverage: [], office: [], how_known: 'Their website', ...body });
const saved = async (p, body) => { const r = await save(p, body); expect([r.status, r.body.message]).toEqual([200, undefined]); return r.body.profile; };
const list = async (query) => { const r = await owner.get(`${API}/profiles?${query}`); expect(r.status).toBe(200); return r.body; };
const names = (l) => l.profiles.map((p) => p.name);

/** Several suburbs, one to check, a broad area, their own words, an office only, and nothing at all. */
async function everybody() {
  await saved(await create('Many Suburbs'), { coverage: rows([JOON, WANN, BROOME]), office: rows([CANN]) });
  await saved(await create('One To Check', { role_type: 'plan_manager' }), { coverage: rows([JOON], 'to_check'), how_known: '' });
  await create('Broad North', { coverage_regions: ['north_of_river'] });
  await create('Own Words', { coverage_note: 'All of WA' });
  await saved(await create('Office Only'), { office: rows([JOON]) });
  await create('Nothing Known');
  await saved(await create('Somewhere Else'), { coverage: rows([BROOME]) });
}

describe('choosing suburbs', () => {
  beforeEach(everybody);

  test('shows who is recorded there, and counts who only might be', async () => {
    const one = await list(`suburbs=${JOON}`);
    expect(names(one).sort()).toEqual(['Many Suburbs', 'One To Check']);
    expect(one.profiles.find((p) => p.name === 'One To Check').standing).toBe('to_check');
    expect(one.standings).toEqual({ confirmed: 1, to_check: 1, broad: 2, unknown: 2, elsewhere: 1 });
    expect(one.profiles.find((p) => p.name === 'Many Suburbs').priority.reasons).toContain('Covers a selected suburb');
  });

  test('several suburbs widen the list, and nobody appears twice', async () => {
    expect(names(await list(`suburbs=${JOON},${WANN},${BROOME}`)).sort()).toEqual(['Many Suburbs', 'One To Check', 'Somewhere Else']);
  });

  test('broad and unknown contacts join only when asked for, after everybody recorded', async () => {
    const more = await list(`suburbs=${JOON}&also=broad`);
    expect(names(more).slice(2).sort()).toEqual(['Broad North', 'Own Words']);
    expect(names(await list(`suburbs=${JOON}&also=broad,unknown`))).toHaveLength(6);
    expect(names(await list(`suburbs=${JOON}&also=elsewhere`))).toHaveLength(2);
    // A favourite is still first among its own kind, not above a recorded match.
    const fav = more.profiles.find((p) => p.name === 'Own Words');
    await owner.post(`${API}/profiles/${fav.id}/mark`).send({ mark: 'favourite', on: true });
    expect(names(await list(`suburbs=${JOON}&also=broad`))[2]).toBe('Own Words');
  });

  test('where the office is stays a separate question', async () => {
    const office = await list(`suburbs=${JOON}&basis=office`);
    expect(names(office)).toEqual(['Office Only']);
    expect(names(await list(`suburbs=${CANN}`))).toEqual([]);
    expect(names(await list(`suburbs=${CANN}&basis=office`))).toEqual(['Many Suburbs']);
  });

  test('counts follow the other filters, not the suburb already chosen', async () => {
    const all = await list(`suburbs=${BROOME}`);
    expect(all.placeCounts.coverage.suburbs).toEqual({ [JOON]: [1, 1], [WANN]: [1, 0], [BROOME]: [2, 0] });
    expect(all.placeCounts.coverage.regions).toEqual({ perth_metro: [1, 1], west_kimberley: [2, 0] });
    expect(all.placeCounts.office.suburbs).toEqual({ [CANN]: [1, 0], [JOON]: [1, 0] });
    expect((await list('role=plan_manager')).placeCounts.coverage.suburbs).toEqual({ [JOON]: [0, 1] });
    expect((await list('q=else')).placeCounts.coverage.suburbs).toEqual({ [BROOME]: [1, 0] });
    expect(names(await list(`suburbs=${JOON}&role=plan_manager&q=check&ot=unknown&status=new`))).toEqual(['One To Check']);
  });

  test('coverage still to review can be listed by how well it is known', async () => {
    expect(names(await list('detail=todo')).sort()).toEqual(['Broad North', 'Nothing Known', 'Office Only', 'One To Check', 'Own Words']);
    expect(names(await list('detail=unknown')).sort()).toEqual(['Nothing Known', 'Office Only']);
    expect(names(await list('detail=broad')).sort()).toEqual(['Broad North', 'Own Words']);
    expect((await owner.get(`${API}/profiles?detail=guess`)).status).toBe(400);
  });

  test('the broad areas still work, alone and together with a suburb', async () => {
    expect(names(await list('regions=north_of_river'))).toEqual(['Broad North']);
    expect(names(await list(`regions=north_of_river&suburbs=${JOON}`))).toEqual([]);
    expect(names(await list(`regions=north_of_river&suburbs=${JOON}&also=broad`))).toEqual(['Broad North']);
  });

  test('a suburb that is not in the list is refused', async () => {
    expect((await owner.get(`${API}/profiles?suburbs=${JOON},99999`)).status).toBe(400);
  });
});

describe('confirming suburbs', () => {
  test('needs how it is known; a note to check does not', async () => {
    const p = await create('Sample Care');
    const r = await save(p, { coverage: rows([JOON]), how_known: ' ' });
    expect([r.status, r.body.errors[0].field]).toEqual([400, 'how_known']);
    expect((await saved(p, { coverage: rows([JOON], 'to_check'), how_known: '' })).coverage_detail).toBe('to_check');
  });

  test('keeps who confirmed each one, and does not restamp it on a later save', async () => {
    let p = await saved(await create('Sample Care'), { coverage: rows([JOON]), how_known: 'Phoned them', source_url: 'example.test/areas' });
    const admin = await agentFor('admin', ['referrals.view', 'referrals.manage']);
    const r = await save(p, { coverage: [...rows([JOON]), ...rows([WANN])], how_known: 'Email', source_url: '' }, admin);
    expect(r.status).toBe(200);
    p = r.body.profile;
    const { places } = (await owner.get(`${API}/profiles/${p.id}`)).body;
    expect(places.map((x) => [x.name, x.how_known, x.confirmed_by_name, x.source_url])).toEqual([
      ['Joondalup', 'Phoned them', owner.user.name, 'https://example.test/areas'], ['Wanneroo', 'Email', admin.user.name, null]]);
    // Taking one off again, and saying another is no longer certain.
    p = await saved(p, { coverage: rows([WANN], 'to_check'), how_known: '' });
    expect(p.suburbs.coverage).toEqual({ confirmed: [], to_check: [WANN] });
  });

  test('changes nothing else about the contact', async () => {
    const p = await create('Sample Care', { coverage_regions: ['north_of_river'], office_regions: ['central_perth'], coverage_note: 'Perth metro', blurb: 'Kept', business_email: 'hello@example.test' });
    const after = await saved(p, { coverage: rows([JOON]) });
    for (const k of ['coverage_regions', 'office_regions', 'coverage_note', 'blurb', 'business_email', 'status', 'last_verified_on']) expect([k, after[k]]).toEqual([k, p[k]]);
    // And editing the contact leaves its suburbs alone.
    expect((await owner.patch(`${API}/profiles/${p.id}`).send({ version: after.version, blurb: 'New' })).status).toBe(200);
    expect((await owner.get(`${API}/profiles/${p.id}`)).body.profile.suburbs.coverage.confirmed).toEqual([JOON]);
  });

  test('an older screen cannot overwrite a newer one', async () => {
    const p = await create('Sample Care');
    await saved(p, { coverage: rows([JOON]) });
    expect((await save(p, { coverage: [] })).status).toBe(409);
  });

  test('names already written down are offered, and never saved by themselves', async () => {
    const p = await create('Sample Care', { blurb: 'Coordinators visit Joondalup and Broome weekly' });
    const d = (await owner.get(`${API}/profiles/${p.id}`)).body;
    expect(d.mentions.map((m) => m.name)).toEqual(['Joondalup', 'Broome']);
    expect(d.places).toEqual([]);
    expect(names(await list(`suburbs=${JOON}`))).toEqual([]);
  });

  test('only somebody who may edit can save, and only in their own practice', async () => {
    const p = await create('Sample Care');
    expect((await request(app).put(`${API}/profiles/${p.id}/suburbs`)).status).toBe(401);
    expect((await save(p, { coverage: rows([JOON]) }, await agentFor('therapist'))).status).toBe(403);
    expect((await save(p, { coverage: rows([JOON]) }, await agentFor('admin', ['referrals.view']))).status).toBe(403);
    expect((await save(p, { coverage: rows([JOON]) }, await agentFor('owner', [], (await seedOrganisation('Elsewhere')).id))).status).toBe(404);
    expect((await save(p, { coverage: [{ code: JOON, state: 'confirmed' }], how_known: 'About client 430 000 000' })).status).toBe(400);
  });

  test('the audit record holds counts, not places', async () => {
    const p = await create('Sample Care');
    await saved(p, { coverage: rows([JOON, WANN]) });
    const { rows: a } = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'REFERRAL_SUBURBS_SAVED'");
    expect(a[0].metadata).toEqual({ confirmed: 2, to_check: 0, removed: 0, note: false });
  });

  test('the trash keeps suburbs, and deleting for good removes them', async () => {
    const p = await create('Sample Care');
    await saved(p, { coverage: rows([JOON]) });
    await owner.post(`${API}/profiles/${p.id}/archive`);
    expect(names(await list(`suburbs=${JOON}`))).toEqual([]);
    await owner.post(`${API}/profiles/${p.id}/restore`);
    expect(names(await list(`suburbs=${JOON}`))).toEqual(['Sample Care']);
    await owner.post(`${API}/profiles/${p.id}/archive`);
    expect((await owner.delete(`${API}/profiles/${p.id}`)).status).toBe(200);
    expect((await db.pool.query('SELECT 1 FROM referral_profile_suburbs')).rows).toEqual([]);
  });
});

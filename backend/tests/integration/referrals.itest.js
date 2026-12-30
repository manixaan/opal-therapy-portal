'use strict';

/**
 * REFERRAL PROGRAM — real routes, real sessions, real SQL (migration 130).
 * Every person, organisation and client here is invented.
 */

const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const splose = require('../../splose-api');
const discovery = require('../../referral-discovery');
const routes = require('../../referral-routes');

const PASSWORD = 'ReferralPass1';
const API = '/api/referrals';
let app; let org; let owner;

beforeAll(() => {
  app = express();
  app.use(express.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../app-routes'));
  app.use('/', routes);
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
afterEach(() => jest.restoreAllMocks());
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

const profile = (over) => ({ kind: 'organisation', views: ['prospect'], name: 'Example Coordination', role_type: 'support_coordinator', ...over });
const create = async (over, agent = owner) => {
  const r = await agent.post(`${API}/profiles`).send(profile(over));
  expect(r.status).toBe(201);
  return r.body.profile;
};
const complete = (list, value = true) => Object.defineProperty(list, '_fetchComplete', { value, enumerable: false });
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

function mockSplose({ whole = true, future = false, report = false } = {}) {
  jest.spyOn(splose, 'isConfigured').mockReturnValue(true);
  jest.spyOn(splose, 'getServices').mockResolvedValue([{ id: 's1', code: '15_617_0128_1_3' }, { id: 's2', code: '15_617_0128_1_3_RR' }]);
  jest.spyOn(splose, 'getPatients').mockResolvedValue(complete([
    { id: 1, fullName: 'Secret Client', suburb: 'Broome', state: 'WA' },
    { id: 2, fullName: 'Hidden Client', suburb: 'Joondalup', state: 'WA' },
    { id: 3, fullName: 'Other Client', suburb: 'Derby', state: 'TAS' },
  ], whole));
  jest.spyOn(splose, 'getContacts').mockResolvedValue(complete([
    { id: 10, type: 'Plan manager', companyName: 'Sample Plans', email: 'hello@sample.test', notes: 'about Secret Client' },
    { id: 11, type: 'Referrer', name: 'Sam Sample', companyName: 'Sample Coordination' },
    { id: 12, name: 'A Parent' },
  ], whole));
  jest.spyOn(splose, 'fetchAllCases').mockResolvedValue(complete([
    { id: 'c1', patientId: 1, contactId: 10, isOpen: true }, { id: 'c2', patientId: 2, contactId: 11, isOpen: false },
  ], whole));
  jest.spyOn(splose, 'getAppointments').mockResolvedValue(complete([
    { start: daysAgo(90), patients: [{ patientId: 1 }] },
    ...(report ? [{ start: daysAgo(3), serviceId: 's2', patients: [{ patientId: 1 }] }] : []),
    ...(future ? [{ start: daysAgo(-10), patients: [{ patientId: 1 }] }] : []),
  ], whole));
}

describe('who may do what', () => {
  const READS = ['/meta', '/profiles', '/candidates', '/discovery/runs', '/restricted/zones', '/restricted/signals', '/permissions'];

  test('no session is 401; no role but owner gets in without a grant', async () => {
    expect((await request(app).get(`${API}/meta`)).status).toBe(401);
    for (const role of ['admin', 'therapist', 'read_only', 'pre_employee']) {
      const a = await agentFor(role);
      for (const p of READS) expect([p, (await a.get(API + p)).status]).toEqual([p, 403]);
    }
  });

  test('view sees; it does not edit, review or discover', async () => {
    const p = await create();
    const a = await agentFor('admin', ['referrals.view']);
    expect((await a.get(`${API}/profiles`)).body.total).toBe(1);
    for (const send of [() => a.post(`${API}/profiles`).send(profile()), () => a.patch(`${API}/profiles/${p.id}`).send({}), () => a.post(`${API}/import`), () => a.get(`${API}/candidates`), () => a.post(`${API}/discovery/runs`)]) {
      expect((await send()).status).toBe(403);
    }
  });

  test('every grant together still does not open the restricted side', async () => {
    const spies = ['getPatients', 'getContacts', 'fetchAllCases'].map((k) => jest.spyOn(splose, k));
    const a = await agentFor('admin', ['referrals.view', 'referrals.manage', 'referrals.discover']);
    for (const send of [() => a.get(`${API}/restricted/zones`), () => a.get(`${API}/restricted/signals`), () => a.post(`${API}/restricted/splose-contacts`), () => a.put(`${API}/restricted/localities`), () => a.get(`${API}/permissions`)]) {
      expect((await send()).status).toBe(403);
    }
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  test('a read-only account with a stray grant cannot write', async () => {
    const a = await agentFor('read_only', ['referrals.view', 'referrals.manage']);
    expect((await a.post(`${API}/profiles`).send(profile())).status).toBe(403);
    expect((await a.get(`${API}/meta`)).status).toBe(403);
  });

  test('another organisation’s profile is a 404, and is not in the list', async () => {
    const p = await create();
    const other = await agentFor('owner', [], (await seedOrganisation('Elsewhere')).id);
    expect((await other.get(`${API}/profiles`)).body.total).toBe(0);
    for (const send of [() => other.get(`${API}/profiles/${p.id}`), () => other.patch(`${API}/profiles/${p.id}`).send({ version: 1 }), () => other.post(`${API}/profiles/${p.id}/archive`)]) expect((await send()).status).toBe(404);
    expect((await other.post(`${API}/profiles`).send(profile({ kind: 'person', parent_id: p.id }))).status).toBe(400);
  });

  test('the owner can grant to an admin, keeps other grants, and cannot grant to a therapist', async () => {
    const admin = await agentFor('admin', ['interviews.access']);
    const url = `${API}/permissions/${admin.user.id}`;
    expect((await owner.put(url).send({ permissions: ['referrals.manage'] })).status).toBe(400);
    expect((await owner.put(url).send({ permissions: ['interviews.view_all'] })).status).toBe(400);
    expect((await owner.put(url).send({ permissions: ['referrals.view'] })).status).toBe(200);
    expect((await admin.get(`${API}/meta`)).status).toBe(200);
    expect((await db.getUser(admin.user.id)).permissions).toEqual(['interviews.access', 'referrals.view']);
    const t = await agentFor('therapist');
    expect((await owner.put(`${API}/permissions/${t.user.id}`).send({ permissions: ['referrals.view'] })).status).toBe(409);
  });
});

describe('access ends when somebody stops being an administrator', () => {
  const ALL = ['referrals.view', 'referrals.manage', 'referrals.discover'];
  const role = (u, r) => owner.patch(`/api/admin/users/${u.id}/role`).send({ role: r });

  test('demotion closes it at once, in the same session, and removes only these grants', async () => {
    const a = await agentFor('admin', [...ALL, 'interviews.access']);
    expect((await a.get(`${API}/profiles`)).status).toBe(200);
    expect((await role(a.user, 'therapist')).status).toBe(200);
    expect((await a.get(`${API}/profiles`)).status).toBe(403);
    expect((await a.post(`${API}/profiles`).send(profile())).status).toBe(403);
    expect((await db.getUser(a.user.id)).permissions).toEqual(['interviews.access']);
    // Coming back as an administrator is a new decision for the owner.
    expect((await role(a.user, 'admin')).status).toBe(200);
    expect((await a.get(`${API}/profiles`)).status).toBe(403);
  });
  test('a role change leaves an administrator’s grants, and an empty column, alone', async () => {
    const a = await agentFor('admin', ALL);
    await role(a.user, 'admin');
    expect((await db.getUser(a.user.id)).permissions).toEqual(ALL);
    const t = await agentFor('therapist');
    expect((await role(t.user, 'read_only')).status).toBe(200);
    expect((await db.getUser(t.user.id)).permissions || []).toEqual([]);
  });
  test('a grant left behind by any other path is inert, visible to the owner, and removable', async () => {
    const t = await agentFor('therapist', ALL);
    expect((await t.get(`${API}/profiles`)).status).toBe(403);
    const seen = (await owner.get(`${API}/permissions`)).body.users.find((u) => u.id === t.user.id);
    expect(seen).toMatchObject({ role: 'therapist', granted: ALL });
    const url = `${API}/permissions/${t.user.id}`;
    expect((await owner.put(url).send({ permissions: ['referrals.view'] })).status).toBe(409);
    expect((await owner.put(url).send({ permissions: [] })).status).toBe(200);
    expect((await owner.get(`${API}/permissions`)).body.users.find((u) => u.id === t.user.id)).toBeUndefined();
  });
});

describe('one set, three overlapping views', () => {
  test('a contact in two views appears in both and is one record', async () => {
    await create({ views: ['waitlist', 'existing'] });
    for (const [view, n] of [['waitlist', 1], ['existing', 1], ['prospect', 0]]) {
      expect([view, (await owner.get(`${API}/profiles?view=${view}`)).body.total]).toEqual([view, n]);
    }
    expect((await owner.get(`${API}/profiles`)).body.total).toBe(1);
  });

  test('every broad area can be saved, for coverage, an office and a locality', async () => {
    // The database keeps its own list of allowed areas, beside REGION_KEYS.
    const { REGION_KEYS } = require('../../referral-model');
    await create({ name: 'Everywhere', coverage_regions: [...REGION_KEYS], office_regions: [...REGION_KEYS] });
    const { regionCounts } = (await owner.get(`${API}/profiles?regions=albany`)).body;
    for (const k of REGION_KEYS) expect([k, regionCounts[k]]).toEqual([k, 1]);
    for (const k of REGION_KEYS) await db.pool.query('INSERT INTO referral_locality_regions (locality, region) VALUES ($1, $1)', [k]);
    await expect(db.pool.query(`INSERT INTO referral_locality_regions (locality, region) VALUES ('x', 'nowhere')`)).rejects.toThrow(/check/);
  });

  test('regions: many at once, office apart from coverage, unmapped selectable', async () => {
    await create({ name: 'Alpha Org', office_regions: ['central_perth'], coverage_regions: ['broome'] });
    await create({ name: 'Bravo Group', coverage_regions: ['peel'] });
    await create({ name: 'Charlie Services' });
    const names = async (q) => (await owner.get(`${API}/profiles?sort=name&${q}`)).body.profiles.map((p) => p.name[0]).join('');
    expect(await names('regions=broome,peel')).toBe('AB');
    expect(await names('regions=broome&basis=office')).toBe('');
    expect(await names('regions=central_perth&basis=office')).toBe('A');
    expect(await names('regions=unmapped')).toBe('C');
    expect(await names('regions=unmapped,peel')).toBe('BC');
    expect((await owner.get(`${API}/profiles?regions=nowhere`)).status).toBe(400);
    expect((await owner.get(`${API}/profiles?regions=broome`)).body.regionCounts).toMatchObject({ broome: 1, peel: 1, unmapped: 1, derby: 0 });
  });

  test('search is literal and finds a person by their employer', async () => {
    const o = await create({ name: 'Employer Org' });
    await create({ kind: 'person', name: 'Sam Sample', parent_id: o.id });
    expect((await owner.get(`${API}/profiles?q=employer`)).body.total).toBe(2);
    expect((await owner.get(`${API}/profiles?q=%25`)).body.total).toBe(0);
  });

  test('reported no in-house OT comes first', async () => {
    const day = '2026-01-01';
    await create({ name: 'Has It', ot_status: 'offered', ot_evidence: 'Our OTs', ot_checked_on: day });
    await create({ name: 'Unsaid Thing' });
    await create({ name: 'Without Any', ot_status: 'reported_none', ot_evidence: 'No in-house OT', ot_checked_on: day });
    expect((await owner.get(`${API}/profiles`)).body.profiles.map((p) => p.ot_status)).toEqual(['reported_none', 'unknown', 'offered']);
  });

  test('a possible duplicate stops the save until a person says otherwise', async () => {
    const p = await create({ website: 'https://example.org' });
    const again = profile({ name: 'Renamed Thing', website: 'http://www.example.org/contact' });
    const r = await owner.post(`${API}/profiles`).send(again);
    expect(r.status).toBe(409);
    expect(r.body.duplicates).toEqual([expect.objectContaining({ id: p.id, reasons: ['same website'] })]);
    expect((await owner.post(`${API}/profiles`).send({ ...again, confirmDistinct: true })).status).toBe(201);
  });

  test('a stale edit is refused rather than overwriting a colleague', async () => {
    const p = await create();
    expect((await owner.patch(`${API}/profiles/${p.id}`).send({ version: 1, next_action: 'Call', next_action_due: '2026-07-01' })).body.profile)
      .toMatchObject({ version: 2, next_action: 'Call', next_action_due: '2026-07-01' });
    expect((await owner.patch(`${API}/profiles/${p.id}`).send({ version: 1, next_action: 'Email' })).status).toBe(409);
  });

  test('the database itself refuses an OT claim with no evidence', async () => {
    const p = await create();
    await expect(db.pool.query("UPDATE referral_profiles SET ot_status = 'reported_none' WHERE id = $1", [p.id])).rejects.toThrow(/ot_evidence/);
  });
});

describe('importing a list', () => {
  const list = (rows, over) => owner.post(`${API}/import`).send({ kind: 'waitlist', source_label: 'Fixture list', source_date: '2026-05-01', rows, ...over });

  test('business contacts wait for review; participants and family are left out', async () => {
    const r = await list([
      { name: 'Sam Sample', role: 'Support coordinator', email: 'sam@sample.test', reached_out_on: '2026-04-20' },
      { name: 'Private Person', role: 'Participant' }, { name: 'Private Parent', role: 'Mother' }, { name: 'Unclear' }]);
    expect(r.body).toEqual({ queued: 1, alreadySeen: 0, skipped: { private_person: 2, no_business_role: 1 } });
    expect((await owner.get(`${API}/profiles`)).body.total).toBe(0);
    const [c] = (await owner.get(`${API}/candidates`)).body.candidates;
    expect(c).toMatchObject({ origin: 'waitlist_import', source_label: 'Fixture list', source_date: '2026-04-20', source_quality: 'staff_list' });
    const { rows } = await db.pool.query("SELECT proposed::text || COALESCE(source_label,'') AS t FROM referral_candidates UNION ALL SELECT metadata::text FROM audit_logs WHERE metadata IS NOT NULL");
    expect(JSON.stringify(rows)).not.toMatch(/Private|Unclear/);
  });

  test('a participant column refuses the whole list', async () => {
    const r = await list([{ name: 'Sam Sample', role: 'Support coordinator', participant: 'X' }]);
    expect(r.status).toBe(400);
    expect((await db.pool.query('SELECT 1 FROM referral_candidates')).rowCount).toBe(0);
  });

  test('a source and a date are required', async () => {
    const row = [{ name: 'S S', role: 'gp' }];
    expect((await list(row, { source_label: '' })).status).toBe(400);
    expect((await list(row, { source_date: '2999-01-01' })).status).toBe(400);
  });
});

describe('review', () => {
  const queue = async (over = {}) => {
    await owner.post(`${API}/import`).send({ kind: 'list', source_label: 'Fixture list', source_date: '2026-05-01',
      rows: [{ organisation: 'Example Coordination', role: 'support coordinator', phone: '08 9000 1111', website: 'https://example.org', ...over }] });
    return (await owner.get(`${API}/candidates`)).body.candidates[0];
  };

  test('needs a person to say they checked, then keeps the source', async () => {
    const c = await queue();
    const url = `${API}/candidates/${c.id}/accept`;
    expect((await owner.post(url).send({ contentHash: c.content_hash,})).status).toBe(400);
    const ok = await owner.post(url).send({ contentHash: c.content_hash, verified: true, fields: { coverage_regions: ['broome'] } });
    expect(ok.status).toBe(200);
    expect((await owner.post(url).send({ contentHash: c.content_hash, verified: true })).status).toBe(409);
    const d = (await owner.get(`${API}/profiles/${ok.body.profileId}`)).body;
    expect(d.profile).toMatchObject({ coverage_regions: ['broome'], ot_status: 'unknown', views: ['prospect'] });
    expect(d.profile.last_verified_on).toBeTruthy();
    expect(d.sources).toEqual([expect.objectContaining({ origin: 'list_import', source_label: 'Fixture list', source_date: '2026-05-01', verified_by_name: 'Test User' })]);
  });

  test('a duplicate is linked by choice, changing only the fields named', async () => {
    const p = await create({ views: ['existing'], website: 'https://example.org', business_phone: '08 1111 1111', specialty: 'Mine' });
    const c = await queue({ specialty: 'Theirs' });
    expect(c.duplicates[0].id).toBe(p.id);
    const url = `${API}/candidates/${c.id}/accept`;
    expect((await owner.post(url).send({ contentHash: c.content_hash, verified: true })).status).toBe(409);
    expect((await owner.post(url).send({ contentHash: c.content_hash, verified: true, linkToProfileId: p.id, applyFields: ['business_phone'] })).status).toBe(200);
    const d = (await owner.get(`${API}/profiles/${p.id}`)).body;
    expect(d.profile).toMatchObject({ views: ['existing', 'prospect'], business_phone: '08 9000 1111', specialty: 'Mine' });
    expect(d.sources).toHaveLength(2);
    expect((await owner.get(`${API}/profiles`)).body.total).toBe(1);
  });

  test('something rejected is not raised again until its content changes', async () => {
    const c = await queue();
    expect((await owner.post(`${API}/candidates/${c.id}/reject`).send({ contentHash: c.content_hash, note: 'No' })).status).toBe(200);
    expect(await queue()).toBeUndefined();
    expect(await queue({ specialty: 'Now something new' })).toBeTruthy();
  });

  test('two people accepting at once make one profile', async () => {
    const c = await queue();
    const rs = await Promise.all([1, 2].map(() => owner.post(`${API}/candidates/${c.id}/accept`).send({ contentHash: c.content_hash, verified: true })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await owner.get(`${API}/profiles`)).body.total).toBe(1);
  });
});

describe('nothing is dropped, and nothing private is kept', () => {
  const list = (rows, label = 'Fixture list') => owner.post(`${API}/import`).send({ kind: 'list', source_label: label, source_date: '2026-05-01', rows });
  const pending = async (state = 'pending') => (await owner.get(`${API}/candidates?state=${state}`)).body.candidates;
  const people = [{ name: 'Ann First', organisation: 'Org', role: 'support coordinator', email: 'intake@org.test' },
    { name: 'Bob Second', organisation: 'Org', role: 'support coordinator', email: 'intake@org.test' }];

  test('two people at one mailbox, and two branches on one website, each reach review', async () => {
    expect((await list(people)).body).toMatchObject({ queued: 2, alreadySeen: 0 });
    const branch = { organisation: 'Provider', role: 'provider', website: 'https://prov.test' };
    expect((await list([{ ...branch, branch: 'Broome' }, { ...branch, branch: 'Peel' }])).body).toMatchObject({ queued: 2, alreadySeen: 0 });
    expect((await list(people)).body).toMatchObject({ queued: 0, alreadySeen: 2 });
  });
  test('new details about something already waiting are shown, with their own source', async () => {
    await list([people[0]], 'First list');
    expect((await list([{ ...people[0], phone: '08 9000 2222' }], 'Second list')).body).toMatchObject({ queued: 1 });
    expect((await pending()).map((c) => [c.source_label, c.proposed.business_phone]).sort()).toEqual([['First list', undefined], ['Second list', '08 9000 2222']]);
  });
  test('a rejected person’s details are erased, and they are still not raised again', async () => {
    await list([people[0]]);
    const [c] = await pending();
    expect((await owner.post(`${API}/candidates/${c.id}/reject`).send({ contentHash: c.content_hash, note: 'Ann is family' })).status).toBe(200);
    const row = (await db.pool.query('SELECT row_to_json(r)::text AS t FROM referral_candidates r')).rows[0].t;
    expect(row).not.toMatch(/Ann|First|intake|org\.test|family/i);
    expect((await pending('rejected'))[0].proposed).toEqual({});
    expect((await list([people[0]])).body).toMatchObject({ queued: 0, alreadySeen: 1 });
  });
  test('only the owner can delete a contact for good, only once archived, and no copy is left', async () => {
    await list([people[0]]);
    const [c] = await pending();
    const { profileId } = (await owner.post(`${API}/candidates/${c.id}/accept`).send({ contentHash: c.content_hash, verified: true })).body;
    const a = await agentFor('admin', ['referrals.view', 'referrals.manage']);
    const url = `${API}/profiles/${profileId}`;
    expect((await a.delete(url)).status).toBe(403);
    expect((await owner.delete(url)).status).toBe(409);
    await owner.post(`${url}/archive`);
    const other = await agentFor('owner', [], (await seedOrganisation('Elsewhere')).id);
    expect((await other.delete(url)).status).toBe(404);
    expect((await owner.delete(url)).status).toBe(200);
    expect((await owner.get(url)).status).toBe(404);
    const { rows } = await db.pool.query("SELECT row_to_json(r)::text AS t FROM referral_candidates r UNION ALL SELECT row_to_json(s)::text FROM referral_profile_sources s UNION ALL SELECT metadata::text FROM audit_logs WHERE action LIKE 'REFERRAL%'");
    expect(JSON.stringify(rows)).not.toMatch(/Ann|intake@/);
  });
  test('an archived profile must be restored before a source is attached', async () => {
    const p = await create({ website: 'https://old.test' });
    await owner.post(`${API}/profiles/${p.id}/archive`);
    await list([{ organisation: 'Example Coordination', role: 'provider', website: 'https://old.test' }]);
    const [c] = await pending();
    const url = `${API}/candidates/${c.id}/accept`;
    expect((await owner.post(url).send({ contentHash: c.content_hash, verified: true, linkToProfileId: p.id })).body.error).toBe('archived');
    expect(await pending()).toHaveLength(1);
    await owner.post(`${API}/profiles/${p.id}/restore`);
    expect((await owner.post(url).send({ contentHash: c.content_hash, verified: true, linkToProfileId: p.id })).status).toBe(200);
  });
  test('attaching a source does not claim the older details were checked again', async () => {
    const p = await create({ website: 'https://old.test', last_verified_on: '2024-01-01' });
    await list([{ organisation: 'Example Coordination', role: 'provider', website: 'https://old.test', phone: '08 9000 3333' }]);
    const [c] = await pending();
    await owner.post(`${API}/candidates/${c.id}/accept`).send({ contentHash: c.content_hash, verified: true, linkToProfileId: p.id, applyFields: ['business_phone'] });
    expect((await owner.get(`${API}/profiles/${p.id}`)).body.profile).toMatchObject({ last_verified_on: '2024-01-01', business_phone: '08 9000 3333' });
  });
});

describe('discovery', () => {
  const brief = { regions: ['broome'], avenue: 'support_coordinator', websites: ['https://example.org'], sourcesAuthorised: true };
  const found = { proposed: { kind: 'organisation', views: ['prospect'], name: 'Example Coordination', role_type: 'support_coordinator', website: 'https://example.org', ot_status: 'unknown' },
    evidence: [{ field: 'name', quote: 'Example Coordination', url: 'https://example.org/', method: 'rule' }], notes: ['n'],
    sourceUrl: 'https://example.org/', sourceDate: null, sourceQuality: 'own_website', sourceLabel: 'Public website: example.org' };

  test('a run queues candidates and creates no profile', async () => {
    const spy = jest.spyOn(discovery, 'runDiscovery').mockResolvedValue({ candidates: [found], report: { sitesRead: 1, skipped: [] } });
    const r = await owner.post(`${API}/discovery/runs`).send({ ...brief, clientName: 'Secret Client' });
    expect(r.status).toBe(202);
    await routes._lastRun;
    expect(JSON.stringify(spy.mock.calls)).not.toContain('Secret');
    expect((await owner.get(`${API}/discovery/runs`)).body.runs[0]).toMatchObject({ status: 'completed', report: { queued: 1 } });
    expect((await owner.get(`${API}/candidates`)).body.candidates[0]).toMatchObject({ origin: 'discovery', source_url: 'https://example.org/', source_quality: 'own_website' });
    expect((await owner.get(`${API}/profiles`)).body.total).toBe(0);
  });

  test('an unread find is refreshed when the site changes, and a stale decision is refused', async () => {
    const run = async (name, hash) => {
      jest.spyOn(discovery, 'runDiscovery').mockResolvedValue({ candidates: [{ ...found, contentHash: hash.repeat(64), proposed: { ...found.proposed, name } }], report: { sitesRead: 1, skipped: [] } });
      await owner.post(`${API}/discovery/runs`).send(brief); await routes._lastRun;
      return (await owner.get(`${API}/discovery/runs`)).body.runs[0].report;
    };
    expect(await run('Old Name', 'a')).toMatchObject({ queued: 1, updated: 0 });
    const [seen] = (await owner.get(`${API}/candidates`)).body.candidates;
    expect(await run('Old Name', 'a')).toMatchObject({ queued: 0, updated: 0, alreadySeen: 1 });
    expect(await run('New Name', 'b')).toMatchObject({ queued: 0, updated: 1, alreadySeen: 0 });
    const now = (await owner.get(`${API}/candidates`)).body.candidates;
    expect(now.map((c) => c.proposed.name)).toEqual(['New Name']);
    for (const act of ['accept', 'reject']) {
      const r = await owner.post(`${API}/candidates/${seen.id}/${act}`).send({ verified: true, contentHash: seen.content_hash });
      expect([r.status, r.body.error]).toEqual([409, 'changed']);
    }
    expect((await owner.post(`${API}/candidates/${seen.id}/reject`).send({ contentHash: now[0].content_hash })).status).toBe(200);
    expect(await run('New Name', 'b')).toMatchObject({ queued: 0, alreadySeen: 1 });
  });

  const runWith = async (candidates) => {
    jest.spyOn(discovery, 'runDiscovery').mockResolvedValue({ candidates, report: { sitesRead: candidates.length, skipped: [{ site: 'example.org', reason: 'x' }, { site: 'kept.org', reason: 'x' }] } });
    await owner.post(`${API}/discovery/runs`).send(brief); await routes._lastRun;
    return (await owner.get(`${API}/discovery/runs`)).body.runs[0];
  };
  const pendingNow = async () => (await owner.get(`${API}/candidates`)).body.candidates;

  test('odd characters on one page neither fail the run nor lose the next find', async () => {
    const odd = { ...found, evidence: [{ field: 'name', quote: 'a\u0000b\ud83d', url: 'https://example.org/' }], sourceUrl: `https://example.org/${'x'.repeat(1200)}` };
    const next = { ...found, siteKey: 'next.org', proposed: { ...found.proposed, website: 'https://next.org', name: 'Next' } };
    expect(await runWith([odd, next])).toMatchObject({ status: 'completed', report: { queued: 2 } });
  });
  test('one find that cannot be saved is reported and the rest carry on', async () => {
    const bad = { ...found, sourceQuality: 'q'.repeat(99) };
    const run = await runWith([bad, { ...found, siteKey: 'next.org' }]);
    expect(run).toMatchObject({ status: 'completed', report: { queued: 1 } });
    expect(run.report.skipped).toContainEqual({ site: 'example.org', reason: 'could_not_save' });
  });
  test('a refresh that overlaps a rejection does not bring the details back', async () => {
    await runWith([found]);
    const [c] = await pendingNow();
    const conn = await db.pool.connect();
    try {
      await conn.query('BEGIN');
      const { rows: [row] } = await conn.query('SELECT * FROM referral_candidates WHERE id = $1', [c.id]);
      if (routes._lockKey) await routes._lockKey(conn, row.dedupe_key);
      await conn.query("UPDATE referral_candidates SET state = 'rejected', decided_at = NOW(), proposed = '{}' WHERE id = $1", [c.id]);
      const running = runWith([found]);
      await new Promise((r) => { setTimeout(r, 400); });
      await conn.query('COMMIT');
      expect((await running).report).toMatchObject({ queued: 0, alreadySeen: 1 });
    } finally { await conn.query('ROLLBACK').catch(() => {}); conn.release(); }
    expect(await pendingNow()).toEqual([]);
  });
  test('accepting and rejecting wait for a refresh of the same find', async () => {
    await runWith([found]);
    const [c] = await pendingNow();
    for (const act of ['reject', 'accept']) {
      const conn = await db.pool.connect();
      let settled = false;
      try {
        await conn.query('BEGIN');
        await routes._lockKey(conn, 'web:example.org');
        const p = owner.post(`${API}/candidates/${c.id}/${act}`).send({ verified: true, contentHash: 'stale' }).then((r) => { settled = true; return r; });
        await new Promise((r) => { setTimeout(r, 300); });
        expect([act, settled]).toEqual([act, false]);
        await conn.query('COMMIT');
        expect((await p).body.error).toBe('changed');
      } finally { await conn.query('ROLLBACK').catch(() => {}); conn.release(); }
    }
  });
  test('a decision must say which version it was made on', async () => {
    await runWith([found]);
    const [c] = await pendingNow();
    for (const act of ['accept', 'reject']) expect((await owner.post(`${API}/candidates/${c.id}/${act}`).send({ verified: true })).status).toBe(409);
  });
  test('a site that goes back to what was already decided leaves nothing waiting', async () => {
    const other = { ...found, contentHash: 'b'.repeat(64) };
    const first = { ...found, contentHash: 'a'.repeat(64) };
    await runWith([first]);
    let [c] = await pendingNow();
    await owner.post(`${API}/candidates/${c.id}/reject`).send({ contentHash: c.content_hash });
    await runWith([other]);
    expect(await pendingNow()).toHaveLength(1);
    await runWith([first]);
    expect(await pendingNow()).toEqual([]);
  });
  test('erasing a find also clears its address from the run history', async () => {
    await runWith([found]);
    const [c] = await pendingNow();
    await owner.post(`${API}/candidates/${c.id}/reject`).send({ contentHash: c.content_hash });
    const { rows } = await db.pool.query('SELECT brief::text || report::text AS t FROM referral_discovery_runs');
    expect(rows[0].t).not.toContain('example.org');
    expect(rows[0].t).toContain('kept.org');
  });

  test('erasing reaches the address that was typed, not only where it led', async () => {
    jest.spyOn(discovery, 'runDiscovery').mockResolvedValue({ candidates: [found], report: { sitesRead: 1, skipped: [], redirects: [{ from: 'janesmith.test', to: 'example.org' }] } });
    await owner.post(`${API}/discovery/runs`).send({ ...brief, websites: ['https://janesmith.test/'] }); await routes._lastRun;
    const [c] = await pendingNow();
    await owner.post(`${API}/candidates/${c.id}/reject`).send({ contentHash: c.content_hash });
    expect((await db.pool.query('SELECT brief::text || report::text AS t FROM referral_discovery_runs')).rows[0].t).not.toMatch(/janesmith|example\.org/);
  });
  test('an address that turns out to lead to an erased site is not kept', async () => {
    await runWith([found]);
    const [c] = await pendingNow();
    let finish;
    jest.spyOn(discovery, 'runDiscovery').mockReturnValue(new Promise((r) => { finish = r; }));
    await owner.post(`${API}/discovery/runs`).send({ ...brief, websites: ['https://janesmith.test/', 'https://kept.org/'] });
    await owner.post(`${API}/candidates/${c.id}/reject`).send({ contentHash: c.content_hash });
    finish({ candidates: [found], report: { sitesRead: 1, skipped: [], redirects: [{ from: 'janesmith.test', to: 'example.org' }] } });
    await routes._lastRun;
    const all = (await db.pool.query('SELECT brief::text || report::text AS t FROM referral_discovery_runs')).rows.map((r) => r.t).join();
    expect(all).not.toMatch(/janesmith|example\.org/);
    expect(all).toContain('kept.org');
    expect(await pendingNow()).toEqual([]);
  });
  test('a site erased while a run is going is not written back when it ends', async () => {
    await runWith([found]);
    const [c] = await pendingNow();
    let finish;
    jest.spyOn(discovery, 'runDiscovery').mockReturnValue(new Promise((r) => { finish = r; }));
    await owner.post(`${API}/discovery/runs`).send(brief);
    await owner.post(`${API}/candidates/${c.id}/reject`).send({ contentHash: c.content_hash });
    finish({ candidates: [], report: { sitesRead: 0, skipped: [{ site: 'example.org', reason: 'could_not_read' }, { site: 'kept.org', reason: 'x' }] } });
    await routes._lastRun;
    const { rows } = await db.pool.query('SELECT brief::text || report::text AS t FROM referral_discovery_runs');
    expect(rows.map((r) => r.t).join()).not.toContain('example.org');
    expect(rows.map((r) => r.t).join()).toContain('kept.org');
  });
  test('an organisation and its people can be deleted at the same moment', async () => {
    await runWith([found]);
    const ids = [];
    for (let i = 0; i < 6; i += 1) {
      const org = await create({ name: `Org ${i}`, website: `https://o${i}.test` });
      ids.push(org.id);
      for (const n of [1, 2, 3]) ids.push((await create({ kind: 'person', name: `Person ${i} ${n}`, parent_id: org.id, website: `https://p${i}${n}.test` })).id);
    }
    await db.pool.query('UPDATE referral_profiles SET archived_at = NOW()');
    // Hold the run history so every deletion queues up behind it, then let go.
    const conn = await db.pool.connect();
    let statuses;
    try {
      await conn.query('BEGIN');
      await conn.query('SELECT 1 FROM referral_discovery_runs FOR UPDATE');
      const all = ids.map((id) => owner.delete(`${API}/profiles/${id}`).then((r) => r.status));
      await new Promise((r) => { setTimeout(r, 400); });
      await conn.query('COMMIT');
      statuses = await Promise.all(all);
    } finally { await conn.query('ROLLBACK').catch(() => {}); conn.release(); }
    expect(new Set(statuses)).toEqual(new Set([200]));
  });

  test('one run at a time, and a crash is recorded as failed', async () => {
    let fail; jest.spyOn(discovery, 'runDiscovery').mockReturnValue(new Promise((_, rej) => { fail = rej; }));
    const rs = await Promise.all([1, 2].map(() => owner.post(`${API}/discovery/runs`).send(brief)));
    expect(rs.map((r) => r.status).sort()).toEqual([202, 409]);
    fail(new Error('boom')); await routes._lastRun;
    expect((await owner.get(`${API}/discovery/runs`)).body.runs[0].status).toBe('failed');
  });

  test('without a search key it says what is missing instead of finding nothing', async () => {
    const r = await owner.post(`${API}/discovery/runs`).send({ ...brief, websites: [] });
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/Add at least one website/);
    expect(r.body.needs).toMatch(/GOOGLE_MAPS_API_KEY/);
    expect((await owner.get(`${API}/meta`)).body.integrations).toMatchObject({ waitlist: { available: true },
      discovery: expect.arrayContaining([expect.objectContaining({ key: 'ndis_workbook', available: false })]) });
  });
});

describe('referrers on the portal waitlist', () => {
  const entry = (o, orgId = org.id) => db.pool.query(
    `INSERT INTO waitlist_entries (organisation_id, contact_name, contact_email, contact_phone, area, admin_note, date_added,
       referrer_name, referrer_company, referrer_email, deleted_at)
     VALUES ($1,$2,$3,'0400 000 000','Kununurra','Private note','2026-02-03',$4,$5,$6,$7)`,
    [orgId, o.client || 'Secret Client', o.clientEmail || null, o.name || null, o.company || null, o.email || null, o.removed ? new Date() : null]);
  const url = `${API}/waitlist-referrers`;

  test('the referrer goes to review; nothing about the client does, and the waitlist is untouched', async () => {
    await entry({ name: 'Sam Sample', company: 'Sample Coordination', email: 'sam@sample.test' });
    await entry({ name: 'Sam Sample', company: 'Sample Coordination', email: 'sam@sample.test', client: 'Hidden Person' });
    await entry({ company: 'Example Hospital' });
    await entry({});
    await entry({ name: 'Unclear Friend' });
    await entry({ name: 'Mary Client', company: 'Big Shop' });
    await entry({ client: 'Self Referrer', name: 'Self Referrer', company: 'Work Co' });
    await entry({ clientEmail: 'me@work.test', name: 'Other Name', company: 'Work Co', email: 'ME@work.test' });
    await entry({ name: 'Gone Away', company: 'Removed Org', removed: true });
    await entry({ name: 'Else Where', company: 'Other Practice' }, (await seedOrganisation('Elsewhere')).id);
    const before = (await db.pool.query('SELECT * FROM waitlist_entries ORDER BY id')).rows;
    expect((await owner.post(url)).body).toEqual({ rows: 8, queued: 2, alreadySeen: 0,
      left: { noReferrer: 1, noOrganisation: 1, sameAsClient: 2, sameSurname: 1, family: 0, clientUnknown: 0, unusable: 0 } });
    expect((await owner.post(url)).body).toMatchObject({ queued: 0, alreadySeen: 2 });
    const c = (await owner.get(`${API}/candidates`)).body.candidates;
    expect(c.map((x) => x.proposed.name).sort()).toEqual(['Example Hospital', 'Sam Sample']);
    expect(c[0]).toMatchObject({ origin: 'waitlist', source_ref: null });
    const { rows } = await db.pool.query("SELECT row_to_json(r)::text AS t FROM referral_candidates r UNION ALL SELECT metadata::text FROM audit_logs WHERE action LIKE 'REFERRAL%'");
    expect(JSON.stringify(rows)).not.toMatch(/Secret|Hidden|Kununurra|Private note|2026-02-03|0400|Mary|Self Ref|Unclear/);
    expect((await db.pool.query('SELECT * FROM waitlist_entries ORDER BY id')).rows).toEqual(before);
  });

  test('it takes a role that may open the waitlist as well as the grant', async () => {
    await entry({ name: 'Sam Sample', company: 'Sample Coordination' });
    const viewer = await agentFor('admin', ['referrals.view']);
    const therapist = await agentFor('therapist', ['referrals.view', 'referrals.manage']);
    for (const a of [viewer, therapist]) expect((await a.post(url)).status).toBe(403);
    const admin = await agentFor('admin', ['referrals.view', 'referrals.manage']);
    expect((await admin.post(url)).body.queued).toBe(1);
    const [c] = (await admin.get(`${API}/candidates`)).body.candidates;
    expect((await therapist.get(`${API}/candidates`)).status).toBe(403);
    expect((await therapist.post(`${API}/candidates/${c.id}/accept`).send({ contentHash: c.content_hash, verified: true })).status).toBe(403);
    const ok = await admin.post(`${API}/candidates/${c.id}/accept`).send({ contentHash: c.content_hash, verified: true, fields: { role_type: 'support_coordinator' } });
    expect((await owner.get(`${API}/profiles?view=waitlist`)).body.profiles[0]).toMatchObject({ id: ok.body.profileId, role_type: 'support_coordinator' });
  });
});

describe('plan managers Invoicing already holds', () => {
  const url = `${API}/plan-managers`;
  const payer = (name, o = {}) => db.pool.query(
    `INSERT INTO billing_payers (organisation_id, payer_type, name, name_key, email, address, splose_contact_ids, archived)
     VALUES ($1,$2,$3::varchar,LOWER($3::text),$4,'1 Private Street',$5,$6)`,
    [o.org || org.id, o.type || 'PLAN_MANAGER', name, o.email || null, o.ids || [], !!o.archived]);

  test('only plan managers of this practice are raised, and Invoicing is untouched', async () => {
    await payer('Sample Plans', { email: 'accounts@sample.test' });
    await payer('Second Plans');
    await payer('Secret Client', { type: 'PARTICIPANT', email: 'secret@client.test' });
    await payer('Hidden Parent', { type: 'NOMINEE' });
    await payer('Unknown Payer', { type: 'OTHER' });
    await payer('Old Plans', { archived: true });
    await payer('Elsewhere Plans', { org: (await seedOrganisation('Elsewhere')).id });
    const before = (await db.pool.query('SELECT * FROM billing_payers ORDER BY id')).rows;
    expect((await owner.post(url)).body).toEqual({ rows: 2, queued: 2, updated: 0, alreadySeen: 0, unusable: 0 });
    expect((await owner.post(url)).body).toMatchObject({ queued: 0, alreadySeen: 2 });
    const { candidates } = (await owner.get(`${API}/candidates`)).body;
    expect(candidates.map((c) => c.proposed.name).sort()).toEqual(['Sample Plans', 'Second Plans']);
    expect(candidates.find((c) => c.proposed.name === 'Sample Plans')).toMatchObject({ origin: 'payer_directory', together: true,
      proposed: { kind: 'organisation', role_type: 'plan_manager', views: ['existing'], business_email: 'accounts@sample.test' } });
    expect(JSON.stringify(candidates)).not.toMatch(/Secret|Hidden|Unknown Payer|Private Street/);
    expect((await owner.get(`${API}/profiles`)).body.total).toBe(0);
    expect((await db.pool.query('SELECT * FROM billing_payers ORDER BY id')).rows).toEqual(before);
  });

  test('a referral grant does not open Invoicing, before or after the read', async () => {
    await payer('Sample Plans');
    const admin = await agentFor('admin', ['referrals.view', 'referrals.manage']);
    expect((await admin.post(url)).status).toBe(403);
    expect((await admin.get(`${API}/meta`)).body.integrations.planManagers.available).toBe(false);
    await owner.post(url);
    const [c] = (await owner.get(`${API}/candidates`)).body.candidates;
    expect((await admin.get(`${API}/candidates`)).body.candidates).toEqual([]);
    expect((await admin.get(`${API}/meta`)).body.pendingCandidates).toBe(0);
    const item = { id: c.id, contentHash: c.content_hash };
    expect((await admin.post(`${API}/candidates/${c.id}/accept`).send({ verified: true, ...item })).status).toBe(404);
    expect((await admin.post(`${API}/candidates/accept-many`).send({ verified: true, items: [item] })).body).toEqual({ accepted: 0, left: { not_found: 1 } });
  });

  test('one plan manager held by both Splose and Invoicing waits once, whichever is read first', async () => {
    mockSplose();
    await payer('Sample Plans', { ids: ['10'] });
    await owner.post(url);
    await owner.post(`${API}/restricted/splose-contacts`);
    const names = async () => (await owner.get(`${API}/candidates`)).body.candidates.map((c) => [c.origin, c.proposed.name]).sort();
    expect(await names()).toEqual([['splose', 'Sam Sample'], ['splose', 'Sample Plans']]);
    expect((await owner.post(url)).body).toMatchObject({ queued: 0, alreadySeen: 1 });
    expect(await names()).toHaveLength(2);
  });
});

describe('quick marks', () => {
  const make = async (name) => (await owner.post(`${API}/profiles`).send({ kind: 'organisation', views: ['prospect'], name, role_type: 'support_coordinator' })).body.profile;
  const mark = (who, p, m, on) => who.post(`${API}/profiles/${p.id}/mark`).send({ mark: m, on });

  test('a tag says somebody was contacted, and a slip can be undone completely', async () => {
    const p = await make('Tagged');
    let r = (await mark(owner, p, 'called', true)).body.profile;
    expect([r.tags, r.status]).toEqual([['called'], 'contacted']);
    await mark(owner, p, 'keen', true);
    r = (await mark(owner, p, 'called', false)).body.profile;
    expect([r.tags, r.status]).toEqual([['keen'], 'new']);
  });
  test('a status somebody chose is left alone', async () => {
    const p = await make('Chosen');
    await owner.patch(`${API}/profiles/${p.id}`).send({ version: 1, status: 'active' });
    expect((await mark(owner, p, 'met', true)).body.profile.status).toBe('active');
    expect((await mark(owner, p, 'met', false)).body.profile.status).toBe('active');
  });
  test('favourites come first, not relevant last, and both can be undone', async () => {
    const [a, b, c] = [await make('Alpha'), await make('Bravo'), await make('Charlie')];
    await mark(owner, c, 'favourite', true);
    await mark(owner, a, 'not_relevant', true);
    const names = async () => (await owner.get(`${API}/profiles`)).body.profiles.map((p) => p.name);
    expect(await names()).toEqual(['Charlie', 'Bravo', 'Alpha']);
    await mark(owner, a, 'not_relevant', false);
    await mark(owner, c, 'favourite', false);
    expect(await names()).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(b.favourite).toBe(false);
  });
  test('tags given at the same moment all stay', async () => {
    const p = await make('Busy');
    await Promise.all(['called', 'emailed', 'met', 'keen'].map((t) => mark(owner, p, t, true)));
    expect((await owner.get(`${API}/profiles/${p.id}`)).body.profile.tags).toEqual(['called', 'emailed', 'met', 'keen']);
  });
  test('marks survive an edit, the trash and coming back', async () => {
    const p = await make('Kept');
    await mark(owner, p, 'favourite', true);
    const v = (await mark(owner, p, 'emailed', true)).body.profile.version;
    await owner.patch(`${API}/profiles/${p.id}`).send({ version: v, blurb: 'Edited' });
    await owner.post(`${API}/profiles/${p.id}/archive`);
    expect((await mark(owner, p, 'keen', true)).status).toBe(409);
    await owner.post(`${API}/profiles/${p.id}/restore`);
    expect((await owner.get(`${API}/profiles/${p.id}`)).body.profile).toMatchObject({ favourite: true, tags: ['emailed'], status: 'contacted', blurb: 'Edited', archived_at: null });
  });
  test('only somebody who can edit the list can mark, and only with known marks', async () => {
    const p = await make('Guarded');
    expect((await mark(request(app), p, 'called', true)).status).toBe(401);
    expect((await mark(await agentFor('admin', ['referrals.view']), p, 'called', true)).status).toBe(403);
    for (const [m, on] of [['archived_at', true], ['constructor', true], ['called', 'yes'], [undefined, true]]) expect((await mark(owner, p, m, on)).status).toBe(400);
    expect((await mark(owner, { id: '00000000-0000-4000-8000-000000000000' }, 'called', true)).status).toBe(404);
  });
});

describe('the Chrome button', () => {
  const url = `${API}/chrome-button.zip`;
  test('goes only to somebody who can add contacts', async () => {
    expect((await request(app).get(url)).status).toBe(401);
    expect((await (await agentFor('admin', ['referrals.view'])).get(url)).status).toBe(403);
    expect((await (await agentFor('therapist')).get(url)).status).toBe(403);
    const ok = await owner.get(url).buffer(true).parse((res, cb) => { const b = []; res.on('data', (d) => b.push(d)); res.on('end', () => cb(null, Buffer.concat(b))); });
    expect([ok.status, ok.headers['content-type'], ok.body.slice(0, 2).toString()]).toEqual([200, 'application/zip', 'PK']);
  });
  test('what it sends is a contact the portal accepts', async () => {
    const r = await owner.post(`${API}/profiles`).send({ kind: 'organisation', views: ['prospect'], parent_id: null, name: 'Redgum Support Coordination', role_type: 'support_coordinator',
      business_phone: '08 9000 1111', business_email: 'hello@redgum.example.test', website: 'https://redgum.example.test/', blurb: 'Notes', next_action: null, coverage_regions: ['broome'],
      last_verified_on: '2026-01-05', source_label: 'Website: Redgum', source_url: 'https://redgum.example.test/about', source_date: '2026-01-05',
      ot_status: 'offered', ot_evidence: 'We have an occupational therapist.', ot_source_url: 'https://redgum.example.test/about', ot_checked_on: '2026-01-05', confirmDistinct: false });
    expect(r.status).toBe(201);
    expect((await owner.get(`${API}/profiles/${r.body.profile.id}`)).body.sources[0]).toMatchObject({ source_label: 'Website: Redgum', source_url: 'https://redgum.example.test/about', source_date: '2026-01-05' });
    expect((await owner.get(`${API}/profiles?q=redgum.example.test`)).body.total).toBe(1);
  });
});

describe('adding several at once', () => {
  const url = `${API}/candidates/accept-many`;
  const list = (rows) => owner.post(`${API}/import`).send({ kind: 'list', source_label: 'Sample list', source_date: '2026-01-05', rows });
  const waiting = async () => (await owner.get(`${API}/candidates`)).body.candidates;
  const items = (cs) => cs.map((c) => ({ id: c.id, contentHash: c.content_hash }));

  test('ticked contacts are added with their source, and are not called verified', async () => {
    await list([{ name: 'Sam Sample', role: 'Support coordinator', phone: '08 9000 1111' }, { organisation: 'Example Plans', role: 'Plan manager' }]);
    const cs = await waiting();
    expect((await owner.post(url).send({ items: items(cs) })).status).toBe(400);
    expect((await owner.post(url).send({ verified: true, items: [] })).status).toBe(400);
    expect((await owner.get(`${API}/meta`)).body.contacts).toEqual({ active: 0, archived: 0 });
    expect((await owner.post(url).send({ verified: true, items: items(cs) })).body).toEqual({ accepted: 2, left: {} });
    const { profiles } = (await owner.get(`${API}/profiles?sort=name`)).body;
    expect(profiles.map((p) => [p.name, p.role_type, p.last_verified_on])).toEqual([['Example Plans', 'plan_manager', null], ['Sam Sample', 'support_coordinator', null]]);
    expect((await owner.get(`${API}/profiles/${profiles[0].id}`)).body.sources[0]).toMatchObject({ origin: 'list_import', source_label: 'Sample list' });
    expect((await owner.get(`${API}/meta`)).body).toMatchObject({ contacts: { active: 2, archived: 0 }, pendingCandidates: 0 });
    expect((await owner.post(url).send({ verified: true, items: items(cs) })).body).toEqual({ accepted: 0, left: { already_decided: 2 } });
  });

  test('a duplicate, or one that changed, stays behind without stopping the rest', async () => {
    await create({ name: 'Example Plans' });
    await list([{ name: 'Sam Sample', role: 'GP' }, { organisation: 'Example Plans', role: 'Plan manager' }, { name: 'Pat Other', role: 'GP' }]);
    const cs = await waiting();
    expect(cs.find((c) => c.proposed.name === 'Example Plans').together).toBe(false);
    const sent = items(cs).map((i) => (i.id === cs.find((c) => c.proposed.name === 'Pat Other').id ? { ...i, contentHash: 'old' } : i));
    expect((await owner.post(url).send({ verified: true, items: [...sent, null, { id: 'nonsense' }] })).body)
      .toEqual({ accepted: 1, left: { possible_duplicate: 1, changed: 1, not_found: 2 } });
    expect((await waiting()).map((c) => c.proposed.name).sort()).toEqual(['Example Plans', 'Pat Other']);
  });

  test('a waitlist referrer or a website must be opened by itself', async () => {
    await db.pool.query(`INSERT INTO waitlist_entries (organisation_id, contact_name, area, date_added, referrer_name, referrer_company)
      VALUES ($1,'Secret Client','Kununurra','2026-02-03','Sam Sample','Sample Coordination')`, [org.id]);
    await owner.post(`${API}/waitlist-referrers`);
    const cs = await waiting();
    expect(cs[0].together).toBe(false);
    expect((await owner.post(url).send({ verified: true, items: items(cs) })).body).toEqual({ accepted: 0, left: { check_one_at_a_time: 1 } });
    await db.pool.query("UPDATE referral_candidates SET origin = 'discovery'");
    expect((await owner.post(url).send({ verified: true, items: items(cs) })).body).toEqual({ accepted: 0, left: { check_one_at_a_time: 1 } });
  });

  test('seeing the list is not enough to add to it', async () => {
    const viewer = await agentFor('admin', ['referrals.view']);
    expect((await viewer.post(url).send({ verified: true, items: [{ id: 'x' }] })).status).toBe(403);
    expect((await viewer.post(`${API}/plan-managers`)).status).toBe(403);
  });
});

describe('restricted, from Splose', () => {
  test('only typed business contacts reach review, and only the owner sees them there', async () => {
    mockSplose();
    expect((await owner.post(`${API}/restricted/splose-contacts`)).body).toEqual({ complete: true, withheld: 1, queued: 2, updated: 0, alreadySeen: 0 });
    const a = await agentFor('admin', ['referrals.view', 'referrals.manage']);
    expect((await a.get(`${API}/candidates`)).body.candidates).toEqual([]);
    expect((await a.get(`${API}/meta`)).body.pendingCandidates).toBe(0);
    const [c] = (await owner.get(`${API}/candidates`)).body.candidates;
    expect((await a.post(`${API}/candidates/${c.id}/accept`).send({ contentHash: c.content_hash, verified: true })).status).toBe(404);
    const { rows } = await db.pool.query('SELECT proposed::text, evidence::text FROM referral_candidates');
    expect(JSON.stringify(rows)).not.toMatch(/Secret|A Parent/);
  });

  async function accepted() {
    await owner.post(`${API}/restricted/splose-contacts`);
    for (const c of (await owner.get(`${API}/candidates`)).body.candidates) await owner.post(`${API}/candidates/${c.id}/accept`).send({ contentHash: c.content_hash, verified: true });
  }

  test('a review prompt is a yes or no: no client, no count, nothing stored', async () => {
    mockSplose();
    await accepted();
    const before = (await db.pool.query('SELECT * FROM referral_profiles ORDER BY id')).rows;
    const res = await owner.get(`${API}/restricted/signals`);
    expect(res.headers['cache-control']).toBe('no-store');
    // Name order follows the database's collation (Linux ignores the space), so compare in a fixed order.
    expect(res.body.profiles.map((p) => [p.name, p.openCase, p.reviewPrompt]).sort((a, b) => (a[0] < b[0] ? -1 : 1))).toEqual([['Sam Sample', false, false], ['Sample Plans', true, true]]);
    expect(JSON.stringify(res.body)).not.toMatch(/Client|patient/);
    expect((await db.pool.query('SELECT * FROM referral_profiles ORDER BY id')).rows).toEqual(before);
    const logs = await db.pool.query("SELECT metadata::text FROM audit_logs WHERE action LIKE 'REFERRAL%'");
    expect(JSON.stringify(logs.rows)).not.toMatch(/Client|Sample|reviewPrompt/);
  });

  test('writing a report last week is not the client being seen', async () => {
    mockSplose({ report: true });
    await accepted();
    expect((await owner.get(`${API}/restricted/signals`)).body.profiles.find((p) => p.name === 'Sample Plans').reviewPrompt).toBe(true);
  });

  test('a future booking means no prompt; a partial read means not known', async () => {
    mockSplose({ future: true });
    await accepted();
    expect((await owner.get(`${API}/restricted/signals`)).body.profiles.find((p) => p.name === 'Sample Plans').reviewPrompt).toBe(false);
    jest.restoreAllMocks(); mockSplose({ whole: false });
    const r = (await owner.get(`${API}/restricted/signals`)).body;
    expect(r.complete).toBe(false);
    expect(r.profiles.map((p) => p.reviewPrompt)).toEqual([null, null]);
    expect(r.profiles.find((p) => p.name === 'Sam Sample').openCase).toBeNull();
  });

  test('a viewer sees an accepted contact but not its Splose id', async () => {
    mockSplose();
    await accepted();
    const a = await agentFor('admin', ['referrals.view']);
    const p = (await a.get(`${API}/profiles?view=existing`)).body.profiles[0];
    expect((await a.get(`${API}/profiles/${p.id}`)).body.sources[0]).toMatchObject({ origin: 'splose', source_ref: null });
  });

  test('zones place named WA towns only, hide small counts, and follow the owner’s decisions', async () => {
    mockSplose();
    const zone = (b, k) => b.zones.find((z) => z.region === k);
    let b = (await owner.get(`${API}/restricted/zones`)).body;
    expect(zone(b, 'broome')).toEqual({ region: 'broome', served: true, clients: 'fewer than 5' });
    expect(zone(b, 'derby').served).toBe(false); // Derby, Tasmania
    expect(zone(b, 'north_of_river').served).toBe(false);
    expect(b.unmapped.localities).toEqual(['joondalup']);
    expect((await owner.put(`${API}/restricted/localities`).send({ locality: 'Joondalup', region: 'north_of_river' })).status).toBe(200);
    b = (await owner.get(`${API}/restricted/zones`)).body;
    expect(zone(b, 'north_of_river').served).toBe(true);
    expect(JSON.stringify(b)).not.toMatch(/Client"/);
  });

  test('Splose being down is said plainly, without its error text', async () => {
    jest.spyOn(splose, 'isConfigured').mockReturnValue(true);
    jest.spyOn(splose, 'getPatients').mockRejectedValue(new Error('token abc123 rejected'));
    const r = await owner.get(`${API}/restricted/zones`);
    expect(r.status).toBe(503);
    expect(JSON.stringify(r.body)).not.toContain('abc123');
  });
});

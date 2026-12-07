'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — Owner account management & case-note review.
 *
 * Drives every Users & Roles workflow (people.js side panel + invite modal +
 * suspend modal), the Splose practitioner link (owner + self), the therapist
 * profile edit, the Contractor / Full time switch and the case-note draft
 * review lifecycle against REAL Postgres. Each workflow runs 3x on fresh data
 * (test.each over [1,2,3] with a truncate between).
 *
 * External services are stubbed: Splose (getPractitioners only), email
 * (no SMTP/Graph), Microsoft Graph identity (never configured), Outlook OAuth.
 *
 * Tests named "BUG ACCOUNTS-n …" assert the CORRECT behaviour and currently
 * FAIL — they are left failing on purpose for the fixer to turn green.
 */

jest.mock('../../splose-api', () => ({
  getPractitioners: jest.fn(async () => ([
    { id: '501', fullName: 'Alice Practitioner', email: 'alice@prac.test' },
    { id: '502', fullName: 'Bea Practitioner', email: 'bea@prac.test' },
    { id: '503', fullName: 'Cara Practitioner', email: 'cara@prac.test' },
  ])),
  getPatients: jest.fn(async () => []), fetchAllCases: jest.fn(async () => []), getPatient: jest.fn(),
  createAppointment: jest.fn(async () => { throw new Error('NO SPLOSE WRITES IN TESTS'); }),
  updateAppointment: jest.fn(async () => { throw new Error('NO SPLOSE WRITES IN TESTS'); }),
}));
jest.mock('../../outlook-oauth', () => ({ MICROSOFT_OAUTH_CONFIG: { scopes: [] }, getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(), refreshAccessToken: jest.fn() }));
jest.mock('../../graph-identity', () => {
  const actual = jest.requireActual('../../graph-identity');
  return { ...actual, configState: jest.fn(() => ({ ok: false, message: 'not configured in tests' })),
    decommission: jest.fn(async () => { throw new Error('NO GRAPH CALLS IN TESTS'); }) };
});
jest.mock('../../email', () => {
  const actual = jest.requireActual('../../email');
  return { ...actual,
    sendInviteEmail: jest.fn(async ({ inviteToken }) => ({ sent: false, skipped: true, registerUrl: actual.buildRegisterUrl(inviteToken) })),
    sendAccountApprovedEmail: jest.fn(async () => ({ sent: false, skipped: true })),
  };
});

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool, listen, closeServers } = require('./helpers');
const emailMock = require('../../email');
const graphMock = require('../../graph-identity');

const PASSWORD = 'WfaAcctPass1';
let HASH;
const RUNS = [1, 2, 3];

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false, httpOnly: true } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../calendar-routes'));
  app.use('/', require('../../invite-routes'));
  app.use('/', require('../../app-routes'));
  app.use('/', require('../../splose-link-routes'));
  app.use('/', require('../../timesheet-routes'));
  app.use('/', require('../../case-note-routes'));
  return app;
}

let app;
let srv; // ONE long-lived 127.0.0.1 listener (helpers.listen, TIMESHEETS-9 pattern) — no per-request ephemeral servers
beforeAll(async () => { HASH = await bcrypt.hash(PASSWORD, 4); app = buildApp(); srv = await listen(app); });
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  jest.clearAllMocks();
});
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closeServers(); await closePool(); });

async function person(role, orgId, over = {}) {
  return seedUser({ password_hash: HASH, role, organisation_id: orgId, ...over });
}
async function login(u) {
  require('../../auth')._resetLoginRateLimit();
  const agent = request.agent(srv);
  const r = await agent.post('/api/auth/login').send({ email: u.email, password: PASSWORD });
  expect(r.status).toBe(200);
  return agent;
}
async function world() {
  const org = await seedOrganisation('Opal');
  const owner = await person('owner', org.id, { name: 'Ann Owner' });
  const ownerAgent = await login(owner);
  return { org, owner, ownerAgent };
}
async function audits(action, targetId) {
  const { rows } = await db.pool.query(
    'SELECT * FROM audit_logs WHERE action = $1 AND ($2::text IS NULL OR target_id = $2) ORDER BY created_at', [action, targetId || null]);
  return rows;
}
async function userRow(id) {
  return (await db.pool.query('SELECT * FROM users WHERE id = $1', [id])).rows[0];
}
async function profileOf(id) {
  return (await db.pool.query('SELECT * FROM therapist_profiles WHERE user_id = $1', [id])).rows[0];
}

// ═══ W1 — People list ═══════════════════════════════════════════════════════
describe('W1 people list (GET /api/admin/people)', () => {
  test.each(RUNS)('owner 200, every other role 403, anonymous 401 (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const r = await ownerAgent.get('/api/admin/people');
    expect(r.status).toBe(200);
    for (const role of ['admin', 'therapist', 'read_only']) {
      const a = await login(await person(role, org.id));
      expect((await a.get('/api/admin/people')).status).toBe(403);
    }
    expect((await request(srv).get('/api/admin/people')).status).toBe(401);
  });

  test.each(RUNS)('employmentType and pendingTimesheets are reported per person (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    await db.pool.query(`UPDATE users SET employment_type = 'contractor' WHERE id = $1`, [t.id]);
    await db.pool.query(`INSERT INTO timesheets (organisation_id, user_id, week_start, status) VALUES ($1,$2,'2026-11-30','pending'),($1,$2,'2026-11-23','approved')`, [org.id, t.id]);
    const p = (await ownerAgent.get('/api/admin/people')).body.people.find((x) => x.id === t.id);
    expect(p).toEqual(expect.objectContaining({ employmentType: 'contractor', pendingTimesheets: 1 }));
  });
});

// ═══ W2 — Role change ═══════════════════════════════════════════════════════
describe('W2 role change (PATCH /api/admin/users/:id/role)', () => {
  test.each(RUNS)('owner walks therapist → admin → read_only → therapist; each audited; profile provisioned (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const t = await person('admin', org.id);
    for (const role of ['therapist', 'read_only', 'admin', 'therapist']) {
      const r = await ownerAgent.patch(`/api/admin/users/${t.id}/role`).send({ role });
      expect(r.status).toBe(200);
      expect(r.body.user.role).toBe(role);
      expect((await userRow(t.id)).role).toBe(role);
    }
    expect(await profileOf(t.id)).toBeTruthy();
    const a = await audits('role.changed', t.id);
    expect(a).toHaveLength(4);
    expect(a.every((x) => x.actor_user_id === owner.id)).toBe(true);
  });

  test.each(RUNS)('guards: self 400, bad role 400, pre_employee 400, unknown 404, non-owner 403 (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    expect((await ownerAgent.patch(`/api/admin/users/${owner.id}/role`).send({ role: 'admin' })).status).toBe(400);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/role`).send({ role: 'superuser' })).status).toBe(400);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/role`).send({ role: 'pre_employee' })).status).toBe(400);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/role`).send({})).status).toBe(400);
    expect((await ownerAgent.patch('/api/admin/users/00000000-0000-4000-8000-000000000000/role').send({ role: 'admin' })).status).toBe(404);
    const adminAgent = await login(await person('admin', org.id));
    expect((await adminAgent.patch(`/api/admin/users/${t.id}/role`).send({ role: 'owner' })).status).toBe(403);
    expect((await userRow(t.id)).role).toBe('therapist');
    expect((await request(srv).patch(`/api/admin/users/${t.id}/role`).send({ role: 'owner' })).status).toBe(401);
  });

  test.each(RUNS)('a demoted owner loses owner routes on the very next request (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const o2 = await person('owner', org.id);
    const o2Agent = await login(o2);
    expect((await o2Agent.get('/api/admin/people')).status).toBe(200);
    expect((await ownerAgent.patch(`/api/admin/users/${o2.id}/role`).send({ role: 'therapist' })).status).toBe(200);
    expect((await o2Agent.get('/api/admin/people')).status).toBe(403);
  });

  test.each(RUNS)('BUG ACCOUNTS-6 malformed user id is a 4xx, not a 500 (run %i)', async () => {
    const { ownerAgent } = await world();
    const statuses = {};
    for (const [method, path, body] of [
      ['patch', '/api/admin/users/not-a-uuid/role', { role: 'admin' }],
      ['patch', '/api/admin/users/not-a-uuid/approve'],
      ['patch', '/api/admin/users/not-a-uuid/suspend'],
      ['patch', '/api/admin/users/not-a-uuid/activate'],
      ['patch', '/api/admin/users/not-a-uuid/deactivate'],
      ['post', '/api/admin/users/not-a-uuid/release-outlook'],
      ['delete', '/api/invites/not-a-uuid'],
    ]) {
      const r = await ownerAgent[method](path).send(body || {});
      statuses[path] = r.status;
    }
    const bad = Object.entries(statuses).filter(([, s]) => ![400, 404].includes(s));
    expect(bad).toEqual([]);
  });
});

// ═══ W3 — Approve ═══════════════════════════════════════════════════════════
describe('W3 approve (PATCH /api/admin/users/:id/approve)', () => {
  test.each(RUNS)('pending_approval → active, audited, approval email requested once; double approve refused (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const p = await person('therapist', org.id, { account_status: 'pending_approval', is_active: false });
    const r = await ownerAgent.patch(`/api/admin/users/${p.id}/approve`);
    expect(r.status).toBe(200);
    const row = await userRow(p.id);
    expect(row).toEqual(expect.objectContaining({ account_status: 'active', is_active: true, approved_by_user_id: owner.id }));
    expect(await audits('account.approved', p.id)).toHaveLength(1);
    expect(emailMock.sendAccountApprovedEmail).toHaveBeenCalledTimes(1);
    const again = await ownerAgent.patch(`/api/admin/users/${p.id}/approve`);
    expect(again.status).toBe(404);
    expect(await audits('account.approved', p.id)).toHaveLength(1);
    expect(emailMock.sendAccountApprovedEmail).toHaveBeenCalledTimes(1);
    // and the approved person can sign in
    await login(p);
  });

  test.each(RUNS)('pending_verification is refused 409; non-owner 403 (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const p = await person('therapist', org.id, { account_status: 'pending_verification', email_verified: false });
    const r = await ownerAgent.patch(`/api/admin/users/${p.id}/approve`);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('pending_verification');
    expect((await userRow(p.id)).account_status).toBe('pending_verification');
    const adminAgent = await login(await person('admin', org.id));
    const q = await person('therapist', org.id, { account_status: 'pending_approval' });
    expect((await adminAgent.patch(`/api/admin/users/${q.id}/approve`)).status).toBe(403);
  });
});

// ═══ W4/W5/W6 — Suspend / Re-activate / Deactivate / Restore ═══════════════
describe('W4-6 suspend, re-activate, deactivate, restore', () => {
  test.each(RUNS)('suspend kills sessions + Outlook, re-activate restores sign-in; all audited (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    await db.pool.query(`UPDATE users SET access_token = 'enc-x', refresh_token = 'enc-y', microsoft_id = 'ms-1', outlook_connected_email = 'x@mail.test' WHERE id = $1`, [t.id]);
    const tAgent = await login(t);
    expect((await tAgent.get('/api/timesheets/me')).status).toBe(200);
    const s = await ownerAgent.patch(`/api/admin/users/${t.id}/suspend`).send({ reason: 'audit run' });
    expect(s.status).toBe(200);
    const row = await userRow(t.id);
    expect(row).toEqual(expect.objectContaining({ account_status: 'suspended', is_active: false, suspended_reason: 'audit run', suspended_by_user_id: owner.id, access_token: null, microsoft_id: null }));
    expect([401, 403]).toContain((await tAgent.get('/api/timesheets/me')).status);
    expect((await request(srv).post('/api/auth/login').send({ email: t.email, password: PASSWORD })).status).toBe(403);
    expect(await audits('account.suspended', t.id)).toHaveLength(1);
    // suspend again → refused, no second audit
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/suspend`).send({})).status).toBe(404);
    expect(await audits('account.suspended', t.id)).toHaveLength(1);
    // re-activate
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/activate`)).status).toBe(200);
    expect((await userRow(t.id))).toEqual(expect.objectContaining({ account_status: 'active', is_active: true, suspended_at: null, suspended_reason: null }));
    expect(await audits('account.activated', t.id)).toHaveLength(1);
    await login(t);
    // activate an already-active account → refused
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/activate`)).status).toBe(404);
  });

  test.each(RUNS)('deactivate then restore; self-suspend / self-deactivate refused; non-owner 403 (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    const tAgent = await login(t);
    const d = await ownerAgent.patch(`/api/admin/users/${t.id}/deactivate`);
    expect(d.status).toBe(200);
    expect(d.body.m365).toEqual(expect.objectContaining({ attempted: false }));
    expect(graphMock.decommission).not.toHaveBeenCalled();
    expect((await userRow(t.id))).toEqual(expect.objectContaining({ account_status: 'deactivated', is_active: false }));
    expect([401, 403]).toContain((await tAgent.get('/api/timesheets/me')).status);
    const lr = await request(srv).post('/api/auth/login').send({ email: t.email, password: PASSWORD });
    expect(lr.status).toBe(403);
    expect(await audits('account.deactivated', t.id)).toHaveLength(1);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/activate`)).status).toBe(200);
    await login(t);
    expect((await ownerAgent.patch(`/api/admin/users/${owner.id}/suspend`).send({})).status).toBe(400);
    expect((await ownerAgent.patch(`/api/admin/users/${owner.id}/deactivate`)).status).toBe(400);
    const adminAgent = await login(await person('admin', org.id));
    for (const verb of ['suspend', 'activate', 'deactivate']) {
      expect((await adminAgent.patch(`/api/admin/users/${t.id}/${verb}`).send({})).status).toBe(403);
    }
    expect((await adminAgent.post(`/api/admin/users/${t.id}/release-outlook`)).status).toBe(403);
  });

  test.each(RUNS)('BUG ACCOUNTS-3 deactivating an already-deactivated account is refused (no duplicate audit / re-offboard) (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/deactivate`)).status).toBe(200);
    const again = await ownerAgent.patch(`/api/admin/users/${t.id}/deactivate`);
    expect(again.status).not.toBe(200);
    expect(await audits('account.deactivated', t.id)).toHaveLength(1);
  });

  test.each(RUNS)('BUG ACCOUNTS-3 an unverified (pending_verification) registration cannot be made active via deactivate → restore (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const p = await person('therapist', org.id, { account_status: 'pending_verification', email_verified: false });
    // approve is refused (audit H-1) …
    expect((await ownerAgent.patch(`/api/admin/users/${p.id}/approve`)).status).toBe(409);
    // … but deactivate + restore turns the unverified mailbox into a live account
    await ownerAgent.patch(`/api/admin/users/${p.id}/deactivate`);
    await ownerAgent.patch(`/api/admin/users/${p.id}/activate`);
    const lr = await request(srv).post('/api/auth/login').send({ email: p.email, password: PASSWORD });
    expect(lr.status).not.toBe(200);
    expect((await userRow(p.id)).account_status).not.toBe('active');
  });

  test.each(RUNS)('release-outlook clears tokens + delta state and is audited (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    await db.pool.query(`UPDATE users SET access_token = 'enc-x', refresh_token = 'enc-y', microsoft_id = 'ms-2', outlook_connected_email = 'x@mail.test' WHERE id = $1`, [t.id]);
    await db.pool.query(`INSERT INTO outlook_delta_state (user_id, delta_link) VALUES ($1, 'https://example.invalid/delta')`, [t.id]).catch(() => {});
    const r = await ownerAgent.post(`/api/admin/users/${t.id}/release-outlook`);
    expect(r.status).toBe(200);
    expect(await userRow(t.id)).toEqual(expect.objectContaining({ access_token: null, refresh_token: null, microsoft_id: null, outlook_connected_email: null }));
    expect((await db.pool.query('SELECT 1 FROM outlook_delta_state WHERE user_id = $1', [t.id])).rows).toHaveLength(0);
    expect(await audits('outlook.claim_released_by_owner', t.id)).toHaveLength(1);
    expect((await ownerAgent.post('/api/admin/users/00000000-0000-4000-8000-000000000000/release-outlook')).status).toBe(404);
  });
});

// ═══ W7 — Org scoping of the account actions ═══════════════════════════════
describe('W7 org scoping', () => {
  test.each(RUNS)('BUG ACCOUNTS-2 an owner cannot change role / suspend / deactivate / activate / approve / release Outlook of a user in ANOTHER organisation (run %i)', async () => {
    const { ownerAgent } = await world();
    const other = await seedOrganisation('Elsewhere');
    const stranger = await person('therapist', other.id, { name: 'Stranger' });
    const pend = await person('therapist', other.id, { account_status: 'pending_approval' });
    const results = {
      role: (await ownerAgent.patch(`/api/admin/users/${stranger.id}/role`).send({ role: 'read_only' })).status,
      approve: (await ownerAgent.patch(`/api/admin/users/${pend.id}/approve`)).status,
      releaseOutlook: (await ownerAgent.post(`/api/admin/users/${stranger.id}/release-outlook`)).status,
      suspend: (await ownerAgent.patch(`/api/admin/users/${stranger.id}/suspend`).send({})).status,
      activate: (await ownerAgent.patch(`/api/admin/users/${stranger.id}/activate`)).status,
      deactivate: (await ownerAgent.patch(`/api/admin/users/${stranger.id}/deactivate`)).status,
      employment: (await ownerAgent.patch(`/api/admin/users/${stranger.id}/employment-type`).send({ employmentType: 'contractor' })).status,
      sploseLink: (await ownerAgent.put(`/api/admin/people/${stranger.id}/splose-link`).send({ practitionerId: '501' })).status,
    };
    // employment-type and splose-link are org-scoped already (control group)
    expect(results.employment).toBe(404);
    expect(results.sploseLink).toBe(404);
    expect(results).toEqual({ role: 404, approve: 404, releaseOutlook: 404, suspend: 404, activate: 404, deactivate: 404, employment: 404, sploseLink: 404 });
    expect((await userRow(stranger.id)).role).toBe('therapist');
    expect((await userRow(pend.id)).account_status).toBe('pending_approval');
  });
});

// ═══ W8 — Contractor / Full time switch ═════════════════════════════════════
describe('W8 employment type (PATCH /api/admin/users/:id/employment-type)', () => {
  test.each(RUNS)('contractor ↔ full_time, audited, timesheet access follows (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    const tAgent = await login(t);
    expect((await tAgent.get('/api/timesheets/me')).body.access).toBe('none');
    const r = await ownerAgent.patch(`/api/admin/users/${t.id}/employment-type`).send({ employmentType: 'contractor' });
    expect(r.status).toBe(200);
    expect(r.body.user.employmentType).toBe('contractor');
    expect((await tAgent.get('/api/timesheets/me')).body.access).toBe('full');
    // pending sheet keeps a full-timer's tab
    await db.pool.query(`INSERT INTO timesheets (organisation_id, user_id, week_start, status, submitted_at) VALUES ($1,$2,'2026-11-30','pending', NOW())`, [org.id, t.id]);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/employment-type`).send({ employmentType: 'full_time' })).status).toBe(200);
    expect((await tAgent.get('/api/timesheets/me')).body.access).toBe('pending-only');
    await db.pool.query(`UPDATE timesheets SET status = 'approved', decided_at = NOW(), decided_by = $2 WHERE user_id = $1`, [t.id, owner.id]);
    expect((await tAgent.get('/api/timesheets/me')).body.access).toBe('none');
    // back to contractor brings the old sheets back
    await ownerAgent.patch(`/api/admin/users/${t.id}/employment-type`).send({ employmentType: 'contractor' });
    const me = (await tAgent.get('/api/timesheets/me')).body;
    expect(me.access).toBe('full');
    expect(me.timesheets.length).toBe(1);
    expect(await audits('user.employment_type_changed', t.id)).toHaveLength(3);
  });

  test.each(RUNS)('guards: owner target 409 (ACCOUNTS-12), bad type 400, bad id 404, non-owner 403, self (owner) 409 (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const o2 = await person('owner', org.id);
    const t = await person('therapist', org.id);
    expect((await ownerAgent.patch(`/api/admin/users/${o2.id}/employment-type`).send({ employmentType: 'contractor' })).status).toBe(409);
    expect((await ownerAgent.patch(`/api/admin/users/${owner.id}/employment-type`).send({ employmentType: 'contractor' })).status).toBe(409);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/employment-type`).send({ employmentType: 'casual' })).status).toBe(400);
    expect((await ownerAgent.patch('/api/admin/users/xyz/employment-type').send({ employmentType: 'contractor' })).status).toBe(404);
    const tAgent = await login(t);
    expect((await tAgent.patch(`/api/admin/users/${t.id}/employment-type`).send({ employmentType: 'contractor' })).status).toBe(403);
    expect((await userRow(t.id)).employment_type).toBe('full_time');
  });
});

// ═══ DECISION ACCOUNTS-12 — only therapists may be Contractors (owner, 7 Dec 2026) ═══
describe('DECISION ACCOUNTS-12 only a therapist can be switched to Contractor', () => {
  const sw = (agent, id, employmentType) => agent.patch(`/api/admin/users/${id}/employment-type`).send({ employmentType });

  test.each(RUNS)('DECISION ACCOUNTS-12 an active therapist can be switched to Contractor and back (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    expect((await sw(ownerAgent, t.id, 'contractor')).status).toBe(200);
    expect((await userRow(t.id)).employment_type).toBe('contractor');
    expect((await sw(ownerAgent, t.id, 'full_time')).status).toBe(200);
    expect((await userRow(t.id)).employment_type).toBe('full_time');
  });

  test.each(RUNS)('DECISION ACCOUNTS-12 admin, read_only, pre_employee, deactivated therapist and owner are refused 409, untouched, unaudited (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const targets = {
      admin: await person('admin', org.id),
      read_only: await person('read_only', org.id),
      pre_employee: await person('pre_employee', org.id),
      deactivated: await person('therapist', org.id, { is_active: false, account_status: 'deactivated' }),
      otherOwner: await person('owner', org.id),
      self: owner,
    };
    for (const [label, u] of Object.entries(targets)) {
      const r = await sw(ownerAgent, u.id, 'contractor');
      expect([label, r.status]).toEqual([label, 409]);
      expect(r.body.code).toBe(['otherOwner', 'self'].includes(label) ? 'owner_has_no_employment_type' : 'contractor_therapists_only');
      expect(r.body.error).toEqual(expect.any(String));
      expect(JSON.stringify(r.body)).not.toMatch(/SELECT|UPDATE|users\b/);
      expect((await userRow(u.id)).employment_type).toBe('full_time');
      expect(await audits('user.employment_type_changed', u.id)).toHaveLength(0);
    }
    // the owner can never be switched to Full time either
    expect((await sw(ownerAgent, owner.id, 'full_time')).status).toBe(409);
  });

  test.each(RUNS)('DECISION ACCOUNTS-12 an existing non-therapist Contractor is left as stored and can only be moved to Full time (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const a = await person('admin', org.id);
    const ro = await person('read_only', org.id);
    // legacy rows written before the rule (or a contractor therapist whose role later changed)
    await db.pool.query(`UPDATE users SET employment_type = 'contractor' WHERE id = ANY($1)`, [[a.id, ro.id]]);
    // nothing rewrites them: the people list still reports them as Contractors
    const people = (await ownerAgent.get('/api/admin/people')).body.people;
    expect(people.find((p) => p.id === a.id).employmentType).toBe('contractor');
    expect(people.find((p) => p.id === ro.id).employmentType).toBe('contractor');
    // re-asserting Contractor is refused; Full time is the clean-up path
    expect((await sw(ownerAgent, a.id, 'contractor')).status).toBe(409);
    expect((await userRow(a.id)).employment_type).toBe('contractor');
    expect((await sw(ownerAgent, a.id, 'full_time')).status).toBe(200);
    expect((await userRow(a.id)).employment_type).toBe('full_time');
    expect(await audits('user.employment_type_changed', a.id)).toHaveLength(1);
    expect((await userRow(ro.id)).employment_type).toBe('contractor');
  });

  test.each(RUNS)('DECISION ACCOUNTS-12 a therapist later demoted to read_only can no longer be made a Contractor (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    await db.pool.query(`UPDATE users SET role = 'read_only' WHERE id = $1`, [t.id]);
    expect((await sw(ownerAgent, t.id, 'contractor')).status).toBe(409);
    expect((await userRow(t.id)).employment_type).toBe('full_time');
  });
});

// ═══ W9 — Owner links a Splose practitioner to someone ══════════════════════
describe('W9 owner Splose link (PUT/DELETE /api/admin/people/:id/splose-link)', () => {
  test.each(RUNS)('link, move refused while claimed, unlink, relink to another; all audited with self:false (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const a = await person('therapist', org.id, { name: 'Alice' });
    const b = await person('therapist', org.id, { name: 'Bea' });
    const r = await ownerAgent.put(`/api/admin/people/${a.id}/splose-link`).send({ practitionerId: '501' });
    expect(r.status).toBe(200);
    expect(r.body.linked).toEqual({ id: '501', fullName: 'Alice Practitioner' });
    expect((await profileOf(a.id)).splose_practitioner_id).toBe('501');
    const clash = await ownerAgent.put(`/api/admin/people/${b.id}/splose-link`).send({ practitionerId: '501' });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('practitioner_already_linked');
    expect((await ownerAgent.put(`/api/admin/people/${b.id}/splose-link`).send({ practitionerId: '999' })).status).toBe(404);
    expect((await ownerAgent.put(`/api/admin/people/${b.id}/splose-link`).send({})).status).toBe(400);
    expect((await ownerAgent.put('/api/admin/people/not-a-uuid/splose-link').send({ practitionerId: '502' })).status).toBe(400);
    expect((await ownerAgent.delete(`/api/admin/people/${a.id}/splose-link`)).status).toBe(200);
    expect((await profileOf(a.id)).splose_practitioner_id).toBeNull();
    expect((await ownerAgent.put(`/api/admin/people/${b.id}/splose-link`).send({ practitionerId: '501' })).status).toBe(200);
    const linked = await audits('splose.practitioner_linked');
    expect(linked).toHaveLength(2);
    expect(linked.every((x) => x.metadata.self === false)).toBe(true);
    expect(await audits('splose.practitioner_unlinked')).toHaveLength(1);
    const people = (await ownerAgent.get('/api/admin/people')).body.people;
    expect(people.find((p) => p.id === b.id).splosePractitionerId).toBe('501');
  });

  test.each(RUNS)('non-owner 403 on link and unlink (run %i)', async () => {
    const { org } = await world();
    const a = await person('therapist', org.id);
    for (const role of ['admin', 'therapist', 'read_only']) {
      const ag = await login(await person(role, org.id));
      expect((await ag.put(`/api/admin/people/${a.id}/splose-link`).send({ practitionerId: '501' })).status).toBe(403);
      expect((await ag.delete(`/api/admin/people/${a.id}/splose-link`)).status).toBe(403);
    }
    expect(await profileOf(a.id)).toBeFalsy();
  });

  test.each(RUNS)('BUG ACCOUNTS-4 restoring a deactivated account never leaves two ACTIVE accounts on one practitioner (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const leaver = await person('therapist', org.id, { name: 'Leaver' });
    const starter = await person('therapist', org.id, { name: 'Starter' });
    expect((await ownerAgent.put(`/api/admin/people/${leaver.id}/splose-link`).send({ practitionerId: '502' })).status).toBe(200);
    expect((await ownerAgent.patch(`/api/admin/users/${leaver.id}/deactivate`)).status).toBe(200);
    // the badge is free while the leaver is inactive …
    expect((await ownerAgent.put(`/api/admin/people/${starter.id}/splose-link`).send({ practitionerId: '502' })).status).toBe(200);
    // … then the owner restores the leaver
    const restore = await ownerAgent.patch(`/api/admin/users/${leaver.id}/activate`);
    const { rows } = await db.pool.query(
      `SELECT u.id FROM therapist_profiles tp JOIN users u ON u.id = tp.user_id
        WHERE tp.splose_practitioner_id = '502' AND u.is_active = TRUE`);
    // Either the restore is refused, or the stale link is cleared — never two active wearers.
    expect({ restoreStatus: restore.status, activeWearers: rows.length }).toEqual(expect.objectContaining({ activeWearers: 1 }));
  });
});

// ═══ W10 — Self-service Splose link ═════════════════════════════════════════
describe('W10 self-service Splose link (/api/splose/my-practitioner)', () => {
  test.each(RUNS)('email-matched link works; mismatch 403; claimed 409; read_only 403; unlink audited (run %i)', async () => {
    const org = await seedOrganisation('Opal');
    const alice = await person('therapist', org.id, { email: 'alice@prac.test' });
    const bea = await person('therapist', org.id, { email: 'bea@prac.test' });
    const aAgent = await login(alice);
    const g = await aAgent.get('/api/splose/my-practitioner');
    expect(g.status).toBe(200);
    expect(g.body.options.find((o) => o.id === '501').selectable).toBe(true);
    expect(g.body.options.find((o) => o.id === '502').selectable).toBe(false);
    expect((await aAgent.put('/api/splose/my-practitioner').send({ practitionerId: '502' })).status).toBe(403);
    expect((await aAgent.put('/api/splose/my-practitioner').send({ practitionerId: '501' })).status).toBe(200);
    expect((await profileOf(alice.id)).splose_practitioner_id).toBe('501');
    // someone else already wearing 502 → bea's own pick is refused 409
    const carl = await person('therapist', org.id);
    await db.upsertTherapistProfile({ userId: carl.id, organisationId: org.id, displayName: 'Carl', splosePractitionerId: '502' });
    const bAgent = await login(bea);
    expect((await bAgent.put('/api/splose/my-practitioner').send({ practitionerId: '502' })).status).toBe(409);
    expect((await aAgent.delete('/api/splose/my-practitioner')).status).toBe(200);
    expect((await profileOf(alice.id)).splose_practitioner_id).toBeNull();
    expect(await audits('splose.practitioner_unlinked')).toHaveLength(1);
    const ro = await login(await person('read_only', org.id, { email: 'cara@prac.test' }));
    expect((await ro.get('/api/splose/my-practitioner')).status).toBe(403);
    expect((await ro.put('/api/splose/my-practitioner').send({ practitionerId: '503' })).status).toBe(403);
  });

  test.each(RUNS)('BUG ACCOUNTS-1 a therapist cannot bypass the email-match / one-badge rule through PUT /api/therapists/:id (run %i)', async () => {
    const org = await seedOrganisation('Opal');
    const alice = await person('therapist', org.id, { email: 'alice@prac.test' });
    const mallory = await person('therapist', org.id, { email: 'mallory@prac.test' });
    await db.upsertTherapistProfile({ userId: alice.id, organisationId: org.id, displayName: 'Alice', splosePractitionerId: '501' });
    const malProfile = await db.ensureTherapistProfile(mallory.id);
    const mAgent = await login(mallory);
    // The self-service route correctly refuses Alice's badge …
    expect((await mAgent.put('/api/splose/my-practitioner').send({ practitionerId: '501' })).status).toBe(403);
    // … but the profile route accepts it.
    const r = await mAgent.put(`/api/therapists/${malProfile.id}`).send({ splosePractitionerId: '501' });
    expect(r.status).toBe(403);
    expect((await profileOf(mallory.id)).splose_practitioner_id).toBeNull();
    // Her other profile fields still save, and re-sending her current (empty) link is not a change.
    expect((await mAgent.put(`/api/therapists/${malProfile.id}`).send({ colour: '#123456', splosePractitionerId: null })).status).toBe(200);
    // The owner path: never onto a practitioner another active account holds …
    const owner = await person('owner', org.id);
    const oAgent = await login(owner);
    const claimed = await oAgent.put(`/api/therapists/${malProfile.id}`).send({ splosePractitionerId: '501' });
    expect(claimed.status).toBe(409);
    expect((await profileOf(mallory.id)).splose_practitioner_id).toBeNull();
    // … a free one is allowed and audited (self:false, with the target user).
    const moved = await oAgent.put(`/api/therapists/${malProfile.id}`).send({ splosePractitionerId: '503' });
    expect(moved.status).toBe(200);
    expect((await profileOf(mallory.id)).splose_practitioner_id).toBe('503');
    const a = await audits('splose.practitioner_linked');
    expect(a).toHaveLength(1);
    expect(a[0]).toEqual(expect.objectContaining({ actor_user_id: owner.id, target_id: '503' }));
    expect(a[0].metadata).toEqual(expect.objectContaining({ self: false, userId: mallory.id }));
  });

  test.each(RUNS)('BUG ACCOUNTS-5 PUT /api/therapists/:id with a malformed id does not leak the database error (run %i)', async () => {
    const { ownerAgent } = await world();
    const r = await ownerAgent.put('/api/therapists/not-a-uuid').send({ displayName: 'X' });
    expect({ status: r.status, body: r.body }).toEqual({ status: expect.any(Number), body: expect.anything() });
    expect(JSON.stringify(r.body)).not.toMatch(/syntax|uuid|relation|column/i);
    expect([400, 404]).toContain(r.status);
    expect(JSON.stringify(r.body)).not.toMatch(/syntax|uuid|relation|column/i);
  });
});

// ═══ W11 — Invites (Invite button, Copy link, Resend, Revoke) ══════════════
describe('W11 invites', () => {
  test.each(RUNS)('create → list → copy link → resend → revoke; every step audited; no real email (run %i)', async () => {
    const { ownerAgent } = await world();
    const c = await ownerAgent.post('/api/invites').send({ email: 'newperson@test.invalid', role: 'therapist', displayNameHint: 'New Person', isTreatingTherapist: true, expiresInDays: 7 });
    expect(c.status).toBe(201);
    expect(c.body).toEqual(expect.objectContaining({ ok: true, emailSent: false, emailSkipped: true }));
    expect(c.body.registerUrl).toMatch(/register\?token=/);
    expect(JSON.stringify(c.body.invite)).not.toMatch(/invite_token/);
    const id = c.body.invite.id;
    const people = (await ownerAgent.get('/api/admin/people')).body.people;
    expect(people.find((p) => p.kind === 'invite' && p.id === id)).toBeTruthy();
    const link = await ownerAgent.get(`/api/invites/${id}/link`);
    expect(link.status).toBe(200);
    expect(link.body.registerUrl).toBe(c.body.registerUrl);
    const rs = await ownerAgent.post(`/api/invites/${id}/resend`);
    expect(rs.status).toBe(200);
    expect(rs.body).toEqual(expect.objectContaining({ ok: true, renewed: false, emailSent: false }));
    const del = await ownerAgent.delete(`/api/invites/${id}`);
    expect(del.status).toBe(200);
    expect((await ownerAgent.delete(`/api/invites/${id}`)).status).toBe(409);
    expect((await ownerAgent.get(`/api/invites/${id}/link`)).status).toBe(404);
    expect((await ownerAgent.post(`/api/invites/${id}/resend`)).status).toBe(404);
    for (const action of ['invite.created', 'invite.link_retrieved', 'invite.revoked']) {
      expect(await audits(action, id)).toHaveLength(1);
    }
    expect(emailMock.sendInviteEmail).toHaveBeenCalledTimes(2);
  });

  test.each(RUNS)('expired invite resend renews the token; old link dies (run %i)', async () => {
    const { ownerAgent } = await world();
    const c = await ownerAgent.post('/api/invites').send({ email: 'late@test.invalid', role: 'admin' });
    const id = c.body.invite.id;
    await db.pool.query(`UPDATE user_invites SET expires_at = NOW() - INTERVAL '1 day' WHERE id = $1`, [id]);
    const before = (await db.pool.query('SELECT invite_token FROM user_invites WHERE id = $1', [id])).rows[0].invite_token;
    const rs = await ownerAgent.post(`/api/invites/${id}/resend`);
    expect(rs.body.renewed).toBe(true);
    const after = (await db.pool.query('SELECT invite_token, expires_at FROM user_invites WHERE id = $1', [id])).rows[0];
    expect(after.invite_token).not.toBe(before);
    expect(new Date(after.expires_at).getTime()).toBeGreaterThan(Date.now());
    expect(await audits('invite.renewed', id)).toHaveLength(1);
  });

  test.each(RUNS)('guards: duplicates 409, existing account 409, bad role/email 400, read_only role allowed, admin 403 (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    expect((await ownerAgent.post('/api/invites').send({ email: 'dupe@test.invalid', role: 'therapist' })).status).toBe(201);
    expect((await ownerAgent.post('/api/invites').send({ email: 'DUPE@test.invalid', role: 'therapist' })).status).toBe(409);
    expect((await ownerAgent.post('/api/invites').send({ email: owner.email, role: 'therapist' })).status).toBe(409);
    expect((await ownerAgent.post('/api/invites').send({ email: 'x@test.invalid', role: 'pre_employee' })).status).toBe(400);
    expect((await ownerAgent.post('/api/invites').send({ email: 'not-an-email', role: 'therapist' })).status).toBe(400);
    expect((await ownerAgent.post('/api/invites').send({ role: 'therapist' })).status).toBe(400);
    expect((await ownerAgent.post('/api/invites').send({ email: 'ro@test.invalid', role: 'read_only' })).status).toBe(201);
    const adminAgent = await login(await person('admin', org.id));
    expect((await adminAgent.post('/api/invites').send({ email: 'y@test.invalid', role: 'therapist' })).status).toBe(403);
    expect((await adminAgent.get('/api/invites')).status).toBe(403);
  });
});

// ═══ W12 — Case-note drafts: review, edit-after-approval, archive ══════════
async function seedDraft(userId, over = {}) {
  const { rows } = await db.pool.query(
    `INSERT INTO case_note_drafts
       (user_id, splose_patient_id, transcript, header, identify, session_details, note_body,
        style_version, provider_id, model_id, review_status)
     VALUES ($1, 'pt-1', 't', '{}'::jsonb, 'i', 's', $2, 'OPAL_CASE_NOTE_STYLE_V1', 'aws-bedrock', 'test-profile', 'review_required')
     RETURNING *`, [userId, over.noteBody || 'Original wording.']);
  return rows[0];
}

describe('W12 case-note draft review lifecycle', () => {
  test.each(RUNS)('approve → edit voids approval → re-approve; a later reject is refused (DECISION ACCOUNTS-11); audited each time (run %i)', async () => {
    const org = await seedOrganisation('Opal');
    const t = await person('therapist', org.id);
    const tAgent = await login(t);
    const d = await seedDraft(t.id);
    const ap = await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' });
    expect(ap.status).toBe(200);
    let row = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(row).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: t.id }));
    // a save that changes nothing keeps the approval
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ noteBody: 'Original wording.' })).status).toBe(200);
    expect((await db.pool.query('SELECT review_status FROM case_note_drafts WHERE id = $1', [d.id])).rows[0].review_status).toBe('approved');
    // a real change voids it
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ noteBody: 'Corrected.' })).status).toBe(200);
    row = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(row).toEqual(expect.objectContaining({ review_status: 'review_required', reviewed_by: null, note_body: 'Corrected.' }));
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' })).status).toBe(200);
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'rejected' })).status).toBe(409);
    expect(await audits('mobile.case_note_reviewed', d.id)).toHaveLength(2);
    const upd = await audits('mobile.case_note_updated', d.id);
    expect(upd).toHaveLength(2);
    expect(upd[1].metadata.approvalVoided).toBe(true);
    expect(JSON.stringify(upd)).not.toMatch(/Corrected|Original wording/);
  });

  test.each(RUNS)('guards: bad decision 400, empty edit 400, owner of the practice cannot read/edit/approve another therapist\'s draft (404) (run %i)', async () => {
    const org = await seedOrganisation('Opal');
    const t = await person('therapist', org.id);
    const owner = await person('owner', org.id);
    const tAgent = await login(t);
    const oAgent = await login(owner);
    const d = await seedDraft(t.id);
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'maybe' })).status).toBe(400);
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ noteBody: '   ' })).status).toBe(400);
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({})).status).toBe(400);
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ plan: [1, 2] })).status).toBe(400);
    expect((await oAgent.get(`/api/mobile/case-note-drafts/${d.id}`)).status).toBe(404);
    expect((await oAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ noteBody: 'owner edit' })).status).toBe(404);
    expect((await oAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' })).status).toBe(404);
    expect((await oAgent.delete(`/api/mobile/case-note-drafts/${d.id}`)).status).toBe(404);
    expect((await oAgent.get('/api/mobile/case-note-drafts')).body.caseNoteDrafts).toHaveLength(0);
    expect((await tAgent.get('/api/mobile/case-note-drafts/not-a-uuid')).status).toBe(404);
    expect((await request(srv).get('/api/mobile/case-note-drafts')).status).toBe(401);
    const row = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(row).toEqual(expect.objectContaining({ review_status: 'review_required', note_body: 'Original wording.' }));
  });

  test.each(RUNS)('archive resolves an unreviewed draft as rejected, is idempotent, and freezes the draft (run %i)', async () => {
    const org = await seedOrganisation('Opal');
    const t = await person('therapist', org.id);
    const tAgent = await login(t);
    const d = await seedDraft(t.id);
    expect((await tAgent.delete(`/api/mobile/case-note-drafts/${d.id}`)).status).toBe(200);
    const row = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(row).toEqual(expect.objectContaining({ status: 'archived', review_status: 'rejected', reviewed_by: t.id }));
    expect((await tAgent.delete(`/api/mobile/case-note-drafts/${d.id}`)).status).toBe(200);
    expect(await audits('mobile.case_note_archived', d.id)).toHaveLength(1);
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' })).status).toBe(409);
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ noteBody: 'late edit' })).status).toBe(409);
    expect((await tAgent.get('/api/mobile/case-note-drafts')).body.caseNoteDrafts).toHaveLength(0);
    // an approved draft keeps its outcome when archived
    const d2 = await seedDraft(t.id);
    await tAgent.post(`/api/mobile/case-note-drafts/${d2.id}/review`).send({ decision: 'approved' });
    await tAgent.delete(`/api/mobile/case-note-drafts/${d2.id}`);
    expect((await db.pool.query('SELECT review_status, status FROM case_note_drafts WHERE id = $1', [d2.id])).rows[0]).toEqual({ review_status: 'approved', status: 'archived' });
  });

  test.each(RUNS)('a deactivated therapist\'s drafts are kept (data preserved) and come back on restore (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    const d = await seedDraft(t.id);
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/deactivate`)).status).toBe(200);
    expect((await db.pool.query('SELECT status FROM case_note_drafts WHERE id = $1', [d.id])).rows[0].status).toBe('draft');
    expect((await ownerAgent.patch(`/api/admin/users/${t.id}/activate`)).status).toBe(200);
    const tAgent = await login(t);
    expect((await tAgent.get('/api/mobile/case-note-drafts')).body.caseNoteDrafts.map((x) => x.id)).toEqual([d.id]);
  });
});

// ═══ DECISION ACCOUNTS-11 — an approval is final unless the note is edited (owner, 7 Dec 2026) ═══
describe('DECISION ACCOUNTS-11 an approved case note is final unless edited', () => {
  async function approvedDraft() {
    const org = await seedOrganisation('Opal');
    const t = await person('therapist', org.id);
    const tAgent = await login(t);
    const d = await seedDraft(t.id);
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' })).status).toBe(200);
    const row = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    return { t, tAgent, d, row };
  }

  test.each(RUNS)('DECISION ACCOUNTS-11 approved → rejected is refused 409; decision, reviewer and reviewed_at kept; no review audit (run %i)', async () => {
    const { t, tAgent, d, row } = await approvedDraft();
    const r = await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'rejected' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/already approved/i);
    const after = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(after).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: t.id, status: 'draft' }));
    expect(after.reviewed_at.toISOString()).toBe(row.reviewed_at.toISOString());
    expect(await audits('mobile.case_note_reviewed', d.id)).toHaveLength(1);
  });

  test.each(RUNS)('DECISION ACCOUNTS-11 approved → approved is refused 409; reviewed_at not overwritten, also when two land together (run %i)', async () => {
    const { tAgent, d, row } = await approvedDraft();
    const [a, b] = await Promise.all([
      tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' }),
      tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'rejected' }),
    ]);
    expect([a.status, b.status]).toEqual([409, 409]);
    const after = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(after.review_status).toBe('approved');
    expect(after.reviewed_at.toISOString()).toBe(row.reviewed_at.toISOString());
    expect(await audits('mobile.case_note_reviewed', d.id)).toHaveLength(1);
  });

  test.each(RUNS)('DECISION ACCOUNTS-11 edit → back to review (audited, approval voided) → re-approve allowed → final again (run %i)', async () => {
    const { t, tAgent, d, row } = await approvedDraft();
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ noteBody: 'Amended wording.' })).status).toBe(200);
    let cur = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(cur).toEqual(expect.objectContaining({ review_status: 'review_required', reviewed_by: null, reviewed_at: null }));
    const upd = await audits('mobile.case_note_updated', d.id);
    expect(upd).toHaveLength(1);
    expect(upd[0].metadata.approvalVoided).toBe(true);
    const re = await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' });
    expect(re.status).toBe(200);
    cur = (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [d.id])).rows[0];
    expect(cur).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: t.id }));
    expect(cur.reviewed_at.getTime()).toBeGreaterThanOrEqual(row.reviewed_at.getTime());
    expect(await audits('mobile.case_note_reviewed', d.id)).toHaveLength(2);
    // and the new approval is final again
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'rejected' })).status).toBe(409);
    expect(await audits('mobile.case_note_reviewed', d.id)).toHaveLength(2);
  });

  test.each(RUNS)('DECISION ACCOUNTS-11 a rejected (unapproved) note can still be reconsidered and approved (run %i)', async () => {
    const org = await seedOrganisation('Opal');
    const t = await person('therapist', org.id);
    const tAgent = await login(t);
    const d = await seedDraft(t.id);
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'rejected' })).status).toBe(200);
    expect((await tAgent.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' })).status).toBe(200);
    expect((await db.pool.query('SELECT review_status FROM case_note_drafts WHERE id = $1', [d.id])).rows[0].review_status).toBe('approved');
  });
});

// ═══ W13 — Owner-vs-owner concurrency ══════════════════════════════════════
describe('W13 two owners act on each other at the same moment', () => {
  test.each(RUNS)('BUG ACCOUNTS-7 the practice is never left with zero active owners (run %i)', async () => {
    // A race: 5 attempts per run so one reproduction is not left to chance.
    const outcomes = [];
    for (let i = 0; i < 5; i++) {
      const org = await seedOrganisation('Opal ' + i);
      const o1 = await person('owner', org.id);
      const o2 = await person('owner', org.id);
      const a1 = await login(o1);
      const a2 = await login(o2);
      await Promise.all([
        a1.patch(`/api/admin/users/${o2.id}/role`).send({ role: 'therapist' }),
        a2.patch(`/api/admin/users/${o1.id}/role`).send({ role: 'therapist' }),
      ]);
      const { rows } = await db.pool.query(
        `SELECT COUNT(*)::int AS n FROM users WHERE organisation_id = $1 AND role = 'owner' AND is_active = TRUE AND account_status = 'active'`, [org.id]);
      outcomes.push(rows[0].n);
    }
    expect(outcomes.filter((n) => n < 1)).toEqual([]);
  });
});

// ═══ R1 — Retest round 1 probes (added by the auditor after the fixes) ═════
describe('R1 retest probes', () => {
  async function activeOwners(orgId) {
    const { rows } = await db.pool.query(
      `SELECT COUNT(*)::int AS n FROM users WHERE organisation_id = $1 AND role = 'owner' AND is_active = TRUE AND account_status = 'active'`, [orgId]);
    return rows[0].n;
  }

  test.each(RUNS)('ACCOUNTS-R1-1 a sole owner cannot demote / suspend / deactivate herself via an UPPER-CASE copy of her own id (run %i)', async () => {
    const seen = [];
    for (const [path, body] of [['role', { role: 'therapist' }], ['suspend', { reason: 'x' }], ['deactivate', {}]]) {
      await truncateAll();
      const { org, owner, ownerAgent } = await world();
      const r = await ownerAgent.patch(`/api/admin/users/${owner.id.toUpperCase()}/${path}`).send(body);
      seen.push({ path, status: r.status, owners: await activeOwners(org.id) });
    }
    expect(seen.filter((x) => x.owners !== 1 || x.status < 400)).toEqual([]);
  });

  test.each(RUNS)('ACCOUNTS-7 holds for concurrent suspend and deactivate as well as role (run %i)', async () => {
    const outcomes = [];
    for (const [p1, p2] of [['suspend', 'suspend'], ['deactivate', 'deactivate'], ['role', 'deactivate']]) {
      const org = await seedOrganisation('Opal ' + p1 + p2);
      const o1 = await person('owner', org.id);
      const o2 = await person('owner', org.id);
      const a1 = await login(o1); const a2 = await login(o2);
      const body = (p) => (p === 'role' ? { role: 'therapist' } : {});
      const [r1, r2] = await Promise.all([
        a1.patch(`/api/admin/users/${o2.id}/${p1}`).send(body(p1)),
        a2.patch(`/api/admin/users/${o1.id}/${p2}`).send(body(p2)),
      ]);
      outcomes.push({ p1, p2, owners: await activeOwners(org.id), codes: [r1.status, r2.status].sort() });
    }
    for (const o of outcomes) expect(o.owners).toBeGreaterThanOrEqual(1);
  });

  test.each(RUNS)('ACCOUNTS-2 org scoping: cross-org owner gets 404 for role/approve/suspend/activate/deactivate/release-outlook and target unchanged (run %i)', async () => {
    const { ownerAgent } = await world();
    const other = await seedOrganisation('Elsewhere');
    const victim = await person('therapist', other.id);
    const pend = await person('therapist', other.id, { account_status: 'pending_approval', is_active: false });
    const before = await userRow(victim.id);
    const calls = [
      ['patch', `/api/admin/users/${victim.id}/role`, { role: 'admin' }],
      ['patch', `/api/admin/users/${pend.id}/approve`, {}],
      ['patch', `/api/admin/users/${victim.id}/suspend`, {}],
      ['patch', `/api/admin/users/${victim.id}/deactivate`, {}],
      ['post', `/api/admin/users/${victim.id}/release-outlook`, {}],
    ];
    for (const [m, u, b] of calls) expect([u, (await ownerAgent[m](u).send(b)).status]).toEqual([u, 404]);
    await db.pool.query(`UPDATE users SET account_status='suspended', is_active=FALSE WHERE id=$1`, [victim.id]);
    expect((await ownerAgent.patch(`/api/admin/users/${victim.id}/activate`)).status).toBe(404);
    const after = await userRow(victim.id);
    expect(after.role).toBe(before.role);
    expect((await userRow(pend.id)).account_status).toBe('pending_approval');
  });

  test.each(RUNS)('ACCOUNTS-5 calendar/therapist 500s carry no DB text; malformed profile id 404 for GET and PUT (run %i)', async () => {
    const { ownerAgent } = await world();
    for (const m of ['get', 'put']) {
      const r = await ownerAgent[m]('/api/therapists/not-a-uuid').send({ displayName: 'x' });
      expect(r.status).toBe(404);
      expect(JSON.stringify(r.body)).not.toMatch(/uuid|syntax/i);
    }
  });
});

// ═══ R2 — Retest round 2 probes (added by the auditor after fix 2c749ad) ════
describe('R2 retest probes', () => {
  async function activeOwners(orgId) {
    const { rows } = await db.pool.query(
      `SELECT COUNT(*)::int AS n FROM users WHERE organisation_id = $1 AND role = 'owner' AND is_active = TRUE AND account_status = 'active'`, [orgId]);
    return rows[0].n;
  }
  function mixedCase(id) {
    return id.split('').map((ch, i) => (i % 2 ? ch.toUpperCase() : ch)).join('');
  }

  test.each(RUNS)('R2 a mixed-case copy of the caller own id is refused with 400 for role / suspend / deactivate (run %i)', async () => {
    const seen = [];
    for (const [path, body] of [['role', { role: 'therapist' }], ['suspend', { reason: 'x' }], ['deactivate', {}]]) {
      await truncateAll();
      const { org, owner, ownerAgent } = await world();
      const r = await ownerAgent.patch(`/api/admin/users/${mixedCase(owner.id)}/${path}`).send(body);
      seen.push({ path, status: r.status, owners: await activeOwners(org.id) });
    }
    expect(seen).toEqual([
      { path: 'role', status: 400, owners: 1 },
      { path: 'suspend', status: 400, owners: 1 },
      { path: 'deactivate', status: 400, owners: 1 },
    ]);
  });

  test.each(RUNS)('R2 with two owners, an UPPER-CASE id of the OTHER owner still works and the survivor cannot then remove herself (run %i)', async () => {
    const { org, owner, ownerAgent } = await world();
    const o2 = await person('owner', org.id);
    const r = await ownerAgent.patch(`/api/admin/users/${o2.id.toUpperCase()}/role`).send({ role: 'therapist' });
    expect(r.status).toBe(200);
    expect((await userRow(o2.id)).role).toBe('therapist');
    expect(await activeOwners(org.id)).toBe(1);
    // audit row carries the canonical lower-case id
    expect((await audits('user.role_changed', o2.id)).length + (await audits('role.changed', o2.id)).length + (await db.pool.query(
      `SELECT 1 FROM audit_logs WHERE target_id = $1`, [o2.id])).rows.length).toBeGreaterThan(0);
    expect((await db.pool.query(`SELECT 1 FROM audit_logs WHERE target_id = $1`, [o2.id.toUpperCase()])).rows.length).toBe(0);
    for (const p of ['role', 'suspend', 'deactivate']) {
      const s = await ownerAgent.patch(`/api/admin/users/${owner.id.toUpperCase()}/${p}`).send(p === 'role' ? { role: 'admin' } : {});
      expect([p, s.status]).toEqual([p, 400]);
    }
    expect(await activeOwners(org.id)).toBe(1);
  });

  test.each(RUNS)('R2 UPPER-CASE ids for suspend -> activate -> deactivate of a therapist behave as lower-case (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const t = await person('therapist', org.id);
    const U = t.id.toUpperCase();
    expect((await ownerAgent.patch(`/api/admin/users/${U}/suspend`).send({ reason: 'r' })).status).toBe(200);
    expect((await userRow(t.id)).account_status).toBe('suspended');
    expect((await ownerAgent.patch(`/api/admin/users/${U}/activate`)).status).toBe(200);
    expect((await userRow(t.id)).account_status).toBe('active');
    expect((await ownerAgent.patch(`/api/admin/users/${U}/deactivate`).send({})).status).toBe(200);
    expect((await userRow(t.id)).is_active).toBe(false);
    expect((await ownerAgent.patch(`/api/admin/users/${U}/deactivate`).send({})).status).toBe(409);
  });

  test.each(RUNS)('R2 the Contractor switch refuses an owner target even with an UPPER-CASE id (run %i)', async () => {
    const { owner, ownerAgent } = await world();
    const r = await ownerAgent.patch(`/api/admin/users/${owner.id.toUpperCase()}/employment-type`).send({ employmentType: 'contractor' });
    expect(r.status).toBe(409); // ACCOUNTS-12: refused clearly, not hidden as 404
    expect((await userRow(owner.id)).employment_type).not.toBe('contractor');
  });
});

// ═══ DECISION ACCOUNTS-10 — a leaver's unreviewed case-note drafts ═════════
// Owner decision 7 Dec 2026: the owner can approve, reassign (to an active,
// non-contractor therapist in the same practice) or archive the unreviewed
// drafts of a suspended or deactivated author. Owner only, same practice
// only, leavers only; every action audited with actor, original and new author.
describe('DECISION ACCOUNTS-10 owner resolves a leaver\'s unreviewed drafts', () => {
  async function interaction(userId) {
    const { rows } = await db.pool.query(
      `INSERT INTO ai_interactions (user_id, feature, classification, review_status)
       VALUES ($1, 'case_note_generation', 'clinical', 'review_required') RETURNING id`, [userId]);
    return rows[0].id;
  }
  async function leaverWorld(status = 'deactivated') {
    const w = await world();
    const leaver = await person('therapist', w.org.id, { name: 'Lea Leaver' });
    const iid = await interaction(leaver.id);
    const d = await seedDraft(leaver.id);
    await db.pool.query(`UPDATE case_note_drafts SET ai_interaction_id = $2, organisation_id = $3, header = '{"clientName":"Cli Ent"}'::jsonb WHERE id = $1`, [d.id, iid, w.org.id]);
    await db.pool.query(`UPDATE users SET account_status = $2, is_active = FALSE WHERE id = $1`, [leaver.id, status]);
    return { ...w, leaver, draft: d, iid };
  }
  const draftRow = async (id) => (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [id])).rows[0];
  const interactionRow = async (id) => (await db.pool.query('SELECT * FROM ai_interactions WHERE id = $1', [id])).rows[0];

  test.each(RUNS)('list: owner sees a deactivated author\'s unreviewed drafts + eligible assignees only; viewing audited (run %i)', async () => {
    const { org, owner, ownerAgent, leaver, draft } = await leaverWorld();
    const good = await person('therapist', org.id, { name: 'Gina Good' });
    const contractor = await person('therapist', org.id, { name: 'Con Tractor' });
    await db.pool.query(`UPDATE users SET employment_type = 'contractor' WHERE id = $1`, [contractor.id]);
    await person('read_only', org.id, { name: 'Rhea Readonly' });
    await person('admin', org.id, { name: 'Adam Admin' });
    await person('therapist', org.id, { name: 'Gone Too', account_status: 'deactivated', is_active: false });
    // Reviewed / archived drafts of the leaver are not listed.
    const approved = await seedDraft(leaver.id);
    await db.pool.query(`UPDATE case_note_drafts SET review_status = 'approved', reviewed_by = $2, reviewed_at = NOW() WHERE id = $1`, [approved.id, leaver.id]);
    const archived = await seedDraft(leaver.id);
    await db.pool.query(`UPDATE case_note_drafts SET status = 'archived' WHERE id = $1`, [archived.id]);

    const r = await ownerAgent.get(`/api/admin/leaver-case-notes?userId=${leaver.id}`);
    expect(r.status).toBe(200);
    expect(r.body.drafts.map((d) => d.id)).toEqual([draft.id]);
    expect(r.body.drafts[0]).toEqual(expect.objectContaining({ noteBody: 'Original wording.', author: expect.objectContaining({ id: leaver.id, accountStatus: 'deactivated' }) }));
    expect(r.body.assignees.map((a) => a.id)).toEqual([good.id]);
    const all = await ownerAgent.get('/api/admin/leaver-case-notes');
    expect(all.status).toBe(200);
    expect(all.body.drafts.map((d) => d.id)).toEqual([draft.id]);
    const a = await audits('case_note.leaver_drafts_viewed');
    expect(a).toHaveLength(2);
    expect(a[0].actor_user_id).toBe(owner.id);
    expect(a[0].metadata).toEqual(expect.objectContaining({ authorId: leaver.id, count: 1 }));
  });

  test.each(RUNS)('approve: owner becomes reviewer on draft and interaction; audited with original author; second approve 409 (run %i)', async () => {
    const { owner, ownerAgent, leaver, draft, iid } = await leaverWorld('suspended');
    const r = await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/approve`);
    expect(r.status).toBe(200);
    expect(r.body.caseNoteDraft.reviewStatus).toBe('approved');
    expect(await draftRow(draft.id)).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: owner.id, status: 'draft', user_id: leaver.id }));
    expect(await interactionRow(iid)).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: owner.id }));
    const a = await audits('case_note.leaver_draft_approved', draft.id);
    expect(a).toHaveLength(1);
    expect(a[0].actor_user_id).toBe(owner.id);
    expect(a[0].metadata).toEqual(expect.objectContaining({ originalAuthorId: leaver.id, newAuthorId: null, interactionSynced: true }));
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/approve`)).status).toBe(409);
    expect(await audits('case_note.leaver_draft_approved', draft.id)).toHaveLength(1);
  });

  test.each(RUNS)('archive: archived and resolved as rejected by the owner; audited; then 409 (run %i)', async () => {
    const { owner, ownerAgent, leaver, draft, iid } = await leaverWorld();
    const r = await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/archive`);
    expect(r.status).toBe(200);
    expect(await draftRow(draft.id)).toEqual(expect.objectContaining({ status: 'archived', review_status: 'rejected', reviewed_by: owner.id }));
    expect(await interactionRow(iid)).toEqual(expect.objectContaining({ review_status: 'rejected', reviewed_by: owner.id }));
    const a = await audits('case_note.leaver_draft_archived', draft.id);
    expect(a).toHaveLength(1);
    expect(a[0].metadata).toEqual(expect.objectContaining({ originalAuthorId: leaver.id, newAuthorId: null }));
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/archive`)).status).toBe(409);
  });

  test.each(RUNS)('reassign: the draft becomes the new therapist\'s to edit and approve; interaction follows; audited with all three ids (run %i)', async () => {
    const { org, owner, ownerAgent, leaver, draft, iid } = await leaverWorld();
    const t = await person('therapist', org.id, { name: 'Nina New' });
    const r = await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/reassign`).send({ toUserId: t.id });
    expect(r.status).toBe(200);
    expect(r.body.caseNoteDraft).toEqual(expect.objectContaining({ reassignedFromUserId: leaver.id, reviewStatus: 'review_required' }));
    expect(await draftRow(draft.id)).toEqual(expect.objectContaining({ user_id: t.id, reassigned_from_user_id: leaver.id, reassigned_by: owner.id, status: 'draft' }));
    const a = await audits('case_note.leaver_draft_reassigned', draft.id);
    expect(a).toHaveLength(1);
    expect(a[0].actor_user_id).toBe(owner.id);
    expect(a[0].metadata).toEqual(expect.objectContaining({ originalAuthorId: leaver.id, newAuthorId: t.id }));
    // Owner can no longer act: the draft now belongs to an active therapist.
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/approve`)).status).toBe(403);
    // The new author sees, edits and approves it; the leaver's interaction syncs.
    const tAgent = await login(t);
    expect((await tAgent.get('/api/mobile/case-note-drafts')).body.caseNoteDrafts.map((d) => d.id)).toContain(draft.id);
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${draft.id}`).send({ noteBody: 'Finished by Nina.' })).status).toBe(200);
    const ap = await tAgent.post(`/api/mobile/case-note-drafts/${draft.id}/review`).send({ decision: 'approved' });
    expect(ap.status).toBe(200);
    expect(await draftRow(draft.id)).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: t.id, note_body: 'Finished by Nina.' }));
    expect(await interactionRow(iid)).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: t.id }));
    expect((await audits('mobile.case_note_reviewed', draft.id))[0].metadata).toEqual(expect.objectContaining({ interactionSynced: true }));
    // An edit after approval voids it on the leaver's interaction too.
    expect((await tAgent.patch(`/api/mobile/case-note-drafts/${draft.id}`).send({ noteBody: 'Changed again.' })).status).toBe(200);
    expect((await interactionRow(iid)).review_status).toBe('review_required');
  });

  test.each(RUNS)('reassign refused: deactivated, suspended, contractor, read_only, admin, other practice, malformed, missing (run %i)', async () => {
    const { org, ownerAgent, leaver, draft } = await leaverWorld();
    const other = await seedOrganisation('Elsewhere');
    const bad = {
      deactivated: await person('therapist', org.id, { account_status: 'deactivated', is_active: false }),
      suspended: await person('therapist', org.id, { account_status: 'suspended', is_active: false }),
      contractor: await person('therapist', org.id),
      read_only: await person('read_only', org.id),
      admin: await person('admin', org.id),
    };
    await db.pool.query(`UPDATE users SET employment_type = 'contractor' WHERE id = $1`, [bad.contractor.id]);
    for (const [label, u] of Object.entries(bad)) {
      const r = await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/reassign`).send({ toUserId: u.id });
      expect([label, r.status, r.body.code]).toEqual([label, 409, 'assignee_not_eligible']);
    }
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/reassign`).send({ toUserId: leaver.id })).status).toBe(409);
    const foreign = await person('therapist', other.id);
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/reassign`).send({ toUserId: foreign.id })).status).toBe(404);
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/reassign`).send({ toUserId: 'nope' })).status).toBe(400);
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/reassign`).send({})).status).toBe(400);
    expect(await draftRow(draft.id)).toEqual(expect.objectContaining({ user_id: leaver.id, reassigned_from_user_id: null }));
    expect(await audits('case_note.leaver_draft_reassigned')).toHaveLength(0);
  });

  test.each(RUNS)('403/404: non-owner roles 403, anonymous 401, active author 403, other practice 404, malformed id 404 (run %i)', async () => {
    const { org, ownerAgent, draft } = await leaverWorld();
    for (const role of ['admin', 'therapist', 'read_only']) {
      const a = await login(await person(role, org.id));
      expect((await a.get('/api/admin/leaver-case-notes')).status).toBe(403);
      for (const act of ['approve', 'archive', 'reassign']) {
        expect((await a.post(`/api/admin/leaver-case-notes/${draft.id}/${act}`).send({})).status).toBe(403);
      }
    }
    expect((await request(srv).get('/api/admin/leaver-case-notes')).status).toBe(401);
    // An active therapist's drafts stay author-only.
    const active = await person('therapist', org.id);
    const own = await seedDraft(active.id);
    expect((await ownerAgent.get(`/api/admin/leaver-case-notes?userId=${active.id}`)).status).toBe(403);
    for (const act of ['approve', 'archive']) {
      const r = await ownerAgent.post(`/api/admin/leaver-case-notes/${own.id}/${act}`);
      expect([act, r.status, r.body.code]).toEqual([act, 403, 'author_active']);
    }
    const t2 = await person('therapist', org.id);
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${own.id}/reassign`).send({ toUserId: t2.id })).status).toBe(403);
    expect((await ownerAgent.get('/api/admin/leaver-case-notes')).body.drafts.map((d) => d.id)).not.toContain(own.id);
    // Another practice's leaver: invisible and untouchable.
    const other = await seedOrganisation('Elsewhere');
    const foreignLeaver = await person('therapist', other.id, { account_status: 'deactivated', is_active: false });
    const foreignDraft = await seedDraft(foreignLeaver.id);
    expect((await ownerAgent.get(`/api/admin/leaver-case-notes?userId=${foreignLeaver.id}`)).status).toBe(404);
    for (const act of ['approve', 'archive', 'reassign']) {
      expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${foreignDraft.id}/${act}`).send({ toUserId: t2.id })).status).toBe(404);
    }
    expect((await ownerAgent.get('/api/admin/leaver-case-notes')).body.drafts.map((d) => d.id)).toEqual([draft.id]);
    expect((await ownerAgent.post('/api/admin/leaver-case-notes/not-a-uuid/approve')).status).toBe(404);
    expect((await ownerAgent.get('/api/admin/leaver-case-notes?userId=not-a-uuid')).status).toBe(404);
    expect(await draftRow(own.id)).toEqual(expect.objectContaining({ review_status: 'review_required', status: 'draft' }));
    expect(await draftRow(foreignDraft.id)).toEqual(expect.objectContaining({ review_status: 'review_required', status: 'draft' }));
  });

  test.each(RUNS)('a re-activated author takes their drafts back: owner actions then 403 (run %i)', async () => {
    const { ownerAgent, leaver, draft } = await leaverWorld('suspended');
    expect((await ownerAgent.patch(`/api/admin/users/${leaver.id}/activate`)).status).toBe(200);
    expect((await ownerAgent.post(`/api/admin/leaver-case-notes/${draft.id}/approve`)).status).toBe(403);
    expect((await draftRow(draft.id)).review_status).toBe('review_required');
  });
});

// ═══ D1 — decisions retest round 1 probes (auditor, 7 Dec 2026; uncommitted) ═══
describe('D1 decisions retest probes', () => {
  async function leaver(w, status = 'deactivated', over = {}) {
    const l = await person('therapist', w.org.id, { name: 'Lea Leaver' });
    const d = await seedDraft(l.id);
    if (over.linkedEvent) {
      const { rows: [ev] } = await db.pool.query(
        `INSERT INTO events (user_id, title, start_time, end_time, event_type)
         VALUES ($1, 'Session', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 hour', 'therapy') RETURNING id`, [l.id]);
      await db.pool.query('UPDATE case_note_drafts SET linked_event_id = $2 WHERE id = $1', [d.id, ev.id]);
    }
    if (over.reviewStatus) await db.pool.query('UPDATE case_note_drafts SET review_status = $2 WHERE id = $1', [d.id, over.reviewStatus]);
    await db.pool.query('UPDATE users SET account_status = $2, is_active = FALSE WHERE id = $1', [l.id, status]);
    return { l, d };
  }
  const draftRow = async (id) => (await db.pool.query('SELECT * FROM case_note_drafts WHERE id = $1', [id])).rows[0];
  const sorted = (rs) => rs.map((r) => r.status).sort();

  test.each(RUNS)('D1 ACCOUNTS-10 double submission: approve x2, approve+archive, reassign to two therapists — exactly one lands, one audit (run %i)', async () => {
    const w = await world();
    const { d: d1 } = await leaver(w);
    expect(sorted(await Promise.all([1, 2].map(() => w.ownerAgent.post(`/api/admin/leaver-case-notes/${d1.id}/approve`))))).toEqual([200, 409]);
    expect(await audits('case_note.leaver_draft_approved', d1.id)).toHaveLength(1);
    const { d: d2 } = await leaver(w, 'suspended');
    const mixed = await Promise.all([
      w.ownerAgent.post(`/api/admin/leaver-case-notes/${d2.id}/approve`),
      w.ownerAgent.post(`/api/admin/leaver-case-notes/${d2.id}/archive`),
    ]);
    expect(sorted(mixed)).toEqual([200, 409]);
    const r2 = await draftRow(d2.id);
    if (mixed[0].status === 200) expect(r2).toEqual(expect.objectContaining({ review_status: 'approved', status: 'draft' }));
    else expect(r2).toEqual(expect.objectContaining({ review_status: 'rejected', status: 'archived' }));
    const n = (await audits('case_note.leaver_draft_approved', d2.id)).length + (await audits('case_note.leaver_draft_archived', d2.id)).length;
    expect(n).toBe(1);
    const { d: d3 } = await leaver(w);
    const a = await person('therapist', w.org.id); const b = await person('therapist', w.org.id);
    const rs = await Promise.all([a, b].map((t) => w.ownerAgent.post(`/api/admin/leaver-case-notes/${d3.id}/reassign`).send({ toUserId: t.id })));
    expect(sorted(rs)).toEqual([200, 409]);
    expect([a.id, b.id]).toContain((await draftRow(d3.id)).user_id);
    expect(await audits('case_note.leaver_draft_reassigned', d3.id)).toHaveLength(1);
  });

  test.each(RUNS)('D1 ACCOUNTS-10 ai_generated drafts are in scope; pending/active authors are not; reassigned event-linked draft works for the new author (run %i)', async () => {
    const w = await world();
    const { d: gen } = await leaver(w, 'deactivated', { reviewStatus: 'ai_generated' });
    expect((await w.ownerAgent.get('/api/admin/leaver-case-notes')).body.drafts.map((x) => x.id)).toContain(gen.id);
    expect((await w.ownerAgent.post(`/api/admin/leaver-case-notes/${gen.id}/approve`)).status).toBe(200);
    const pend = await person('therapist', w.org.id, { account_status: 'pending_approval' });
    const pd = await seedDraft(pend.id);
    expect((await w.ownerAgent.post(`/api/admin/leaver-case-notes/${pd.id}/approve`)).status).toBe(403);
    const { l, d } = await leaver(w, 'deactivated', { linkedEvent: true });
    const nt = await person('therapist', w.org.id);
    expect((await w.ownerAgent.post(`/api/admin/leaver-case-notes/${d.id}/reassign`).send({ toUserId: nt.id })).status).toBe(200);
    const ag = await login(nt);
    expect((await ag.get(`/api/mobile/case-note-drafts/${d.id}`)).status).toBe(200);
    expect((await ag.patch(`/api/mobile/case-note-drafts/${d.id}`).send({ noteBody: 'Nina finished it.' })).status).toBe(200);
    expect((await ag.delete(`/api/mobile/case-note-drafts/${d.id}`)).status).toBe(200);
    expect(await draftRow(d.id)).toEqual(expect.objectContaining({ status: 'archived', reviewed_by: nt.id, reassigned_from_user_id: l.id }));
    // the leaver, restored later, does not get the handed-over draft back
    expect((await w.ownerAgent.patch(`/api/admin/users/${l.id}/activate`)).status).toBe(200);
    const la = await login(l);
    expect((await la.get('/api/mobile/case-note-drafts')).body.caseNoteDrafts.map((x) => x.id)).not.toContain(d.id);
    expect((await la.get(`/api/mobile/case-note-drafts/${d.id}`)).status).toBe(404);
  });

  test.each(RUNS)('D1 ACCOUNTS-10 owner-approved leaver draft is final for the restored author (ACCOUNTS-11 holds); another practice\'s owner sees nothing (run %i)', async () => {
    const w = await world();
    const { l, d } = await leaver(w, 'suspended');
    expect((await w.ownerAgent.post(`/api/admin/leaver-case-notes/${d.id}/approve`)).status).toBe(200);
    expect((await w.ownerAgent.patch(`/api/admin/users/${l.id}/activate`)).status).toBe(200);
    const la = await login(l);
    expect((await la.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'rejected' })).status).toBe(409);
    expect(await draftRow(d.id)).toEqual(expect.objectContaining({ review_status: 'approved', reviewed_by: w.owner.id }));
    const other = await seedOrganisation('Elsewhere');
    const o2 = await person('owner', other.id);
    const o2a = await login(o2);
    const { d: d2 } = await leaver(w);
    const lst = await o2a.get('/api/admin/leaver-case-notes');
    expect(lst.status).toBe(200);
    expect(lst.body.drafts).toHaveLength(0);
    expect(lst.body.assignees.map((x) => x.id)).not.toContain(w.owner.id);
    expect((await o2a.post(`/api/admin/leaver-case-notes/${d2.id}/archive`)).status).toBe(404);
    expect((await draftRow(d2.id)).status).toBe('draft');
  });

  test.each(RUNS)('D1 ACCOUNTS-11 concurrent approve from review → one 200 one 409; another therapist 404; bad decision 400 (run %i)', async () => {
    const org = await seedOrganisation('Opal');
    const t = await person('therapist', org.id);
    const ta = await login(t);
    const d = await seedDraft(t.id);
    const rs = await Promise.all([1, 2].map(() => ta.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'approved' })));
    expect(sorted(rs)).toEqual([200, 409]);
    expect(await audits('mobile.case_note_reviewed', d.id)).toHaveLength(1);
    const t2a = await login(await person('therapist', org.id));
    expect((await t2a.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: 'rejected' })).status).toBe(404);
    expect((await ta.post(`/api/mobile/case-note-drafts/${d.id}/review`).send({ decision: '' })).status).toBe(400);
    expect((await draftRow(d.id)).review_status).toBe('approved');
  });

  test.each(RUNS)('D1 ACCOUNTS-12 other practice 404, bad type 400, malformed id 404, non-owner 403, double submit idempotent, suspended therapist allowed (run %i)', async () => {
    const { org, ownerAgent } = await world();
    const sw = (ag, id, employmentType) => ag.patch(`/api/admin/users/${id}/employment-type`).send({ employmentType });
    const other = await seedOrganisation('Elsewhere');
    const ft = await person('therapist', other.id);
    expect((await sw(ownerAgent, ft.id, 'contractor')).status).toBe(404);
    expect((await userRow(ft.id)).employment_type).toBe('full_time');
    const t = await person('therapist', org.id);
    expect((await sw(ownerAgent, t.id, 'freelance')).status).toBe(400);
    expect((await sw(ownerAgent, 'nope', 'contractor')).status).toBe(404);
    for (const role of ['admin', 'therapist', 'read_only']) {
      const ag = await login(await person(role, org.id));
      expect((await sw(ag, t.id, 'contractor')).status).toBe(403);
    }
    expect(sorted(await Promise.all([1, 2].map(() => sw(ownerAgent, t.id, 'contractor'))))).toEqual([200, 200]);
    expect((await userRow(t.id)).employment_type).toBe('contractor');
    const s = await person('therapist', org.id, { account_status: 'suspended' });
    expect((await sw(ownerAgent, s.id, 'contractor')).status).toBe(200);
    // demote/deactivate racing the switch: write guard holds
    const r = await person('therapist', org.id);
    await db.pool.query(`UPDATE users SET account_status = 'deactivated', is_active = FALSE WHERE id = $1`, [r.id]);
    expect((await sw(ownerAgent, r.id, 'contractor')).body.code).toBe('contractor_therapists_only');
  });
});

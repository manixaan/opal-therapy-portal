'use strict';

/**
 * Contractor timesheets over real Postgres (migration 102, spec 3 Dec 2026).
 * Grid editing (T8–T11, T13), the workflow (W1–W10), the Contractor /
 * Full time switch (S1, S2) and the owner-only guards (A5).
 */

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool, listen, closeServers } = require('./helpers');

const PASSWORD = 'TimesheetPass1';

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../app-routes'));
  app.use('/', require('../../timesheet-routes'));
  return app;
}

async function login(app, overrides) {
  const u = await seedUser({ password_hash: await bcrypt.hash(PASSWORD, 4), ...overrides });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: u.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user: u };
}

// A Monday well in the past, Perth-local.
const WEEK = '2026-11-02';
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();
const dayOf = n => new Date(Date.parse(WEEK + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

async function block(user, { date, start = '09:00', minutes = 60, type = 'therapy', booking }) {
  const s = utc(date, start);
  const e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [ev] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, event_type, status, client_id, client_name, custom_metadata, organisation_id)
     VALUES ($1, 'Block', $2, $3, $4, 'confirmed', $5, $6, $7, $8) RETURNING id`,
    [user.id, s, e, type, booking && booking.group === 'direct' ? booking.clientId : null,
      booking && booking.group === 'direct' ? booking.clientName : null,
      JSON.stringify(booking ? { booking } : {}), user.organisation_id]);
  return ev.id;
}

let app, org, owner, hui;
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  app = await listen(buildApp());
  org = await seedOrganisation('Opal');
  owner = await login(app, { role: 'owner', organisation_id: org.id, name: 'Ann Owner' });
  hui = await login(app, { role: 'therapist', organisation_id: org.id, name: 'Hui Hui Lim' });
  await db.pool.query(`UPDATE users SET employment_type = 'contractor' WHERE id = $1`, [hui.user.id]);
});
afterEach(closeServers);
afterAll(closePool);

async function openWeek(agent = hui.agent, date = WEEK) {
  const res = await agent.get(`/api/timesheets/me/week?date=${date}`);
  expect(res.status).toBe(200);
  return res.body.timesheet;
}
/** Give a sheet one hour of Admin on Monday — an empty sheet cannot be submitted (TIMESHEETS-3). */
async function withHours(s, agent = hui.agent) {
  const { body } = await agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' });
  await agent.put(`/api/timesheets/${s.id}/lines/${body.lineId}/days/0`).send({ hours: 1 }).expect(200);
  return s;
}
const lineOf = (sheet, clientId, activity) => {
  const lines = clientId ? (sheet.clients.find(c => c.clientId === clientId) || { lines: [] }).lines : sheet.overheads;
  return lines.find(l => l.activity === activity);
};

describe('grid', () => {
  test('T1 — pre-filled from the week\'s blocks and travel legs, under client / activity / day', async () => {
    const e1 = await block(hui.user, { date: dayOf(0), minutes: 90, booking: { kind: 'assessment', group: 'direct', clientId: '111', clientName: 'Client A' } });
    await block(hui.user, { date: dayOf(0), start: '11:00', minutes: 35, type: 'report', booking: { kind: 'case-noting', group: 'nf2f', clientId: '111', clientName: 'Client A', clients: [{ clientId: '111', clientName: 'Client A' }] } });
    await block(hui.user, { date: dayOf(2), minutes: 60, type: 'admin' });
    await db.pool.query(
      `INSERT INTO calendar_travel_legs (user_id, local_date, origin_canon, destination_canon, origin, destination, minutes, owner_event_id, side)
       VALUES ($1, $2, 'home', 'a', 'Home', 'A', 30, $3, 'before')`, [hui.user.id, dayOf(0), e1]);
    // Another person's block never reaches her sheet.
    await block(owner.user, { date: dayOf(1), booking: { kind: 'therapy', group: 'direct', clientId: '999', clientName: 'Not hers' } });

    const s = await openWeek();
    expect(s.status).toBe('draft');
    expect(s.clients.map(c => c.clientName)).toEqual(['Client A']);
    expect(lineOf(s, '111', 'Assessment').hours).toEqual([1.5, 0, 0, 0, 0, 0, 0]);
    expect(lineOf(s, '111', 'Case noting').hours).toEqual([0.58, 0, 0, 0, 0, 0, 0]);
    expect(lineOf(s, '111', 'Travel').hours).toEqual([0.5, 0, 0, 0, 0, 0, 0]);
    expect(lineOf(s, null, 'Admin').hours).toEqual([0, 0, 1, 0, 0, 0, 0]);
    expect(s.totals).toEqual({ days: [2.58, 0, 1, 0, 0, 0, 0], week: 3.58 });
    expect(JSON.stringify(s)).not.toMatch(/rate|price|amount|\$/i); // T7
  });

  test('T2 — an empty week is an empty grid with 0.00 totals', async () => {
    const s = await openWeek();
    expect(s.clients).toEqual([]);
    expect(s.overheads).toEqual([]);
    expect(s.totals).toEqual({ days: [0, 0, 0, 0, 0, 0, 0], week: 0 });
  });

  test('T8 / T12 — an edited cell saves and the totals follow; her edit survives a calendar change', async () => {
    const id = await block(hui.user, { date: dayOf(1), minutes: 60, booking: { kind: 'therapy', group: 'direct', clientId: '222', clientName: 'Client B' } });
    let s = await openWeek();
    const line = lineOf(s, '222', 'Direct session');
    const r = await hui.agent.put(`/api/timesheets/${s.id}/lines/${line.id}/days/1`).send({ hours: '1.25' });
    expect(r.status).toBe(200);
    expect(lineOf(r.body.timesheet, '222', 'Direct session').hours[1]).toBe(1.25);
    expect(r.body.timesheet.totals).toEqual({ days: [0, 1.25, 0, 0, 0, 0, 0], week: 1.25 });

    // The session moves to Wednesday: her Tuesday edit stays, Wednesday refills.
    await db.pool.query(`UPDATE events SET start_time = $2, end_time = $3 WHERE id = $1`, [id, utc(dayOf(2), '09:00'), utc(dayOf(2), '10:00')]);
    s = await openWeek();
    expect(lineOf(s, '222', 'Direct session').hours).toEqual([0, 1.25, 1, 0, 0, 0, 0]);
    expect(s.totals.week).toBe(2.25);
  });

  test('T9 / T10 / T11 — new lines under a client and under Overheads; resource preparation in both, separately', async () => {
    await block(hui.user, { date: dayOf(0), booking: { kind: 'therapy', group: 'direct', clientId: '111', clientName: 'Client A' } });
    let s = await openWeek();
    let r = await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: '111', activity: 'Resource preparation' });
    expect(r.status).toBe(200);
    const clientLine = r.body.lineId;
    r = await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: null, activity: 'Resource preparation' });
    expect(r.status).toBe(200);
    const overheadLine = r.body.lineId;
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${clientLine}/days/3`).send({ hours: 0.5 }).expect(200);
    r = await hui.agent.put(`/api/timesheets/${s.id}/lines/${overheadLine}/days/4`).send({ hours: 0.75 }).expect(200);
    s = r.body.timesheet;
    expect(lineOf(s, '111', 'Resource preparation').hours[3]).toBe(0.5);
    expect(lineOf(s, null, 'Resource preparation').hours[4]).toBe(0.75);
    expect(s.totals.week).toBe(2.25);
    const { rows } = await db.pool.query(`SELECT client_id FROM timesheet_lines WHERE id = $1`, [overheadLine]);
    expect(rows[0].client_id).toBeNull();
    // A client she has not worked with this week, and a free-text activity, are refused.
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: '999', activity: 'Admin' })).status).toBe(400);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: null, activity: 'Coffee' })).status).toBe(400);
    // Her own line can be deleted; an auto-filled one cannot.
    expect((await hui.agent.delete(`/api/timesheets/${s.id}/lines/${overheadLine}`)).status).toBe(200);
    const auto = lineOf(s, '111', 'Direct session');
    expect((await hui.agent.delete(`/api/timesheets/${s.id}/lines/${auto.id}`)).status).toBe(409);
  });

  test('T13 — text or a negative number is refused and the previous value kept', async () => {
    let s = await openWeek();
    const { body } = await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' });
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${body.lineId}/days/0`).send({ hours: 2 }).expect(200);
    for (const bad of ['two', '-1', -0.25, '', null, '30']) {
      const r = await hui.agent.put(`/api/timesheets/${s.id}/lines/${body.lineId}/days/0`).send({ hours: bad });
      expect(r.status).toBe(400);
    }
    s = await openWeek();
    expect(lineOf(s, null, 'Admin').hours[0]).toBe(2);
  });
});

describe('workflow', () => {
  async function submitted() {
    const s = await openWeek();
    const { body } = await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' });
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${body.lineId}/days/0`).send({ hours: 1 }).expect(200);
    const r = await hui.agent.post(`/api/timesheets/${s.id}/submit`);
    expect(r.status).toBe(200);
    return { id: s.id, lineId: body.lineId };
  }

  test('W1 — submit → Pending for her and in the owner\'s review list; Pending cannot be edited', async () => {
    const { id, lineId } = await submitted();
    expect((await hui.agent.get(`/api/timesheets/${id}`)).body.timesheet.status).toBe('pending');
    const review = (await owner.agent.get('/api/timesheets/review')).body.timesheets;
    expect(review).toEqual([expect.objectContaining({ id, status: 'pending', userName: 'Hui Hui Lim', weekTotal: 1 })]);
    expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 3 })).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${id}/lines`).send({ activity: 'Admin' })).status).toBe(409);
  });

  test('W2 / W8 — approved is locked: no edit, no revoke, by screen or direct request', async () => {
    const { id, lineId } = await submitted();
    expect((await owner.agent.post(`/api/timesheets/${id}/approve`)).body.timesheet.status).toBe('approved');
    const mine = (await hui.agent.get(`/api/timesheets/${id}`)).body.timesheet;
    expect(mine).toMatchObject({ status: 'approved', editable: false });
    expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 5 })).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(409);
    expect((await hui.agent.delete(`/api/timesheets/${id}/lines/${lineId}`)).status).toBe(409);
  });

  test('W3 / W5 — rejected with a comment: she reads it, edits, resubmits; the owner sees the new values', async () => {
    const { id, lineId } = await submitted();
    const r = await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'Tuesday looks short' });
    expect(r.body.timesheet).toMatchObject({ status: 'rejected', ownerComment: 'Tuesday looks short' });
    expect((await hui.agent.get(`/api/timesheets/${id}`)).body.timesheet).toMatchObject({ status: 'rejected', ownerComment: 'Tuesday looks short', editable: true });
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/1`).send({ hours: 2.5 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).body.timesheet.status).toBe('pending');
    const seen = (await owner.agent.get(`/api/timesheets/${id}`)).body.timesheet;
    expect(seen.status).toBe('pending');
    expect(seen.overheads[0].hours.slice(0, 2)).toEqual([1, 2.5]);
  });

  test('W4 — rejecting without a comment is allowed', async () => {
    const { id } = await submitted();
    const r = await owner.agent.post(`/api/timesheets/${id}/reject`).send({});
    expect(r.status).toBe(200);
    expect(r.body.timesheet).toMatchObject({ status: 'rejected', ownerComment: null });
  });

  test('W6 / W7 — revoked stays in the owner\'s view; edit + resubmit makes it live again', async () => {
    const { id, lineId } = await submitted();
    expect((await hui.agent.post(`/api/timesheets/${id}/revoke`)).body.timesheet.status).toBe('revoked');
    let review = (await owner.agent.get('/api/timesheets/review')).body.timesheets;
    expect(review).toEqual([expect.objectContaining({ id, status: 'revoked' })]);
    // The owner cannot act on a revoked sheet.
    expect((await owner.agent.post(`/api/timesheets/${id}/approve`)).status).toBe(409);
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 1.5 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).body.timesheet.status).toBe('pending');
    review = (await owner.agent.get('/api/timesheets/review')).body.timesheets;
    expect(review).toEqual([expect.objectContaining({ id, status: 'pending', weekTotal: 1.5 })]);
  });

  test('W9 — unapprove returns it to Pending; she can then revoke and edit', async () => {
    const { id, lineId } = await submitted();
    await owner.agent.post(`/api/timesheets/${id}/approve`).expect(200);
    expect((await owner.agent.post(`/api/timesheets/${id}/unapprove`)).body.timesheet.status).toBe('pending');
    expect((await hui.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(200);
    expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 4 })).status).toBe(200);
  });

  test('W10 — she cannot approve, reject or unapprove; the owner cannot submit or revoke for her', async () => {
    const { id } = await submitted();
    for (const a of ['approve', 'reject', 'unapprove']) expect((await hui.agent.post(`/api/timesheets/${id}/${a}`)).status).toBe(403);
    expect((await owner.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/${id}`)).body.timesheet.status).toBe('pending');
  });

  test('every transition is audited with ids and statuses only', async () => {
    const { id } = await submitted();
    await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'private words' }).expect(200);
    const { rows } = await db.pool.query(`SELECT action, metadata::text AS m FROM audit_logs WHERE target_id = $1 ORDER BY created_at`, [id]);
    expect(rows.map(r => r.action)).toEqual(['timesheet.submitted', 'timesheet.rejected']);
    expect(rows.map(r => r.m).join(' ')).not.toMatch(/private words/);
  });
});

describe('access', () => {
  test('A5 — a contractor is refused owner-only screens and another person\'s timesheet', async () => {
    expect((await hui.agent.get('/api/timesheets/review')).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/user/${owner.user.id}`)).status).toBe(403);
    expect((await hui.agent.get('/api/admin/people')).status).toBe(403);
    expect((await hui.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'contractor' })).status).toBe(403);
    const other = await login(app, { role: 'therapist', organisation_id: org.id, name: 'Other' });
    await db.pool.query(`UPDATE users SET employment_type = 'contractor' WHERE id = $1`, [other.user.id]);
    const theirs = await openWeek(other.agent);
    expect((await hui.agent.get(`/api/timesheets/${theirs.id}`)).status).toBe(404);
    expect((await hui.agent.post(`/api/timesheets/${theirs.id}/submit`)).status).toBe(404);
    expect((await request(app).get('/api/timesheets/me')).status).toBe(401);
  });

  test('a Full time staff member (the default) has no timesheet at all', async () => {
    const ft = await login(app, { role: 'therapist', organisation_id: org.id });
    expect((await ft.agent.get('/api/timesheets/me')).body).toEqual({ access: 'none', timesheets: [] });
    expect((await ft.agent.get(`/api/timesheets/me/week?date=${WEEK}`)).status).toBe(403);
  });

  test('only the owner flips the switch, never for an owner; it is audited and shown in Users & Roles', async () => {
    const r = await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' });
    expect(r.status).toBe(200);
    expect((await owner.agent.patch(`/api/admin/users/${owner.user.id}/employment-type`).send({ employmentType: 'contractor' })).status).toBe(409); // ACCOUNTS-12
    expect((await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'casual' })).status).toBe(400);
    const people = (await owner.agent.get('/api/admin/people')).body.people;
    expect(people.find(p => p.id === hui.user.id)).toMatchObject({ employmentType: 'full_time', pendingTimesheets: 0 });
    const { rows } = await db.pool.query(`SELECT 1 FROM audit_logs WHERE action = 'user.employment_type_changed' AND target_id = $1`, [hui.user.id]);
    expect(rows).toHaveLength(1);
  });

  test('S1 — Full time with nothing pending: no timesheet, old ones closed even by direct URL; owner keeps the history', async () => {
    const s = await withHours(await openWeek());
    await hui.agent.post(`/api/timesheets/${s.id}/submit`).expect(200);
    await owner.agent.post(`/api/timesheets/${s.id}/approve`).expect(200);
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.access).toBe('none');
    expect((await hui.agent.get(`/api/timesheets/${s.id}`)).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${WEEK}`)).status).toBe(403);
    // The rest of her portal is unchanged: her role and permissions are untouched.
    const { rows: [u] } = await db.pool.query(`SELECT role FROM users WHERE id = $1`, [hui.user.id]);
    expect(u.role).toBe('therapist');
    const hist = (await owner.agent.get(`/api/timesheets/user/${hui.user.id}`)).body;
    expect(hist.timesheets).toEqual([expect.objectContaining({ id: s.id, status: 'approved' })]);
  });

  test('S2 — Full time with one Pending: stays visible until resolved, then disappears; owner still sees it all', async () => {
    const s = await withHours(await openWeek());
    await hui.agent.post(`/api/timesheets/${s.id}/submit`).expect(200);
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    const me = (await hui.agent.get('/api/timesheets/me')).body;
    expect(me.access).toBe('pending-only');
    expect(me.timesheets.map(t => t.id)).toEqual([s.id]);
    expect((await hui.agent.get(`/api/timesheets/${s.id}`)).status).toBe(200);
    // No new weeks while full time.
    expect((await hui.agent.get(`/api/timesheets/me/week?date=2026-11-09`)).status).toBe(403);
    await owner.agent.post(`/api/timesheets/${s.id}/approve`).expect(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.access).toBe('none');
    expect((await hui.agent.get(`/api/timesheets/${s.id}`)).status).toBe(403);
    expect((await owner.agent.get(`/api/timesheets/user/${hui.user.id}`)).body.timesheets).toHaveLength(1);
  });

  test('back to Contractor: her old timesheets come back', async () => {
    const s = await openWeek();
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    expect((await hui.agent.get(`/api/timesheets/${s.id}`)).status).toBe(403);
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'contractor' }).expect(200);
    expect((await hui.agent.get(`/api/timesheets/${s.id}`)).status).toBe(200);
  });
});

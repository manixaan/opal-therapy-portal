'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — contractor timesheets & the approval workflow.
 *
 * Every workflow runs three times (ROUNDS) on fresh data, and the file itself
 * is run three separate times by the auditor, so a pass is reproducible.
 * No external service is touched: timesheet-routes / app-routes read only
 * Postgres; nothing here writes to Splose, Outlook, Xero or email.
 *
 * Tests whose name starts with "BUG TIMESHEETS-n" assert the EXPECTED
 * behaviour and currently FAIL — the fixer turns them green.
 * Tests whose name starts with "DECISION TIMESHEETS-n" pin today's behaviour
 * (they pass) for an owner decision; change them only if the owner decides so.
 */

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');

const PASSWORD = 'WfaTimesheetPass1';
const ROUNDS = [[1], [2], [3]];

// One long-lived listener per test (not supertest's per-request ephemeral
// server): on a busy shared machine ephemeral-port reuse produced stray
// 404s / ETIMEDOUT that had nothing to do with the app.
let server;
function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../app-routes'));
  app.use('/', require('../../timesheet-routes'));
  server = app.listen(0, '127.0.0.1');
  return server;
}

async function login(app, overrides) {
  const u = await seedUser({ password_hash: await bcrypt.hash(PASSWORD, 4), ...overrides });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: u.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user: u };
}
const asContractor = id => db.pool.query(`UPDATE users SET employment_type = 'contractor' WHERE id = $1`, [id]);

// Weeks well in the past, Perth-local Mondays. Each round uses its own week.
const WEEKS = { 1: '2026-11-02', 2: '2026-11-09', 3: '2026-11-16' };
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();
const plusDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
/** This week's Monday in Perth (UTC+8, no daylight saving) — computed here, not borrowed from the code under test. */
function perthMonday() {
  const perth = new Date(Date.now() + 8 * 3600000);
  const day = perth.toISOString().slice(0, 10);
  return plusDays(day, -((perth.getUTCDay() + 6) % 7));
}

async function block(user, { date, start = '09:00', minutes = 60, type = 'therapy', status = 'confirmed', booking }) {
  const s = utc(date, start);
  const e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [ev] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, event_type, status, client_id, client_name, custom_metadata, organisation_id)
     VALUES ($1, 'Block', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [user.id, s, e, type, status, booking && booking.clientId ? booking.clientId : null,
      booking && booking.clientName ? booking.clientName : null,
      JSON.stringify(booking ? { booking } : {}), user.organisation_id]);
  return ev.id;
}

let app, org, owner, hui;
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  app = buildApp();
  org = await seedOrganisation('Opal');
  owner = await login(app, { role: 'owner', organisation_id: org.id, name: 'Ann Owner' });
  hui = await login(app, { role: 'therapist', organisation_id: org.id, name: 'Hui Hui Lim' });
  await asContractor(hui.user.id);
});
afterEach(done => { if (!server) return done(); if (server.closeAllConnections) server.closeAllConnections(); server.close(() => done()); });
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

async function openWeek(agent, date) {
  const res = await agent.get(`/api/timesheets/me/week?date=${date}`);
  expect(res.status).toBe(200);
  return res.body.timesheet;
}
const allLines = s => [...s.clients.flatMap(c => c.lines), ...s.overheads];
const lineOf = (sheet, clientId, activity) => {
  const lines = clientId ? (sheet.clients.find(c => c.clientId === clientId) || { lines: [] }).lines : sheet.overheads;
  return lines.find(l => l.activity === activity);
};
async function draftWithAdmin(week, hours = 1) {
  const s = await openWeek(hui.agent, week);
  const r = await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: null, activity: 'Admin' });
  expect(r.status).toBe(200);
  await hui.agent.put(`/api/timesheets/${s.id}/lines/${r.body.lineId}/days/0`).send({ hours }).expect(200);
  return { id: s.id, lineId: r.body.lineId };
}
async function submitted(week, hours = 1) {
  const d = await draftWithAdmin(week, hours);
  const r = await hui.agent.post(`/api/timesheets/${d.id}/submit`);
  expect(r.status).toBe(200);
  expect(r.body.timesheet.status).toBe('pending');
  return d;
}
async function statusOf(id) {
  const { rows: [r] } = await db.pool.query(`SELECT status, owner_comment, decided_by, decided_at, submitted_at, revoked_at FROM timesheets WHERE id = $1`, [id]);
  return r;
}
async function auditActions(id) {
  const { rows } = await db.pool.query(`SELECT action, actor_user_id, metadata FROM audit_logs WHERE target_id = $1 ORDER BY created_at, id`, [id]);
  return rows;
}

// ════════════════════════════════════════════════════════════════════════════
describe.each(ROUNDS)('round %i — employee: create, edit, submit', (round) => {
  const WEEK = WEEKS[round];

  test('WF-1 create: any date in the week opens the same single sheet (no duplicate periods)', async () => {
    const ids = new Set();
    for (let i = 0; i < 7; i++) ids.add((await openWeek(hui.agent, plusDays(WEEK, i))).id);
    expect(ids.size).toBe(1);
    const s = await openWeek(hui.agent, WEEK);
    expect(s).toMatchObject({ status: 'draft', editable: true, weekStart: WEEK });
    expect(s.days.map(d => d.date)).toEqual([0, 1, 2, 3, 4, 5, 6].map(i => plusDays(WEEK, i)));
    const { rows } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM timesheets WHERE user_id = $1`, [hui.user.id]);
    expect(rows[0].n).toBe(1);
  });

  test('WF-2 concurrent first opens of one week make one sheet and one set of auto lines', async () => {
    await block(hui.user, { date: WEEK, minutes: 60, booking: { kind: 'therapy', group: 'direct', clientId: '1' + round, clientName: 'Client R' } });
    const res = await Promise.all([1, 2, 3, 4].map(() => hui.agent.get(`/api/timesheets/me/week?date=${WEEK}`)));
    expect(res.map(r => r.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(res.map(r => r.body.timesheet.id)).size).toBe(1);
    const { rows } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM timesheet_lines WHERE timesheet_id = $1`, [res[0].body.timesheet.id]);
    expect(rows[0].n).toBe(1);
  });

  test('WF-3 auto-fill maths: split multi-client nf2f, travel legs, cancelled/lunch excluded, totals add up', async () => {
    const e1 = await block(hui.user, { date: WEEK, minutes: 50, booking: { kind: 'therapy', group: 'direct', clientId: 'A', clientName: 'Alpha' } });
    // 25 minutes of case noting for two clients → 13 + 12 minutes
    await block(hui.user, { date: plusDays(WEEK, 1), minutes: 25, type: 'report', booking: { kind: 'case-noting', group: 'nf2f', clients: [{ clientId: 'A', clientName: 'Alpha' }, { clientId: 'B', clientName: 'Beta' }] } });
    await block(hui.user, { date: plusDays(WEEK, 2), minutes: 120, status: 'cancelled', booking: { kind: 'therapy', group: 'direct', clientId: 'A', clientName: 'Alpha' } });
    await block(hui.user, { date: plusDays(WEEK, 2), start: '12:00', minutes: 30, booking: { kind: 'lunch' } });
    await db.pool.query(
      `INSERT INTO calendar_travel_legs (user_id, local_date, origin_canon, destination_canon, origin, destination, minutes, owner_event_id, side)
       VALUES ($1, $2, 'home', 'a', 'Home', 'A', 20, $3, 'before'), ($1, $4, 'x', 'y', 'X', 'Y', 15, NULL, 'before')`,
      [hui.user.id, WEEK, e1, plusDays(WEEK, 3)]);
    const s = await openWeek(hui.agent, WEEK);
    expect(lineOf(s, 'A', 'Direct session').hours).toEqual([0.83, 0, 0, 0, 0, 0, 0]);
    expect(lineOf(s, 'A', 'Case noting').hours).toEqual([0, 0.22, 0, 0, 0, 0, 0]);
    expect(lineOf(s, 'B', 'Case noting').hours).toEqual([0, 0.2, 0, 0, 0, 0, 0]);
    expect(lineOf(s, 'A', 'Travel').hours).toEqual([0.33, 0, 0, 0, 0, 0, 0]);
    expect(lineOf(s, null, 'Travel').hours).toEqual([0, 0, 0, 0.25, 0, 0, 0]);
    // Totals are the sum of the cells as shown
    const cells = allLines(s);
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => Math.round(cells.reduce((a, l) => a + l.hours[i], 0) * 100) / 100);
    expect(s.totals.days).toEqual(days);
    expect(s.totals.week).toBe(Math.round(days.reduce((a, b) => a + b, 0) * 100) / 100);
    for (const l of cells) expect(l.total).toBe(Math.round(l.hours.reduce((a, b) => a + b, 0) * 100) / 100);
  });

  test('WF-4 Perth week boundary: Sun 23:30 counts in this week, next Mon 00:30 does not', async () => {
    await block(hui.user, { date: plusDays(WEEK, 6), start: '23:00', minutes: 30, type: 'admin' });
    await block(hui.user, { date: plusDays(WEEK, 7), start: '00:30', minutes: 45, type: 'admin' });
    await block(hui.user, { date: plusDays(WEEK, -1), start: '23:00', minutes: 45, type: 'admin' });
    const s = await openWeek(hui.agent, WEEK);
    expect(lineOf(s, null, 'Admin').hours).toEqual([0, 0, 0, 0, 0, 0, 0.5]);
    expect(s.totals.week).toBe(0.5);
  });

  test('WF-5 edit cells: valid values save, totals follow, invalid values 400 and keep the previous value', async () => {
    const { id, lineId } = await draftWithAdmin(WEEK, 2);
    let r = await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/6`).send({ hours: '.5' });
    expect(r.status).toBe(200);
    expect(r.body.timesheet.totals).toEqual({ days: [2, 0, 0, 0, 0, 0, 0.5], week: 2.5 });
    r = await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/3`).send({ hours: 24 });
    expect(r.status).toBe(200);
    for (const bad of ['24.01', '1e1', '1,5', 'abc', -1, true, [], {}, null]) {
      expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/1`).send({ hours: bad })).status).toBe(400);
    }
    for (const day of ['7', '-1', 'x', '1.5']) {
      expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/${day}`).send({ hours: 1 })).status).toBe(400);
    }
    const s = await openWeek(hui.agent, WEEK);
    expect(lineOf(s, null, 'Admin').hours).toEqual([2, 0, 0, 24, 0, 0, 0.5]);
  });

  test('WF-6 lines: add under client / overheads; refuse client-only activity in overheads, unknown client, unknown activity; delete own only', async () => {
    await block(hui.user, { date: WEEK, booking: { kind: 'therapy', group: 'direct', clientId: 'C', clientName: 'Gamma' } });
    const s = await openWeek(hui.agent, WEEK);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: null, activity: 'Direct session' })).status).toBe(400);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: 'Z', activity: 'Admin' })).status).toBe(400);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Lunch' })).status).toBe(400);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({})).status).toBe(400);
    const r = await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: 'C', activity: 'Report writing' });
    expect(r.status).toBe(200);
    expect(lineOf(r.body.timesheet, 'C', 'Report writing')).toMatchObject({ source: 'manual', deletable: true });
    const auto = lineOf(r.body.timesheet, 'C', 'Direct session');
    expect(auto.deletable).toBe(false);
    expect((await hui.agent.delete(`/api/timesheets/${s.id}/lines/${auto.id}`)).status).toBe(409);
    expect((await hui.agent.delete(`/api/timesheets/${s.id}/lines/${r.body.lineId}`)).status).toBe(200);
    expect((await hui.agent.delete(`/api/timesheets/${s.id}/lines/${r.body.lineId}`)).status).toBe(404);
    expect((await hui.agent.delete(`/api/timesheets/${s.id}/lines/not-a-uuid`)).status).toBe(404);
  });

  test('WF-7 a line id from another sheet cannot be edited or deleted through this sheet', async () => {
    const a = await draftWithAdmin(WEEK);
    const b = await draftWithAdmin(plusDays(WEEK, 21));
    expect((await hui.agent.put(`/api/timesheets/${a.id}/lines/${b.lineId}/days/0`).send({ hours: 9 })).status).toBe(404);
    expect((await hui.agent.delete(`/api/timesheets/${a.id}/lines/${b.lineId}`)).status).toBe(404);
    const s = await openWeek(hui.agent, plusDays(WEEK, 21));
    expect(lineOf(s, null, 'Admin').hours[0]).toBe(1);
  });

  test('WF-8 refill: draft follows the calendar, her edited cells are kept, an un-edited auto line disappears with its block', async () => {
    const id1 = await block(hui.user, { date: WEEK, booking: { kind: 'therapy', group: 'direct', clientId: 'D', clientName: 'Delta' } });
    const id2 = await block(hui.user, { date: plusDays(WEEK, 1), type: 'admin' });
    let s = await openWeek(hui.agent, WEEK);
    const direct = lineOf(s, 'D', 'Direct session');
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${direct.id}/days/0`).send({ hours: 0.75 }).expect(200);
    await db.pool.query(`UPDATE events SET status = 'cancelled' WHERE id = ANY($1::uuid[])`, [[id1, id2]]);
    s = await openWeek(hui.agent, WEEK);
    expect(lineOf(s, 'D', 'Direct session').hours).toEqual([0.75, 0, 0, 0, 0, 0, 0]);
    expect(lineOf(s, null, 'Admin')).toBeUndefined();
  });

  test('WF-9 submit → pending, submitted_at set, audited; listed for her and for the owner', async () => {
    const { id } = await submitted(WEEK, 3.25);
    const row = await statusOf(id);
    expect(row.status).toBe('pending');
    expect(row.submitted_at).toBeTruthy();
    expect((await auditActions(id)).map(a => a.action)).toEqual(['timesheet.submitted']);
    const mine = (await hui.agent.get('/api/timesheets/me')).body;
    expect(mine.access).toBe('full');
    expect(mine.timesheets).toEqual([expect.objectContaining({ id, status: 'pending', weekTotal: 3.25 })]);
    const review = (await owner.agent.get('/api/timesheets/review')).body.timesheets;
    expect(review).toEqual([expect.objectContaining({ id, status: 'pending', weekTotal: 3.25, userName: 'Hui Hui Lim', employmentType: 'contractor' })]);
    const people = (await owner.agent.get('/api/admin/people')).body.people;
    expect(people.find(p => p.id === hui.user.id)).toMatchObject({ employmentType: 'contractor', pendingTimesheets: 1 });
  });

  test('WF-10 double submit: sequential second submit 409; four concurrent submits → exactly one 200', async () => {
    const { id } = await submitted(WEEK);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(409);
    const d = await draftWithAdmin(plusDays(WEEK, 7));
    const res = await Promise.all([1, 2, 3, 4].map(() => hui.agent.post(`/api/timesheets/${d.id}/submit`)));
    expect(res.map(r => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect((await auditActions(d.id)).filter(a => a.action === 'timesheet.submitted')).toHaveLength(1);
  });

  test('WF-11 pending is read-only and the calendar no longer changes it', async () => {
    await block(hui.user, { date: WEEK, type: 'admin', minutes: 60 });
    const s = await openWeek(hui.agent, WEEK);
    await hui.agent.post(`/api/timesheets/${s.id}/submit`).expect(200);
    await block(hui.user, { date: plusDays(WEEK, 2), type: 'admin', minutes: 120 });
    const again = await openWeek(hui.agent, WEEK);
    expect(again).toMatchObject({ status: 'pending', editable: false });
    expect(again.totals.week).toBe(1);
    const line = lineOf(again, null, 'Admin');
    expect((await hui.agent.put(`/api/timesheets/${s.id}/lines/${line.id}/days/0`).send({ hours: 2 })).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' })).status).toBe(409);
    expect((await hui.agent.delete(`/api/timesheets/${s.id}/lines/${line.id}`)).status).toBe(409);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe.each(ROUNDS)('round %i — owner decisions and amendments', (round) => {
  const WEEK = WEEKS[round];

  test('WF-12 approve: locked for both sides; approve twice / reject / revoke / submit → 409; audited', async () => {
    const { id, lineId } = await submitted(WEEK);
    const r = await owner.agent.post(`/api/timesheets/${id}/approve`);
    expect(r.status).toBe(200);
    expect(r.body.timesheet).toMatchObject({ status: 'approved', editable: false });
    const row = await statusOf(id);
    expect(row.decided_by).toBe(owner.user.id);
    expect(row.decided_at).toBeTruthy();
    expect((await owner.agent.post(`/api/timesheets/${id}/approve`)).status).toBe(409);
    expect((await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'x' })).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(409);
    expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 5 })).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${id}/lines`).send({ activity: 'Admin' })).status).toBe(409);
    expect((await auditActions(id)).map(a => a.action)).toEqual(['timesheet.submitted', 'timesheet.approved']);
    expect((await statusOf(id)).status).toBe('approved');
  });

  test('WF-13 reject with reason → she sees the reason, amends, resubmits; owner re-approves; audit trail complete', async () => {
    const { id, lineId } = await submitted(WEEK);
    const r = await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: '  Tuesday looks short  ' });
    expect(r.body.timesheet).toMatchObject({ status: 'rejected', ownerComment: 'Tuesday looks short' });
    const seen = (await hui.agent.get(`/api/timesheets/${id}`)).body.timesheet;
    expect(seen).toMatchObject({ status: 'rejected', editable: true, ownerComment: 'Tuesday looks short' });
    expect((await hui.agent.get('/api/timesheets/me')).body.timesheets[0]).toMatchObject({ status: 'rejected', ownerComment: 'Tuesday looks short' });
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/1`).send({ hours: 4 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).body.timesheet.status).toBe('pending');
    const forOwner = (await owner.agent.get(`/api/timesheets/${id}`)).body.timesheet;
    expect(forOwner.totals.week).toBe(5);
    const a = await owner.agent.post(`/api/timesheets/${id}/approve`);
    expect(a.body.timesheet).toMatchObject({ status: 'approved', ownerComment: null });
    expect((await auditActions(id)).map(x => x.action)).toEqual(['timesheet.submitted', 'timesheet.rejected', 'timesheet.submitted', 'timesheet.approved']);
  });

  test('WF-14 reject with no / blank comment stores null; a 2,000+ char comment is cut to 2,000', async () => {
    const { id } = await submitted(WEEK);
    expect((await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: '   ' })).body.timesheet.ownerComment).toBeNull();
    await hui.agent.post(`/api/timesheets/${id}/submit`).expect(200);
    const long = 'x'.repeat(2500);
    expect((await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: long })).body.timesheet.ownerComment).toHaveLength(2000);
  });

  test('WF-15 revoke (withdraw) → revoked stays in the owner\'s view; owner cannot decide it; she amends + resubmits', async () => {
    const { id, lineId } = await submitted(WEEK);
    const r = await hui.agent.post(`/api/timesheets/${id}/revoke`);
    expect(r.body.timesheet).toMatchObject({ status: 'revoked', editable: true });
    expect((await statusOf(id)).revoked_at).toBeTruthy();
    expect((await owner.agent.get('/api/timesheets/review')).body.timesheets).toEqual([expect.objectContaining({ id, status: 'revoked' })]);
    for (const a of ['approve', 'reject', 'unapprove']) expect((await owner.agent.post(`/api/timesheets/${id}/${a}`)).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(409);
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/2`).send({ hours: 1.5 }).expect(200);
    const sub = await hui.agent.post(`/api/timesheets/${id}/submit`);
    expect(sub.body.timesheet.status).toBe('pending');
    expect((await statusOf(id)).revoked_at).toBeNull();
    expect((await auditActions(id)).map(x => x.action)).toEqual(['timesheet.submitted', 'timesheet.revoked', 'timesheet.submitted']);
  });

  test('WF-16 unapprove → pending; decided fields cleared; she revokes, amends, resubmits; owner re-approves', async () => {
    const { id, lineId } = await submitted(WEEK);
    await owner.agent.post(`/api/timesheets/${id}/approve`).expect(200);
    const u = await owner.agent.post(`/api/timesheets/${id}/unapprove`);
    expect(u.body.timesheet.status).toBe('pending');
    const row = await statusOf(id);
    expect(row.decided_at).toBeNull();
    expect(row.decided_by).toBeNull();
    expect((await owner.agent.post(`/api/timesheets/${id}/unapprove`)).status).toBe(409);
    await hui.agent.post(`/api/timesheets/${id}/revoke`).expect(200);
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 7 }).expect(200);
    await hui.agent.post(`/api/timesheets/${id}/submit`).expect(200);
    const re = await owner.agent.post(`/api/timesheets/${id}/approve`);
    expect(re.body.timesheet).toMatchObject({ status: 'approved' });
    expect(re.body.timesheet.totals.week).toBe(7);
    expect((await auditActions(id)).map(x => x.action)).toEqual([
      'timesheet.submitted', 'timesheet.approved', 'timesheet.unapproved', 'timesheet.revoked', 'timesheet.submitted', 'timesheet.approved']);
  });

  test('WF-17 races: approve vs reject vs her revoke on one pending sheet → exactly one wins', async () => {
    const { id } = await submitted(WEEK);
    const res = await Promise.all([
      owner.agent.post(`/api/timesheets/${id}/approve`),
      owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'no' }),
      hui.agent.post(`/api/timesheets/${id}/revoke`),
    ]);
    expect(res.map(r => r.status).filter(s => s === 200)).toHaveLength(1);
    expect(res.map(r => r.status).filter(s => s === 409)).toHaveLength(2);
    const decisions = (await auditActions(id)).filter(a => a.action !== 'timesheet.submitted');
    expect(decisions).toHaveLength(1);
  });

  test('WF-18 a rejected sheet refills from the calendar when she reopens it (edits kept)', async () => {
    await block(hui.user, { date: WEEK, type: 'admin', minutes: 60 });
    const s = await openWeek(hui.agent, WEEK);
    await hui.agent.post(`/api/timesheets/${s.id}/submit`).expect(200);
    await owner.agent.post(`/api/timesheets/${s.id}/reject`).send({ comment: 'missing Wednesday' }).expect(200);
    await block(hui.user, { date: plusDays(WEEK, 2), type: 'admin', minutes: 90 });
    const again = (await hui.agent.get(`/api/timesheets/${s.id}`)).body.timesheet;
    expect(lineOf(again, null, 'Admin').hours).toEqual([1, 0, 1.5, 0, 0, 0, 0]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe.each(ROUNDS)('round %i — who can see and do what', (round) => {
  const WEEK = WEEKS[round];

  test('WF-19 contractor cannot approve/reject/unapprove her own, cannot open the review list or anyone\'s history', async () => {
    const { id } = await submitted(WEEK);
    for (const a of ['approve', 'reject', 'unapprove']) expect((await hui.agent.post(`/api/timesheets/${id}/${a}`)).status).toBe(403);
    expect((await hui.agent.get('/api/timesheets/review')).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/user/${hui.user.id}`)).status).toBe(403);
    expect((await hui.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'contractor' })).status).toBe(403);
    expect((await statusOf(id)).status).toBe('pending');
  });

  test('WF-20 another contractor gets 404 for every operation on her sheet and sees only her own list', async () => {
    const { id, lineId } = await submitted(WEEK);
    const other = await login(app, { role: 'therapist', organisation_id: org.id, name: 'Other' });
    await asContractor(other.user.id);
    expect((await other.agent.get(`/api/timesheets/${id}`)).status).toBe(404);
    expect((await other.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(404);
    expect((await other.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(404);
    expect((await other.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 2 })).status).toBe(404);
    expect((await other.agent.delete(`/api/timesheets/${id}/lines/${lineId}`)).status).toBe(404);
    expect((await other.agent.post(`/api/timesheets/${id}/lines`).send({ activity: 'Admin' })).status).toBe(404);
    expect((await other.agent.get('/api/timesheets/me')).body.timesheets).toEqual([]);
    expect((await statusOf(id)).status).toBe('pending');
  });

  test('WF-21 owner cannot edit, add, delete, submit or revoke on her behalf', async () => {
    const { id, lineId } = await draftWithAdmin(WEEK);
    expect((await owner.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 2 })).status).toBe(403);
    expect((await owner.agent.post(`/api/timesheets/${id}/lines`).send({ activity: 'Admin' })).status).toBe(403);
    expect((await owner.agent.delete(`/api/timesheets/${id}/lines/${lineId}`)).status).toBe(403);
    expect((await owner.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(403);
    await hui.agent.post(`/api/timesheets/${id}/submit`).expect(200);
    expect((await owner.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(403);
    expect((await owner.agent.get('/api/timesheets/me')).body).toEqual({ access: 'none', timesheets: [] });
    expect((await owner.agent.get(`/api/timesheets/me/week?date=${WEEK}`)).status).toBe(403);
  });

  test('WF-22 admin is not the owner: cannot approve, review, see history, open her sheet or flip the switch', async () => {
    const { id } = await submitted(WEEK);
    const admin = await login(app, { role: 'admin', organisation_id: org.id });
    for (const a of ['approve', 'reject', 'unapprove']) expect((await admin.agent.post(`/api/timesheets/${id}/${a}`)).status).toBe(403);
    expect((await admin.agent.get('/api/timesheets/review')).status).toBe(403);
    expect((await admin.agent.get(`/api/timesheets/user/${hui.user.id}`)).status).toBe(403);
    expect((await admin.agent.get(`/api/timesheets/${id}`)).status).toBe(404);
    expect((await admin.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' })).status).toBe(403);
  });

  test('WF-23 an owner of another organisation sees nothing and can decide nothing', async () => {
    const { id } = await submitted(WEEK);
    const org2 = await seedOrganisation('Elsewhere');
    const owner2 = await login(app, { role: 'owner', organisation_id: org2.id });
    expect((await owner2.agent.get('/api/timesheets/review')).body.timesheets).toEqual([]);
    expect((await owner2.agent.get(`/api/timesheets/${id}`)).status).toBe(404);
    for (const a of ['approve', 'reject', 'unapprove']) expect((await owner2.agent.post(`/api/timesheets/${id}/${a}`)).status).toBe(404);
    expect((await owner2.agent.get(`/api/timesheets/user/${hui.user.id}`)).status).toBe(404);
    expect((await owner2.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' })).status).toBe(404);
    expect((await statusOf(id)).status).toBe('pending');
  });

  test('WF-24 signed-out requests get 401 on every timesheet route', async () => {
    const { id, lineId } = await draftWithAdmin(WEEK);
    const anon = request(app);
    expect((await anon.get('/api/timesheets/me')).status).toBe(401);
    expect((await anon.get(`/api/timesheets/me/week?date=${WEEK}`)).status).toBe(401);
    expect((await anon.get('/api/timesheets/review')).status).toBe(401);
    expect((await anon.get(`/api/timesheets/${id}`)).status).toBe(401);
    expect((await anon.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 1 })).status).toBe(401);
    expect((await anon.post(`/api/timesheets/${id}/submit`)).status).toBe(401);
    expect((await anon.post(`/api/timesheets/${id}/approve`)).status).toBe(401);
    expect((await anon.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' })).status).toBe(401);
  });

  test('WF-25 a deactivated contractor is signed out of timesheets immediately', async () => {
    const { id } = await draftWithAdmin(WEEK);
    await db.pool.query(`UPDATE users SET is_active = FALSE WHERE id = $1`, [hui.user.id]);
    expect((await hui.agent.get(`/api/timesheets/${id}`)).status).toBe(401);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(401);
  });

  test('WF-26 owner history: every sheet incl. drafts; review list excludes drafts; owner open does not rewrite a draft', async () => {
    await block(hui.user, { date: WEEK, type: 'admin', minutes: 60 });
    const d = await openWeek(hui.agent, WEEK);
    const p = await submitted(plusDays(WEEK, 7));
    const hist = (await owner.agent.get(`/api/timesheets/user/${hui.user.id}`)).body;
    expect(hist.user).toMatchObject({ id: hui.user.id, name: 'Hui Hui Lim', employmentType: 'contractor' });
    expect(hist.timesheets.map(t => t.id).sort()).toEqual([d.id, p.id].sort());
    expect((await owner.agent.get('/api/timesheets/review')).body.timesheets.map(t => t.id)).toEqual([p.id]);
    await block(hui.user, { date: plusDays(WEEK, 1), type: 'admin', minutes: 60 });
    expect((await owner.agent.get(`/api/timesheets/${d.id}`)).body.timesheet.totals.week).toBe(1);
    expect((await owner.agent.get('/api/timesheets/user/not-a-uuid')).status).toBe(404);
    expect((await owner.agent.get('/api/timesheets/not-a-uuid')).status).toBe(404);
    expect((await owner.agent.get('/api/timesheets/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe.each(ROUNDS)('round %i — the Contractor / Full time switch', (round) => {
  const WEEK = WEEKS[round];

  test('WF-27 switch to full time with a pending sheet: pending-only; resolved → none; back to contractor restores history', async () => {
    const draft = await draftWithAdmin(plusDays(WEEK, 14));
    const { id } = await submitted(WEEK);
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    const me = (await hui.agent.get('/api/timesheets/me')).body;
    expect(me.access).toBe('pending-only');
    expect(me.timesheets.map(t => t.id)).toEqual([id]);
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${WEEK}`)).body.timesheet.id).toBe(id);
    expect((await hui.agent.get(`/api/timesheets/${draft.id}`)).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${plusDays(WEEK, 14)}`)).status).toBe(403);
    await owner.agent.post(`/api/timesheets/${id}/approve`).expect(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.access).toBe('none');
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'contractor' }).expect(200);
    const back = (await hui.agent.get('/api/timesheets/me')).body;
    expect(back.access).toBe('full');
    expect(back.timesheets.map(t => t.id).sort()).toEqual([id, draft.id].sort());
    const { rows } = await db.pool.query(`SELECT metadata FROM audit_logs WHERE action = 'user.employment_type_changed' AND target_id = $1 ORDER BY created_at`, [hui.user.id]);
    expect(rows.map(r => r.metadata.employmentType)).toEqual(['full_time', 'contractor']);
  });

  test('WF-28 the switch: bad type 400, bad id 404, never on an owner', async () => {
    expect((await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'casual' })).status).toBe(400);
    expect((await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({})).status).toBe(400);
    expect((await owner.agent.patch('/api/admin/users/nope/employment-type').send({ employmentType: 'full_time' })).status).toBe(404);
    expect((await owner.agent.patch(`/api/admin/users/${owner.user.id}/employment-type`).send({ employmentType: 'contractor' })).status).toBe(409); // ACCOUNTS-12
  });

  // TIMESHEETS-1 — owner decision 6 Dec 2026: a Full time person keeps a rejected or
  // revoked sheet (sees the reason, amends, resubmits); the owner then approves as normal.
  test('FIXED TIMESHEETS-1 a full-time person who revokes her last pending sheet keeps it, amends, resubmits; owner approves; then access ends', async () => {
    const { id, lineId } = await submitted(WEEK);
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(200);
    const me = (await hui.agent.get('/api/timesheets/me')).body;
    expect(me.access).toBe('pending-only');
    expect(me.timesheets.map(t => [t.id, t.status])).toEqual([[id, 'revoked']]);
    const wk = (await hui.agent.get(`/api/timesheets/me/week?date=${WEEK}`)).body.timesheet;
    expect(wk).toMatchObject({ id, status: 'revoked', editable: true });
    expect((await hui.agent.get(`/api/timesheets/${id}`)).status).toBe(200);
    // Amend, then resubmit.
    expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 2 })).status).toBe(200);
    const sub = await hui.agent.post(`/api/timesheets/${id}/submit`);
    expect(sub.status).toBe(200);
    expect(sub.body.timesheet.status).toBe('pending');
    expect(sub.body.timesheet.totals.week).toBe(2);
    // Still no new weeks while full time.
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${plusDays(WEEK, 7)}`)).status).toBe(403);
    // Owner approves the resubmitted sheet as normal; nothing open is left, so access ends.
    expect((await owner.agent.post(`/api/timesheets/${id}/approve`)).status).toBe(200);
    expect((await statusOf(id)).status).toBe('approved');
    expect((await hui.agent.get('/api/timesheets/me')).body).toEqual({ access: 'none', timesheets: [] });
    expect((await hui.agent.get(`/api/timesheets/${id}`)).status).toBe(403);
    expect((await auditActions(id)).map(a => a.action)).toEqual(
      ['timesheet.submitted', 'timesheet.revoked', 'timesheet.submitted', 'timesheet.approved']);
  });

  test('FIXED TIMESHEETS-1b a full-time person whose pending sheet is rejected sees the reason, amends and resubmits; owner approves', async () => {
    const { id, lineId } = await submitted(WEEK);
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'Please fix Monday' }).expect(200);
    const me = (await hui.agent.get('/api/timesheets/me')).body;
    expect(me.access).toBe('pending-only');
    expect(me.timesheets).toEqual([expect.objectContaining({ id, status: 'rejected', ownerComment: 'Please fix Monday' })]);
    const one = await hui.agent.get(`/api/timesheets/${id}`);
    expect(one.status).toBe(200);
    expect(one.body.timesheet).toMatchObject({ status: 'rejected', editable: true, ownerComment: 'Please fix Monday' });
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${plusDays(WEEK, 2)}`)).body.timesheet.id).toBe(id);
    expect((await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 3 })).status).toBe(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(200);
    expect((await owner.agent.get('/api/timesheets/review')).body.timesheets.find(t => t.id === id)).toMatchObject({ status: 'pending', weekTotal: 3 });
    expect((await owner.agent.post(`/api/timesheets/${id}/approve`)).status).toBe(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.access).toBe('none');
  });

  test('FIXED TIMESHEETS-1c pending-only access never reaches other people\'s sheets, owner views, or approving her own', async () => {
    const { id } = await submitted(WEEK);
    // A colleague (contractor) with her own sheet.
    const mei = await login(app, { role: 'therapist', organisation_id: org.id, name: 'Mei Colleague' });
    await asContractor(mei.user.id);
    const other = await openWeek(mei.agent, WEEK);
    const ol = (await mei.agent.post(`/api/timesheets/${other.id}/lines`).send({ activity: 'Admin' })).body.lineId;
    await mei.agent.put(`/api/timesheets/${other.id}/lines/${ol}/days/0`).send({ hours: 1 }).expect(200); // TIMESHEETS-3: not empty
    await mei.agent.post(`/api/timesheets/${other.id}/submit`).expect(200);
    await owner.agent.post(`/api/timesheets/${other.id}/reject`).send({ comment: 'x' }).expect(200);
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'Please fix Monday' }).expect(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.access).toBe('pending-only');
    // Someone else's sheet, even one that is rejected: not hers to see or change.
    expect((await hui.agent.get(`/api/timesheets/${other.id}`)).status).toBe(404);
    expect((await hui.agent.post(`/api/timesheets/${other.id}/submit`)).status).toBe(404);
    // Owner-only views and decisions stay closed to her.
    expect((await hui.agent.get('/api/timesheets/review')).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/user/${mei.user.id}`)).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/user/${hui.user.id}`)).status).toBe(403);
    await hui.agent.post(`/api/timesheets/${id}/submit`).expect(200);
    for (const a of ['approve', 'reject', 'unapprove']) {
      expect((await hui.agent.post(`/api/timesheets/${id}/${a}`)).status).toBe(403);
    }
    expect((await statusOf(id)).status).toBe('pending');
    // An approved sheet is not open: it never keeps her access.
    await owner.agent.post(`/api/timesheets/${id}/approve`).expect(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.access).toBe('none');
    expect((await hui.agent.get(`/api/timesheets/${other.id}`)).status).toBe(404);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe.each(ROUNDS)('round %i — edge input and open questions', (round) => {
  const WEEK = WEEKS[round];

  test('WF-29 bad week dates are refused with 400', async () => {
    for (const d of ['2026-02-30', '2026-13-01', '26-11-02', 'yesterday', '2026-11-02T00:00']) {
      expect((await hui.agent.get(`/api/timesheets/me/week?date=${encodeURIComponent(d)}`)).status).toBe(400);
    }
  });

  test('BUG TIMESHEETS-2 a year-0000 date is refused with 400, not a 500', async () => {
    const r = await hui.agent.get('/api/timesheets/me/week?date=0000-01-05');
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('date must be YYYY-MM-DD');
  });

  test('DECISION TIMESHEETS-3 (owner decision 7 Dec) an empty (0.00 h) sheet cannot be submitted — 400 with a clear message', async () => {
    const s = await openWeek(hui.agent, WEEK);
    expect(s.totals.week).toBe(0);
    const r = await hui.agent.post(`/api/timesheets/${s.id}/submit`);
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ code: 'empty_timesheet', error: 'This timesheet has 0.00 hours — enter your hours before submitting' });
    expect((await statusOf(s.id)).status).toBe('draft');
    expect((await auditActions(s.id)).map(a => a.action)).not.toContain('timesheet.submitted');
    // A line set to 0.00 still totals 0.00.
    const a = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' })).body.lineId;
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/0`).send({ hours: 0 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/submit`)).status).toBe(400);
    // Any hours at all → it submits.
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/0`).send({ hours: 0.25 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/submit`)).status).toBe(200);
    expect((await statusOf(s.id)).status).toBe('pending');
  });

  test('DECISION TIMESHEETS-3 amend: a rejected sheet emptied to 0.00 h cannot be resubmitted until hours are back', async () => {
    const { id, lineId } = await submitted(WEEK, 3);
    await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'check Monday' }).expect(200);
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 0 }).expect(200);
    const r = await hui.agent.post(`/api/timesheets/${id}/submit`);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('empty_timesheet');
    expect((await statusOf(id)).status).toBe('rejected');
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/1`).send({ hours: 2 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).body.timesheet.status).toBe('pending');
  });

  test('DECISION TIMESHEETS-3 a revoked sheet emptied to 0.00 h cannot be resubmitted either; a pending empty sheet stays a 409', async () => {
    const { id, lineId } = await submitted(WEEK, 2);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(409);
    await hui.agent.post(`/api/timesheets/${id}/revoke`).expect(200);
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 0 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).status).toBe(400);
    expect((await statusOf(id)).status).toBe('revoked');
  });

  test('DECISION TIMESHEETS-4 (owner decision 7 Dec) this week and past weeks open; a future week (and 2999) is refused 400 and nothing is created', async () => {
    const THIS = perthMonday();
    const NEXT = plusDays(THIS, 7);
    for (const d of [THIS, plusDays(THIS, 6), WEEK]) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect(r.status).toBe(200);
    }
    for (const d of [NEXT, plusDays(NEXT, 3), '2999-01-07']) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('future_week');
      expect(r.body.error).toMatch(/^Only this week and past weeks can be opened — the week of \d{1,2} [A-Z][a-z]{2} \d{4} has not started yet$/);
    }
    const { rows } = await db.pool.query(`SELECT week_start::text AS w FROM timesheets WHERE user_id = $1 AND week_start > $2::date`, [hui.user.id, THIS]);
    expect(rows).toEqual([]);
    expect((await hui.agent.get('/api/timesheets/me')).body.currentWeekStart).toBe(THIS);
  });

  test('DECISION TIMESHEETS-4 the current week can be filled in and submitted', async () => {
    const { id } = await submitted(perthMonday(), 2);
    expect((await statusOf(id)).status).toBe('pending');
  });

  test('DECISION TIMESHEETS-4 a future sheet stored before the rule: she cannot open, change or submit it; the owner can still look; a pending one can be revoked', async () => {
    const NEXT = plusDays(perthMonday(), 7);
    const seed = async (status) => {
      const { rows: [t] } = await db.pool.query(
        `INSERT INTO timesheets (organisation_id, user_id, week_start, status) VALUES ($1, $2, $3, $4) RETURNING id`,
        [org.id, hui.user.id, status === 'pending' ? plusDays(NEXT, 7) : NEXT, status]);
      const { rows: [l] } = await db.pool.query(
        `INSERT INTO timesheet_lines (timesheet_id, activity, source, hours) VALUES ($1, 'Admin', 'manual', '{2,0,0,0,0,0,0}') RETURNING id`, [t.id]);
      return { id: t.id, lineId: l.id };
    };
    const draft = await seed('rejected');
    const r = await hui.agent.get(`/api/timesheets/${draft.id}`);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('future_week');
    const put = await hui.agent.put(`/api/timesheets/${draft.id}/lines/${draft.lineId}/days/0`).send({ hours: 1 });
    expect(put.status).toBe(400);
    expect(put.body.error).toMatch(/can be changed/);
    expect((await hui.agent.post(`/api/timesheets/${draft.id}/lines`).send({ activity: 'Admin' })).status).toBe(400);
    expect((await hui.agent.delete(`/api/timesheets/${draft.id}/lines/${draft.lineId}`)).status).toBe(400);
    // Amend / resubmit: a rejected future sheet cannot be resubmitted.
    const sub = await hui.agent.post(`/api/timesheets/${draft.id}/submit`);
    expect(sub.status).toBe(400);
    expect(sub.body.code).toBe('future_week');
    expect(sub.body.error).toMatch(/can be submitted/);
    expect((await statusOf(draft.id)).status).toBe('rejected');
    const { rows: [h] } = await db.pool.query(`SELECT hours::float8[] AS hours FROM timesheet_lines WHERE id = $1`, [draft.lineId]);
    expect(h.hours).toEqual([2, 0, 0, 0, 0, 0, 0]);
    const ov = await owner.agent.get(`/api/timesheets/${draft.id}`);
    expect(ov.status).toBe(200);
    expect(ov.body.timesheet.future).toBe(true);
    const pend = await seed('pending');
    expect((await hui.agent.post(`/api/timesheets/${pend.id}/revoke`)).status).toBe(200);
    expect((await hui.agent.post(`/api/timesheets/${pend.id}/submit`)).status).toBe(400);
    expect((await statusOf(pend.id)).status).toBe('revoked');
  });

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dayLabel = (week, i) => { const [y, m, d] = plusDays(week, i).split('-').map(Number); return `${DAYN[i]} ${d} ${MON[m - 1]} ${y}`; };

  test('DECISION TIMESHEETS-5 (owner decision 7 Dec) a save that takes a day over 24 h is refused 400, naming the day; exactly 24 h is fine', async () => {
    const s = await openWeek(hui.agent, WEEK);
    const a = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' })).body.lineId;
    const b = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Supervision' })).body.lineId;
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/2`).send({ hours: 20 }).expect(200);
    const r = await hui.agent.put(`/api/timesheets/${s.id}/lines/${b}/days/2`).send({ hours: 20 });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ code: 'day_over_24', error: `${dayLabel(WEEK, 2)} would total 40.00 h — a day cannot be more than 24 hours` });
    // Nothing was written.
    const { rows: [l] } = await db.pool.query(`SELECT hours::float8[] AS hours FROM timesheet_lines WHERE id = $1`, [b]);
    expect(l.hours[2]).toBe(0);
    expect((await hui.agent.put(`/api/timesheets/${s.id}/lines/${b}/days/2`).send({ hours: 4.01 })).status).toBe(400);
    const ok = await hui.agent.put(`/api/timesheets/${s.id}/lines/${b}/days/2`).send({ hours: 4 });
    expect(ok.status).toBe(200);
    expect(ok.body.timesheet.totals.days[2]).toBe(24);
    // Other days are unaffected by Wednesday being full.
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${b}/days/3`).send({ hours: 24 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/submit`)).status).toBe(200);
  });

  test('DECISION TIMESHEETS-5 a day the calendar filled past 24 h cannot be submitted (message names the day); lowering a cell is allowed and fixes it', async () => {
    await block(hui.user, { date: plusDays(WEEK, 4), start: '00:00', minutes: 23 * 60, type: 'admin' });
    const s = await openWeek(hui.agent, WEEK);
    const a = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Supervision' })).body.lineId;
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/4`).send({ hours: 1 }).expect(200);
    // The calendar grows the block: the day is now 25 h.
    await db.pool.query(`UPDATE events SET end_time = start_time + interval '24 hours' WHERE user_id = $1`, [hui.user.id]);
    const again = await openWeek(hui.agent, WEEK);
    expect(again.totals.days[4]).toBe(25);
    const r = await hui.agent.post(`/api/timesheets/${s.id}/submit`);
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ code: 'day_over_24', error: `${dayLabel(WEEK, 4)} totals 25.00 h — a day cannot be more than 24 hours` });
    expect((await statusOf(s.id)).status).toBe('draft');
    // Lowering while still over is allowed (step by step); raising is not.
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/4`).send({ hours: 0.5 }).expect(200);
    expect((await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/4`).send({ hours: 0.75 })).status).toBe(400);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/submit`)).status).toBe(400);
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/4`).send({ hours: 0 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/submit`)).body.timesheet.status).toBe('pending');
  });

  test('DECISION TIMESHEETS-5 amend: a rejected sheet whose day went over 24 h cannot be resubmitted until it is corrected', async () => {
    const { id, lineId } = await submitted(WEEK, 2); // Admin 2 h on Monday
    await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'Monday?' }).expect(200);
    // Her calendar now holds 23 h of admin on Monday; reopening the rejected sheet refills it.
    await block(hui.user, { date: WEEK, start: '00:00', minutes: 23 * 60, type: 'admin' });
    const reopened = await openWeek(hui.agent, WEEK);
    expect(reopened.totals.days[0]).toBe(25);
    const r = await hui.agent.post(`/api/timesheets/${id}/submit`);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe(`${dayLabel(WEEK, 0)} totals 25.00 h — a day cannot be more than 24 hours`);
    expect((await statusOf(id)).status).toBe('rejected');
    await hui.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 1 }).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${id}/submit`)).body.timesheet.status).toBe('pending');
    expect((await auditActions(id)).map(a => a.action)).toEqual(['timesheet.submitted', 'timesheet.rejected', 'timesheet.submitted']);
  });

  test('DECISION TIMESHEETS-6 the same activity can appear twice under one heading (manual duplicate of a line)', async () => {
    const s = await openWeek(hui.agent, WEEK);
    expect((await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' })).status).toBe(200);
    const r = await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' });
    expect(r.status).toBe(200);
    expect(r.body.timesheet.overheads.filter(l => l.activity === 'Admin')).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// TIMESHEETS-7 (owner decision, 7 Dec 2026): in-portal notifications only, no
// email. submit / revoke → the practice's owner; approve / reject (with the
// reason) / unapprove → the staff member. Each transition: exactly one
// notification, to the right person, and nothing for anyone else — another
// practice's owner, a same-practice admin or therapist, or the actor.
describe.each(ROUNDS)('round %i — TIMESHEETS-7 in-portal notifications', (round) => {
  const WEEK = WEEKS[round];
  let others;
  beforeEach(async () => {
    const org2 = await seedOrganisation('Other practice');
    others = {
      admin: await seedUser({ role: 'admin', organisation_id: org.id, name: 'Ada Admin' }),
      bea: await seedUser({ role: 'therapist', organisation_id: org.id, name: 'Bea Therapist' }),
      owner2: await seedUser({ role: 'owner', organisation_id: org2.id, name: 'Olga Other' }),
      tom: await seedUser({ role: 'therapist', organisation_id: org2.id, name: 'Tom Other' }),
    };
    await asContractor(others.bea.id);
    await asContractor(others.tom.id);
  });
  const tsNotes = async () => (await db.pool.query(
    `SELECT id, user_id, type, title, message, severity, status, related_entity, action_payload
       FROM user_notifications WHERE type LIKE 'timesheet\_%' ORDER BY id`)).rows;
  /** Run `fn`; expect exactly one new timesheet notification, to `to`, and return it. */
  async function exactlyOne(fn, to, type) {
    const before = (await tsNotes()).map(n => n.id);
    await fn();
    const fresh = (await tsNotes()).filter(n => !before.includes(n.id));
    expect(fresh).toHaveLength(1);
    expect(fresh[0].user_id).toBe(to);
    expect(fresh[0].type).toBe(type);
    expect(fresh[0].status).toBe('unread');
    expect(fresh[0].related_entity).toBe('timesheets');
    const { rows: [all] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM user_notifications WHERE type LIKE 'timesheet\_%' AND user_id <> ALL($1::uuid[])`, [[owner.user.id, hui.user.id]]);
    expect(all.n).toBe(0);
    return fresh[0];
  }

  test('TIMESHEETS-7 submit → one notification to the owner only, naming her and the week', async () => {
    const d = await draftWithAdmin(WEEK);
    const n = await exactlyOne(() => hui.agent.post(`/api/timesheets/${d.id}/submit`).expect(200), owner.user.id, `timesheet_submit:${d.id}`);
    expect(n.title).toBe('Timesheet submitted');
    expect(n.message).toContain('Hui Hui Lim');
    expect(n.message).toContain(`week of ${Number(WEEK.slice(8))} Nov 2026`);
    expect(n.action_payload).toMatchObject({ kind: 'timesheet', timesheetId: d.id, weekStart: WEEK });
    expect((await tsNotes()).filter(x => x.user_id === hui.user.id)).toHaveLength(0);
  });

  test('TIMESHEETS-7 revoke → one notification to the owner only', async () => {
    const { id } = await submitted(WEEK);
    const n = await exactlyOne(() => hui.agent.post(`/api/timesheets/${id}/revoke`).expect(200), owner.user.id, `timesheet_revoke:${id}`);
    expect(n.title).toBe('Timesheet revoked');
    expect(n.message).toContain('Hui Hui Lim');
  });

  test('TIMESHEETS-7 approve → one notification to the staff member only', async () => {
    const { id } = await submitted(WEEK);
    const n = await exactlyOne(() => owner.agent.post(`/api/timesheets/${id}/approve`).expect(200), hui.user.id, `timesheet_approve:${id}`);
    expect(n).toMatchObject({ title: 'Timesheet approved', severity: 'success' });
  });

  test('TIMESHEETS-7 reject → one notification to the staff member only, carrying the reason', async () => {
    const { id } = await submitted(WEEK);
    const n = await exactlyOne(() => owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: `  Monday is missing R${round}  ` }).expect(200),
      hui.user.id, `timesheet_reject:${id}`);
    expect(n).toMatchObject({ title: 'Timesheet rejected', severity: 'warning' });
    expect(n.message).toContain(`Reason: Monday is missing R${round}.`);
    const bare = await submitted(WEEKS[round % 3 + 1]);
    const n2 = await exactlyOne(() => owner.agent.post(`/api/timesheets/${bare.id}/reject`).send({}).expect(200), hui.user.id, `timesheet_reject:${bare.id}`);
    expect(n2.message).toContain('Reason: no reason given.');
  });

  test('TIMESHEETS-7 unapprove → one notification to the staff member only', async () => {
    const { id } = await submitted(WEEK);
    await owner.agent.post(`/api/timesheets/${id}/approve`).expect(200);
    const n = await exactlyOne(() => owner.agent.post(`/api/timesheets/${id}/unapprove`).expect(200), hui.user.id, `timesheet_unapprove:${id}`);
    expect(n.title).toBe('Timesheet approval withdrawn');
  });

  test('TIMESHEETS-7 resubmit after a rejection notifies the owner once more; the whole cycle is one per transition', async () => {
    const { id } = await submitted(WEEK);
    await owner.agent.post(`/api/timesheets/${id}/reject`).send({ comment: 'fix' }).expect(200);
    await exactlyOne(() => hui.agent.post(`/api/timesheets/${id}/submit`).expect(200), owner.user.id, `timesheet_submit:${id}`);
    const all = await tsNotes();
    expect(all.map(n => [n.user_id, n.type.split(':')[0]])).toEqual([
      [owner.user.id, 'timesheet_submit'], [hui.user.id, 'timesheet_reject'], [owner.user.id, 'timesheet_submit']]);
  });

  test('TIMESHEETS-7 refused transitions leave no notification', async () => {
    const d = await draftWithAdmin(WEEK);
    expect((await owner.agent.post(`/api/timesheets/${d.id}/approve`)).status).toBe(409);
    expect((await hui.agent.post(`/api/timesheets/${d.id}/approve`)).status).toBe(403);
    expect((await hui.agent.post(`/api/timesheets/${d.id}/revoke`)).status).toBe(409);
    expect((await owner.agent.post(`/api/timesheets/${d.id}/submit`)).status).toBe(403);
    const empty = await openWeek(hui.agent, WEEKS[round % 3 + 1]);
    expect((await hui.agent.post(`/api/timesheets/${empty.id}/submit`)).status).toBe(400);
    await hui.agent.post(`/api/timesheets/${d.id}/submit`).expect(200);
    expect((await hui.agent.post(`/api/timesheets/${d.id}/submit`)).status).toBe(409);
    expect(await tsNotes()).toHaveLength(1);
  });

  test('TIMESHEETS-7 two owners in the practice each get one; the other practice gets none', async () => {
    const second = await seedUser({ role: 'owner', organisation_id: org.id, name: 'Second Owner' });
    const gone = await seedUser({ role: 'owner', organisation_id: org.id, name: 'Gone Owner', is_active: false, account_status: 'deactivated' });
    const { id } = await submitted(WEEK);
    const rows = await tsNotes();
    expect(rows.map(r => r.user_id).sort()).toEqual([owner.user.id, second.id].sort());
    expect(rows.every(r => r.type === `timesheet_submit:${id}`)).toBe(true);
    expect(rows.some(r => [gone.id, others.owner2.id, others.admin.id, others.bea.id, others.tom.id].includes(r.user_id))).toBe(false);
  });

  test('TIMESHEETS-7 another practice\'s submit reaches only that practice\'s owner', async () => {
    const tom = { agent: request.agent(app) };
    await db.pool.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [others.tom.id, await bcrypt.hash(PASSWORD, 4)]);
    expect((await tom.agent.post('/api/auth/login').send({ email: others.tom.email, password: PASSWORD })).status).toBe(200);
    const s = (await tom.agent.get(`/api/timesheets/me/week?date=${WEEK}`).expect(200)).body.timesheet;
    const r = await tom.agent.post(`/api/timesheets/${s.id}/lines`).send({ clientId: null, activity: 'Admin' }).expect(200);
    await tom.agent.put(`/api/timesheets/${s.id}/lines/${r.body.lineId}/days/0`).send({ hours: 2 }).expect(200);
    await tom.agent.post(`/api/timesheets/${s.id}/submit`).expect(200);
    const rows = await tsNotes();
    expect(rows.map(x => x.user_id)).toEqual([others.owner2.id]);
    const mine = (await owner.agent.get('/api/notifications').expect(200)).body.notifications;
    expect(mine.filter(n => String(n.type).startsWith('timesheet_'))).toHaveLength(0);
  });

  test('TIMESHEETS-7 the bell: each person sees only their own; mark-as-read works and is scoped', async () => {
    const { id } = await submitted(WEEK);
    const ownerList = (await owner.agent.get('/api/notifications').expect(200)).body.notifications.filter(n => String(n.type).startsWith('timesheet_'));
    expect(ownerList).toHaveLength(1);
    expect(ownerList[0]).toMatchObject({ type: `timesheet_submit:${id}`, status: 'unread', relatedEntityType: 'timesheets' });
    const huiList = (await hui.agent.get('/api/notifications').expect(200)).body.notifications.filter(n => String(n.type).startsWith('timesheet_'));
    expect(huiList).toHaveLength(0);

    // She cannot mark (or dismiss) the owner's notification — the row is untouched.
    await hui.agent.patch(`/api/notifications/${ownerList[0].id}`).send({ status: 'read' }).expect(200);
    await hui.agent.patch(`/api/notifications/${ownerList[0].id}`).send({ status: 'dismissed' }).expect(200);
    await hui.agent.post('/api/notifications/mark-all-read').expect(200);
    expect((await tsNotes())[0].status).toBe('unread');

    // The owner marks it read.
    await owner.agent.patch(`/api/notifications/${ownerList[0].id}`).send({ status: 'read' }).expect(200);
    expect((await tsNotes())[0].status).toBe('read');
    const again = (await owner.agent.get('/api/notifications').expect(200)).body.notifications.filter(n => String(n.type).startsWith('timesheet_'));
    expect(again).toEqual([expect.objectContaining({ id: ownerList[0].id, status: 'read' })]);

    // Her approval notice: mark-all-read clears hers and leaves the owner's alone.
    await owner.agent.post(`/api/timesheets/${id}/approve`).expect(200);
    const mineNow = (await hui.agent.get('/api/notifications').expect(200)).body.notifications.filter(n => String(n.type).startsWith('timesheet_'));
    expect(mineNow).toEqual([expect.objectContaining({ type: `timesheet_approve:${id}`, status: 'unread' })]);
    await hui.agent.post('/api/notifications/mark-all-read').expect(200);
    const after = await tsNotes();
    expect(after.find(n => n.user_id === hui.user.id).status).toBe('read');
    expect(after.find(n => n.user_id === owner.user.id).status).toBe('read');
  });
});

// ════════════════════════════════════════════════════════════════════════════
// RETEST round 1 (TIMESHEETS-2 fix 4350630): the year-1 boundary either side.
describe.each(ROUNDS)('round %i — retest 1: week-date lower boundary', () => {
  test('BUG TIMESHEETS-R1-1 a date in the first week of year 1 opens (Monday 0001-01-01); year-0 dates are 400', async () => {
    for (const d of ['0001-01-01', '0001-01-07']) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect(r.status).toBe(200);
      expect(r.body.timesheet ? r.body.timesheet.weekStart : r.body.weekStart).toBe('0001-01-01');
    }
    for (const d of ['0000-12-31', '0000-01-01', '0000-02-29']) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('date must be YYYY-MM-DD');
    }
  });
});

describe.each(ROUNDS)('round %i — retest 1: week-date upper boundary', () => {
  test('BUG TIMESHEETS-R1-1b the last valid dates (year 9999) answer 200 or 400, never 500', async () => {
    for (const d of ['9999-12-20', '9999-12-31']) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect([200, 400]).toContain(r.status);
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════
// RETEST round 2 (TIMESHEETS-R1-1 fix ec0eee1): exact edges + a whole lifecycle
// on the first and last openable weeks, with an event on each edge day.
describe.each(ROUNDS)('round %i — retest 2: week-date edges exact', () => {
  // TIMESHEETS-4 (7 Dec): year-9999 weeks are future weeks now — 400 future_week, still never 500.
  test('R2 exact edges: 0001-01-01..07 open; 9999-12-19..26 are future (400 future_week); 9999-12-27..31 and year 0 are 400; never 500', async () => {
    const open = { '0001-01-01': '0001-01-01', '0001-01-07': '0001-01-01', '0001-01-08': '0001-01-08' };
    for (const [d, ws] of Object.entries(open)) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect([d, r.status]).toEqual([d, 200]);
      expect(r.body.timesheet.weekStart).toBe(ws);
    }
    for (const d of ['9999-12-19', '9999-12-20', '9999-12-26']) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect([d, r.status, r.body.code]).toEqual([d, 400, 'future_week']);
    }
    for (const d of ['9999-12-27', '9999-12-31', '0000-12-31']) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${d}`);
      expect([d, r.status, r.body.error]).toEqual([d, 400, 'date must be YYYY-MM-DD']);
    }
  });

  test('R2 lifecycle on the first week (the last week, 9999, is a future week since TIMESHEETS-4): add line, hours, submit, owner sees and approves', async () => {
    await block(hui.user, { date: '0001-01-01', minutes: 60 });
    for (const wk of ['0001-01-01']) {
      const d = await submitted(wk, 2);
      const rv = await owner.agent.get('/api/timesheets/review');
      expect(rv.status).toBe(200);
      const g = await owner.agent.get(`/api/timesheets/${d.id}`);
      expect(g.status).toBe(200);
      const a = await owner.agent.post(`/api/timesheets/${d.id}/approve`).send({});
      expect(a.status).toBe(200);
      expect((await statusOf(d.id)).status).toBe('approved');
      const h = await owner.agent.get(`/api/timesheets/user/${hui.user.id}`);
      expect(h.status).toBe(200);
    }
    const me = await hui.agent.get('/api/timesheets/me');
    expect(me.status).toBe(200);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// Final retest (resume round 1) probes — TIMESHEETS-1 with several sheets at once.
describe.each(ROUNDS)('round %i — F1 full time with several open sheets', (round) => {
  const WEEK = WEEKS[round];

  test('F1 rejected + pending + draft: only the two open ones reach her; she edits/adds/removes lines on the rejected one; draft stays closed; access ends when both are approved', async () => {
    const a = await submitted(WEEK);                       // will be rejected
    // Earlier weeks, never future ones (TIMESHEETS-4, 7 Dec).
    const b = await submitted(plusDays(WEEK, -21));        // stays pending
    const c = await draftWithAdmin(plusDays(WEEK, -42));    // a draft from contractor days
    await owner.agent.patch(`/api/admin/users/${hui.user.id}/employment-type`).send({ employmentType: 'full_time' }).expect(200);
    await owner.agent.post(`/api/timesheets/${a.id}/reject`).send({ comment: 'Fix it' }).expect(200);
    const me = (await hui.agent.get('/api/timesheets/me')).body;
    expect(me.access).toBe('pending-only');
    expect(me.timesheets.map(t => t.id).sort()).toEqual([a.id, b.id].sort());
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${WEEK}`)).body.timesheet.id).toBe(a.id);
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${plusDays(WEEK, -21)}`)).body.timesheet).toMatchObject({ id: b.id, status: 'pending', editable: false });
    // The draft is not open: no view, no edit, no submit, no week open.
    expect((await hui.agent.get(`/api/timesheets/me/week?date=${plusDays(WEEK, -42)}`)).status).toBe(403);
    expect((await hui.agent.get(`/api/timesheets/${c.id}`)).status).toBe(403);
    expect((await hui.agent.put(`/api/timesheets/${c.id}/lines/${c.lineId}/days/0`).send({ hours: 5 })).status).toBe(403);
    expect((await hui.agent.post(`/api/timesheets/${c.id}/submit`)).status).toBe(403);
    expect((await statusOf(c.id)).status).toBe('draft');
    // The pending one is not editable.
    expect((await hui.agent.put(`/api/timesheets/${b.id}/lines/${b.lineId}/days/0`).send({ hours: 5 })).status).toBe(409);
    // Add + remove a line on the rejected one.
    const add = await hui.agent.post(`/api/timesheets/${a.id}/lines`).send({ clientId: null, activity: 'Supervision' });
    expect(add.status).toBe(200);
    expect((await hui.agent.delete(`/api/timesheets/${a.id}/lines/${add.body.lineId}`)).status).toBe(200);
    // Revoke the pending one: still hers.
    expect((await hui.agent.post(`/api/timesheets/${b.id}/revoke`)).status).toBe(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.timesheets.map(t => t.status).sort()).toEqual(['rejected', 'revoked']);
    await hui.agent.post(`/api/timesheets/${a.id}/submit`).expect(200);
    await hui.agent.post(`/api/timesheets/${b.id}/submit`).expect(200);
    await owner.agent.post(`/api/timesheets/${a.id}/approve`).expect(200);
    expect((await hui.agent.get('/api/timesheets/me')).body.access).toBe('pending-only');
    await owner.agent.post(`/api/timesheets/${b.id}/approve`).expect(200);
    expect((await hui.agent.get('/api/timesheets/me')).body).toEqual({ access: 'none', timesheets: [] });
    // Owner unapprove reopens one (pending): access comes back for that sheet only.
    await owner.agent.post(`/api/timesheets/${a.id}/unapprove`).expect(200);
    const back = (await hui.agent.get('/api/timesheets/me')).body;
    expect(back.access).toBe('pending-only');
    expect(back.timesheets.map(t => t.id)).toEqual([a.id]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// DECISIONS RETEST round 1 (auditor, 7 Dec 2026) — TIMESHEETS-3/4/5/7 driven
// through wrong role, another practice, bad input and double submission.
// Uncommitted auditor probes.
describe.each(ROUNDS)('round %i — D1 decisions retest probes', (round) => {
  const WEEK = WEEKS[round];
  const tsNotes = async () => (await db.pool.query(
    `SELECT user_id, type FROM user_notifications WHERE type LIKE 'timesheet\\_%' ORDER BY id`)).rows;
  const cellOf = async lineId => (await db.pool.query(`SELECT hours::float8[] AS h FROM timesheet_lines WHERE id = $1`, [lineId])).rows[0].h;

  test('D1 wrong role: admin / read_only / another therapist cannot approve, reject, unapprove, submit or edit; no notification', async () => {
    const admin = await login(app, { role: 'admin', organisation_id: org.id });
    const ro = await login(app, { role: 'read_only', organisation_id: org.id });
    const bea = await login(app, { role: 'therapist', organisation_id: org.id });
    await asContractor(bea.user.id);
    const { id, lineId } = await submitted(WEEK, 3);
    const before = (await tsNotes()).length;
    for (const who of [admin, ro, bea, hui]) {
      for (const a of ['approve', 'reject', 'unapprove']) {
        expect((await who.agent.post(`/api/timesheets/${id}/${a}`).send({ comment: 'x' })).status).toBe(403);
      }
    }
    for (const who of [admin, ro, bea]) {
      expect([403, 404]).toContain((await who.agent.post(`/api/timesheets/${id}/revoke`)).status);
      expect([403, 404]).toContain((await who.agent.post(`/api/timesheets/${id}/submit`)).status);
      expect([403, 404]).toContain((await who.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/1`).send({ hours: 5 })).status);
    }
    expect((await statusOf(id)).status).toBe('pending');
    expect(await cellOf(lineId)).toEqual([3, 0, 0, 0, 0, 0, 0]);
    expect((await tsNotes()).length).toBe(before);
  });

  test('D1 another practice: its owner cannot see, approve or reject; no notification crosses; her therapist cannot touch the sheet', async () => {
    const org2 = await seedOrganisation('Other D1');
    const o2 = await login(app, { role: 'owner', organisation_id: org2.id });
    const t2 = await login(app, { role: 'therapist', organisation_id: org2.id });
    await asContractor(t2.user.id);
    const { id, lineId } = await submitted(WEEK, 2);
    expect((await o2.agent.get(`/api/timesheets/${id}`)).status).toBe(404);
    for (const a of ['approve', 'reject', 'unapprove']) expect((await o2.agent.post(`/api/timesheets/${id}/${a}`).send({ comment: 'x' })).status).toBe(404);
    expect((await t2.agent.post(`/api/timesheets/${id}/revoke`)).status).toBe(404);
    expect((await t2.agent.put(`/api/timesheets/${id}/lines/${lineId}/days/0`).send({ hours: 9 })).status).toBe(404);
    expect((await statusOf(id)).status).toBe('pending');
    const notes = await tsNotes();
    expect(notes.map(n => n.user_id)).toEqual([owner.user.id]);
    const o2bell = (await o2.agent.get('/api/notifications').expect(200)).body.notifications.filter(n => String(n.type).startsWith('timesheet_'));
    expect(o2bell).toHaveLength(0);
  });

  test('D1 bad input: hours / day / line / week / sheet id refused, nothing written, no 500', async () => {
    const s = await openWeek(hui.agent, WEEK);
    const a = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' })).body.lineId;
    for (const hours of ['abc', -1, '-1', 25, '24.5', 'NaN', null, '', '1e1', {}, [], 'Infinity']) {
      const r = await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/0`).send({ hours });
      expect(r.status).toBe(400);
    }
    for (const day of ['7', '-1', 'x', '1.5']) {
      expect((await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/${day}`).send({ hours: 1 })).status).toBe(400);
    }
    expect((await hui.agent.put(`/api/timesheets/${s.id}/lines/not-a-uuid/days/0`).send({ hours: 1 })).status).toBe(404);
    expect((await hui.agent.post(`/api/timesheets/not-a-uuid/submit`)).status).toBe(404);
    for (const d of ['2026-13-01', 'tomorrow', '', '2026-02-30']) {
      const r = await hui.agent.get(`/api/timesheets/me/week?date=${encodeURIComponent(d)}`);
      expect(r.status).toBeLessThan(500);
    }
    expect(await cellOf(a)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    // 0-hour sheet still refused after all the bad input
    expect((await hui.agent.post(`/api/timesheets/${s.id}/submit`)).body.code).toBe('empty_timesheet');
  });

  test('D1 rounding at the cap: 12.004 + 12.004 is 24.00 shown and allowed; 12.005 + 12.005 is refused', async () => {
    const s = await openWeek(hui.agent, WEEK);
    const a = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' })).body.lineId;
    const b = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Supervision' })).body.lineId;
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/0`).send({ hours: '12.004' }).expect(200);
    const ok = await hui.agent.put(`/api/timesheets/${s.id}/lines/${b}/days/0`).send({ hours: '12.004' });
    expect(ok.status).toBe(200);
    expect(ok.body.timesheet.totals.days[0]).toBe(24);
    await hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/1`).send({ hours: '12.005' }).expect(200);
    const no = await hui.agent.put(`/api/timesheets/${s.id}/lines/${b}/days/1`).send({ hours: '12.005' });
    expect(no.status).toBe(400);
    expect(no.body.code).toBe('day_over_24');
    expect((await hui.agent.post(`/api/timesheets/${s.id}/submit`)).status).toBe(200);
  });

  test('D1 double submission: two concurrent submits → one 200, one 409; one audit, one notification', async () => {
    const d = await draftWithAdmin(WEEK, 4);
    const rs = await Promise.all([hui.agent.post(`/api/timesheets/${d.id}/submit`), hui.agent.post(`/api/timesheets/${d.id}/submit`)]);
    expect(rs.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await auditActions(d.id)).filter(a => a.action === 'timesheet.submitted')).toHaveLength(1);
    expect((await tsNotes()).filter(n => n.type === `timesheet_submit:${d.id}`)).toHaveLength(1);
    // Double approve / reject race: one wins, one notification to her.
    const ap = await Promise.all([owner.agent.post(`/api/timesheets/${d.id}/approve`), owner.agent.post(`/api/timesheets/${d.id}/reject`).send({ comment: 'r' })]);
    expect(ap.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await tsNotes()).filter(n => n.user_id === hui.user.id)).toHaveLength(1);
  });

  test('D1 concurrent cell saves on two lines of one day cannot together pass 24 h', async () => {
    const s = await openWeek(hui.agent, WEEK);
    const a = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Admin' })).body.lineId;
    const b = (await hui.agent.post(`/api/timesheets/${s.id}/lines`).send({ activity: 'Supervision' })).body.lineId;
    const rs = await Promise.all([
      hui.agent.put(`/api/timesheets/${s.id}/lines/${a}/days/3`).send({ hours: 13 }),
      hui.agent.put(`/api/timesheets/${s.id}/lines/${b}/days/3`).send({ hours: 13 })]);
    expect(rs.map(r => r.status).sort()).toEqual([200, 400]);
    const { rows: [t] } = await db.pool.query(`SELECT SUM(hours[4])::float8 AS d FROM timesheet_lines WHERE timesheet_id = $1`, [s.id]);
    expect(t.d).toBe(13);
  });

  test('D1 future week: next Monday refused even for Full time with access; the owner cannot submit or edit; stored future draft gives no notification', async () => {
    const NEXT = plusDays(perthMonday(), 7);
    const r = await hui.agent.get(`/api/timesheets/me/week?date=${NEXT}`);
    expect(r.status).toBe(400);
    const { rows: [t] } = await db.pool.query(
      `INSERT INTO timesheets (organisation_id, user_id, week_start, status) VALUES ($1, $2, $3, 'draft') RETURNING id`, [org.id, hui.user.id, NEXT]);
    await db.pool.query(`INSERT INTO timesheet_lines (timesheet_id, activity, source, hours) VALUES ($1, 'Admin', 'manual', '{2,0,0,0,0,0,0}')`, [t.id]);
    expect((await hui.agent.post(`/api/timesheets/${t.id}/submit`)).status).toBe(400);
    expect((await owner.agent.post(`/api/timesheets/${t.id}/submit`)).status).toBe(403);
    expect((await statusOf(t.id)).status).toBe('draft');
    expect(await tsNotes()).toHaveLength(0);
    const list = (await hui.agent.get('/api/timesheets/me')).body;
    expect(list.currentWeekStart).toBe(perthMonday());
  });
});

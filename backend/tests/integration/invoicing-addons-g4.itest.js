'use strict';

/**
 * Invoicing add-ons, group 4 (owner, 7 Dec 2026):
 *   1. "Invoicing starts from" (migration 121, billing/invoicing-start.js).
 *      Work before it is never drafted, re-priced or flagged by any path; moving
 *      it later takes pre-start lines off unsent invoices (asked first, audited),
 *      deletes or voids an emptied one, and lists sent invoices without touching
 *      them; moving it earlier brings nothing back. Owner-only to change.
 * Same harness as invoicing-addons-g3.itest.js.
 */

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const { setMapsProvider } = require('../../billing/maps-adapter');
const DR = require('../../billing/day-route');
const RJ = require('../../billing/run-jobs');
const SB = require('../../billing/splose-billing-source');
const OFF = { isConfigured: () => false };
SB.setSploseSource(OFF);

const PASSWORD = 'G4Pass1!x';
const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-G4'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-G4', 'synthetic test squares', TRUE) RETURNING id`);
  for (let k = 1; k <= 7; k++) {
    const x0 = 100 + 2 * k, x1 = x0 + 1;
    const coords = Float64Array.from([x0, -20, x0, -19, x1, -19, x1, -20, x0, -20]);
    await db.pool.query(
      `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords)
       VALUES ($1,$2,0,$3,-20,$4,-19,$5)`, [ds.id, k, x0, x1, Buffer.from(coords.buffer)]);
  }
}
setMapsProvider({
  async geocode(address) { const m = /Zone MM(\d)/.exec(address); return m ? { ...zonePoint(Number(m[1])), precise: true, provider: 'test' } : null; },
  async route() { return { minutes: 10, km: 8, provider: 'test_routes' }; },
});

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../invoicing-routes'));
  return app;
}
async function login(app, role, orgId) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role, organisation_id: orgId, name: `${role} user` });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return { agent, user };
}

function perthYmd(d) { return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); }
const anchor = new Date(Date.now() - 21 * 86400000);
const dow = new Date(perthYmd(anchor) + 'T00:00:00Z').getUTCDay();
const MON = new Date(Date.parse(perthYmd(anchor) + 'T00:00:00Z') - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
const day = n => new Date(Date.parse(MON + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();
const yearsBefore = (ymd, n) => `${Number(ymd.slice(0, 4)) - n}${ymd.slice(4)}`;

async function practitioner(orgId, dates) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name: 'Pat Practitioner' });
  const schedule = {};
  for (const d of dates) { const wk = DR.weekKeyForDate(d); schedule[wk] = schedule[wk] || {}; schedule[wk][DR.dayKeyForDate(d)] = 'home-1'; }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: 'Base, Perth WA 6000' }] }), JSON.stringify(schedule)]);
  return u;
}
async function session_(user, { clientId, clientName, date, start = '09:00', minutes = 60, booking = null, eiOverrides = null }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
     VALUES ($1,$2,$3,$4,$5,'therapy','confirmed',$6,$7,$8,$9) RETURNING id`,
    [user.id, clientName, s, e, `${clientName} home, Zone MM1`, clientId, clientName, user.organisation_id,
      JSON.stringify({ ...(booking ? { booking } : {}), ...(eiOverrides ? { eiOverrides } : {}) })]);
  return r.id;
}
async function nf2fBlock(user, { date, start = '13:00', minutes = 60, clients, allocation }) {
  const s = utc(date, start), e = new Date(Date.parse(s) + minutes * 60000).toISOString();
  const booking = { kind: 'case-management', group: 'nf2f', clientId: clients[0].clientId, clientName: clients[0].clientName, clients };
  const { rows: [r] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, organisation_id, custom_metadata, categories)
     VALUES ($1,'Case Management',$2,$3,'','report','confirmed',$4,$5,'{"Case Management"}') RETURNING id`,
    [user.id, s, e, user.organisation_id, JSON.stringify({ booking })]);
  await db.pool.query(
    `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, accumulated_seconds, limit_seconds, allocation, non_billable_percent)
     VALUES ($1,$2,$3,'STOPPED',$4,$4,$5,0)`, [r.id, user.organisation_id, user.id, minutes * 60, JSON.stringify(allocation)]);
  return r.id;
}
const planManaged = (name, dob) => ({ participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: 'MARS Plan Manager', payerEmail: 'mars@pm.test', serviceAddress: `${name} home, Zone MM1`, ...(dob !== undefined ? { dateOfBirth: dob } : {}) });

async function profile(agent, clientId, body) { const r = await agent.put(`/api/invoicing/clients/${clientId}`).send(body); expect(r.status).toBe(200); return r.body; }
async function run(agent, from, to) { const r = await agent.post('/api/invoicing/runs').send({ from, to }); expect(r.status).toBe(201); return r.body.summary; }
async function invoiceFor(agent, clientId) {
  const r = await agent.get('/api/invoicing/invoices');
  if (r.status !== 200) console.log('DBG invoices', r.status, JSON.stringify(r.body));
  return r.body.invoices.find(i => i.client_id === clientId) || null;
}
async function linesFor(agent, clientId) {
  const inv = await invoiceFor(agent, clientId);
  if (!inv) return [];
  return (await agent.get(`/api/invoicing/invoices/${inv.id}`)).body.lines.filter(l => l.line_status === 'ACTIVE');
}
async function openIssues(agent, type) { const r = await agent.get('/api/invoicing/issues'); return r.body.issues.filter(i => i.issue_type === type && i.status === 'OPEN'); }
async function waitJobs() {
  for (let i = 0; i < 300 && [...RJ._jobs.values()].some(j => j.state === 'RUNNING'); i++) await new Promise(r => setTimeout(r, 50));
}

beforeAll(async () => { await seedMmmDataset(); });
beforeEach(async () => { await waitJobs(); await truncateAll(); require('../../auth')._resetLoginRateLimit(); SB.setSploseSource(OFF); });
afterAll(async () => {
  await waitJobs();
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-G4'`);
  await closePool();
});

async function allInvoices(agent) { return (await agent.get('/api/invoicing/invoices')).body.invoices; }
async function linesOf(invoiceId) {
  return (await db.pool.query(
    `SELECT component, line_status, to_char(service_date,'YYYY-MM-DD') AS d, removed_reason FROM invoice_lines WHERE invoice_id = $1 ORDER BY service_date`, [invoiceId])).rows;
}

/** Three clients: A on two weeks, B and C on the first week only. C's invoice is sent; B's is finalised, not sent. */
async function scene() {
  const app = buildApp(); const org = await seedOrganisation();
  const { agent, user: owner } = await login(app, 'owner', org.id);
  const pr = await practitioner(org.id, [day(0), day(7)]);
  for (const [id, name] of [['ca', 'Ann A'], ['cb', 'Bob B'], ['cc', 'Cat C']]) await profile(agent, id, planManaged(name, '1980-01-01'));
  const evA0 = await session_(pr, { clientId: 'ca', clientName: 'Ann A', date: day(0), start: '09:00' });
  const evA7 = await session_(pr, { clientId: 'ca', clientName: 'Ann A', date: day(7), start: '09:00' });
  await session_(pr, { clientId: 'cb', clientName: 'Bob B', date: day(0), start: '11:00' });
  await session_(pr, { clientId: 'cc', clientName: 'Cat C', date: day(0), start: '14:00' });
  await run(agent, day(0), day(13));
  const invs = await allInvoices(agent);
  const by = id => invs.filter(i => i.client_id === id);
  expect(by('ca')).toHaveLength(1); expect(by('cb')).toHaveLength(1); expect(by('cc')).toHaveLength(1);
  const [A, B, C] = [by('ca')[0], by('cb')[0], by('cc')[0]];
  await db.pool.query(`UPDATE invoices SET status = 'READY', finalised_at = NOW(), sent_status = 'NOT_SENT' WHERE id = $1`, [B.id]);
  await db.pool.query(`UPDATE invoices SET status = 'SENT', finalised_at = NOW(), sent_status = 'SENT', sent_at = NOW() WHERE id = $1`, [C.id]);
  return { app, org, agent, owner, pr, A, B, C, evA0, evA7 };
}

describe('1. invoicing starts from', () => {
  test('owner-only to change (403); anyone with manage_billing reads it; others are refused', async () => {
    const { app, org, agent } = await scene();
    const admin = await seedUser({ role: 'admin', organisation_id: org.id, password_hash: await bcrypt.hash(PASSWORD, 4), name: 'Fin Admin' });
    await db.pool.query(`UPDATE users SET permissions = '["manage_billing"]'::jsonb WHERE id = $1`, [admin.id]);
    const adm = request.agent(app);
    expect((await adm.post('/api/auth/login').send({ email: admin.email, password: PASSWORD })).status).toBe(200);
    expect((await adm.get('/api/invoicing/invoicing-start')).body).toEqual({ date: null, canChange: false });
    expect((await adm.post('/api/invoicing/invoicing-start/preview').send({ date: day(7) })).status).toBe(200);
    expect((await adm.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true })).status).toBe(403);
    const { agent: th } = await login(app, 'therapist', org.id);
    expect((await th.get('/api/invoicing/invoicing-start')).status).toBe(403);
    expect((await th.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true })).status).toBe(403);
    // Nothing changed.
    expect((await agent.get('/api/invoicing/invoicing-start')).body).toEqual({ date: null, canChange: true });
    expect((await agent.put('/api/invoicing/invoicing-start').send({ date: '2026-02-30', confirm: true })).status).toBe(400);
  });

  test('moving it later: asks first with the counts, then takes pre-start lines off unsent invoices, deletes the emptied one, lists the sent one untouched', async () => {
    const { agent, A, B, C } = await scene();
    const p = (await agent.post('/api/invoicing/invoicing-start/preview').send({ date: day(7) })).body;
    expect(p.later).toBe(true);
    expect(p.invoices).toBe(2);
    expect(p.readyInvoices).toBe(1);
    expect(p.unsent.find(u => u.id === A.id)).toMatchObject({ empties: false });
    expect(p.unsent.find(u => u.id === B.id)).toMatchObject({ empties: true, status: 'READY' });
    expect(p.sent).toEqual([expect.objectContaining({ id: C.id, status: 'SENT' })]);

    const ask = await agent.put('/api/invoicing/invoicing-start').send({ date: day(7) });
    expect(ask.status).toBe(409);
    expect(ask.body.code).toBe('CONFIRM_REQUIRED');
    expect(ask.body.preview.lines).toBe(p.lines);
    expect((await agent.get('/api/invoicing/invoicing-start')).body.date).toBeNull();   // nothing changed

    const done = await agent.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true });
    expect(done.status).toBe(200);
    expect(done.body.removed.map(r => r.id).sort()).toEqual([A.id, B.id].sort());
    expect(done.body.deleted).toEqual([expect.objectContaining({ id: B.id })]);
    expect(done.body.sent).toEqual([expect.objectContaining({ id: C.id })]);

    // A keeps its week-2 work only; the period starts on the start date.
    const aLines = await linesOf(A.id);
    expect(aLines.filter(l => l.line_status === 'ACTIVE').every(l => l.d >= day(7))).toBe(true);
    expect(aLines.filter(l => l.d < day(7)).every(l => l.line_status === 'VOIDED' && /invoicing start date/.test(l.removed_reason))).toBe(true);
    expect((await db.pool.query(`SELECT to_char(period_start,'YYYY-MM-DD') AS ps FROM invoices WHERE id = $1`, [A.id])).rows[0].ps).toBe(day(7));
    // B is gone; C (sent) is never changed.
    expect((await db.pool.query(`SELECT 1 FROM invoices WHERE id = $1`, [B.id])).rows).toHaveLength(0);
    expect((await db.pool.query(`SELECT status FROM invoices WHERE id = $1`, [C.id])).rows[0].status).toBe('SENT');
    expect((await linesOf(C.id)).every(l => l.line_status === 'ACTIVE')).toBe(true);
    // Audited.
    const audit = (await db.pool.query(`SELECT action, before_state, after_state FROM billing_audit_events WHERE action = 'billing.invoicing_start_changed'`)).rows;
    expect(audit).toEqual([expect.objectContaining({ before_state: { invoicingStartsFrom: null }, after_state: { invoicingStartsFrom: day(7) } })]);
    expect(Number((await db.pool.query(`SELECT COUNT(*) FROM billing_audit_events WHERE action = 'invoice.line_removed' AND reason LIKE 'Before the invoicing start date%'`)).rows[0].count)).toBeGreaterThan(0);
  });

  test('an emptied invoice that may not be deleted (its number went to a payer once) is voided instead', async () => {
    const { agent, B } = await scene();
    // Finalised, a failed text left a send stamp: still follows the calendar, but never hard-deleted.
    await db.pool.query(`UPDATE invoices SET sms_sent_at = NOW(), sms_status = 'FAILED' WHERE id = $1`, [B.id]);
    const done = await agent.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true });
    expect(done.status).toBe(200);
    expect(done.body.deleted).toEqual([]);
    expect(done.body.voided).toEqual([expect.objectContaining({ id: B.id })]);
    const row = (await db.pool.query(`SELECT status, void_reason FROM invoices WHERE id = $1`, [B.id])).rows[0];
    expect(row.status).toBe('VOID');
    expect(row.void_reason).toMatch(/before the invoicing start date/);
    // Voiding it raises no "work not on a draft" item: that work is before the start date.
    expect((await db.pool.query(`SELECT 1 FROM billing_issues WHERE issue_type = 'VOIDED_WORK_NOT_REDRAFTED' AND status = 'OPEN'`)).rows).toEqual([]);
  });

  test('no path drafts, re-prices or flags pre-start work afterwards', async () => {
    const { org, agent, A, pr, evA0 } = await scene();
    await agent.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true });
    // Complete invoicing over both weeks: no pre-start line comes back, no new invoice for B.
    const s = await run(agent, day(0), day(13));
    expect(s.invoicingStartsFrom).toBe(day(7));
    expect((await linesOf(A.id)).filter(l => l.line_status === 'ACTIVE' && l.d < day(7))).toEqual([]);
    expect((await allInvoices(agent)).filter(i => i.client_id === 'cb' && i.status !== 'VOID')).toEqual([]);
    // A range wholly before it does nothing at all (no run recorded).
    const runsBefore = Number((await db.pool.query(`SELECT COUNT(*) FROM invoice_runs`)).rows[0].count);
    const r = await agent.post('/api/invoicing/runs').send({ from: day(0), to: day(6) });
    expect(r.status).toBe(201);
    expect(r.body.summary.beforeInvoicingStart).toBe(true);
    expect(Number((await db.pool.query(`SELECT COUNT(*) FROM invoice_runs`)).rows[0].count)).toBe(runsBefore);
    // The calendar worker / split-screen re-price of a pre-start event changes nothing.
    await db.pool.query(`UPDATE events SET end_time = end_time + interval '30 minutes' WHERE id = $1`, [evA0]);
    await RJ.repriceNow({ orgId: org.id, eventIds: [evA0] });
    expect((await linesOf(A.id)).filter(l => l.line_status === 'ACTIVE' && l.d < day(7))).toEqual([]);
    // Needs attention never opens an item dated before it.
    const Issues = require('../../billing/billing-issues');
    const c = new Issues.IssueCollector();
    c.raise('NF2F_UNTIMED', { eventId: evA0, clientId: 'ca', practitionerId: pr.id, serviceDate: day(0), message: 'old' });
    c.raise('NF2F_UNTIMED', { eventId: evA0, clientId: 'ca', practitionerId: pr.id, serviceDate: day(8), message: 'new' });
    for (const it of c.list()) await Issues.upsertIssue(db.pool, org.id, null, it);
    const open = (await db.pool.query(`SELECT to_char(service_date,'YYYY-MM-DD') AS d FROM billing_issues WHERE status = 'OPEN' AND issue_type = 'NF2F_UNTIMED'`)).rows;
    expect(open).toEqual([{ d: day(8) }]);
  });

  test('setting it closes Needs attention items about pre-start work', async () => {
    const { org, agent, pr, evA0 } = await scene();
    const Issues = require('../../billing/billing-issues');
    const c = new Issues.IssueCollector();
    c.raise('NF2F_UNTIMED', { eventId: evA0, clientId: 'ca', practitionerId: pr.id, serviceDate: day(0), message: 'old' });
    for (const it of c.list()) await Issues.upsertIssue(db.pool, org.id, null, it);
    const out = await agent.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true });
    expect(out.body.issuesClosed).toBeGreaterThanOrEqual(1);
    expect((await db.pool.query(`SELECT status FROM billing_issues WHERE issue_type = 'NF2F_UNTIMED'`)).rows).toEqual([{ status: 'RESOLVED' }]);
  });

  test('moving it earlier (or clearing it) brings nothing back and names the range for Complete invoicing', async () => {
    const { agent, A } = await scene();
    await agent.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true });
    const earlier = await agent.put('/api/invoicing/invoicing-start').send({ date: day(3) });
    expect(earlier.status).toBe(200);
    expect(earlier.body).toMatchObject({ later: false, date: day(3), previous: day(7), reopened: { from: day(3), to: day(6) }, removed: [] });
    expect((await linesOf(A.id)).filter(l => l.line_status === 'ACTIVE' && l.d < day(7))).toEqual([]);
    const cleared = await agent.put('/api/invoicing/invoicing-start').send({ date: null });
    expect(cleared.body).toMatchObject({ date: null, reopened: { from: null, to: day(2) } });
    // Then Complete invoicing over the range drafts the old work again — by the owner's choice.
    await run(agent, day(0), day(6));
    expect((await linesOf(A.id)).filter(l => l.line_status === 'ACTIVE' && l.d < day(7)).length).toBeGreaterThan(0);
  });

  test('no start date = every date is invoiced as before', async () => {
    const { agent, A } = await scene();
    expect((await linesOf(A.id)).filter(l => l.line_status === 'ACTIVE' && l.d < day(7)).length).toBeGreaterThan(0);
    const s = await run(agent, day(0), day(13));
    expect(s.invoicingStartsFrom).toBeUndefined();
  });
});

describe('master G4-1 — a drafted session moved to before the start date comes off the unsent invoice', () => {
  const lineOf = async eventId => (await db.pool.query(
    `SELECT line_status, removed_reason FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'SESSION' ORDER BY updated_at DESC LIMIT 1`, [eventId])).rows[0];
  test('by a run of the week it moved into (wholly before the start), and by the calendar re-price; audited; without a start date it follows the event', async () => {
    const { org, agent, A, pr, evA7 } = await scene();
    expect((await agent.put('/api/invoicing/invoicing-start').send({ date: day(7), confirm: true })).status).toBe(200);
    await session_(pr, { clientId: 'ca', clientName: 'Ann A', date: day(8), start: '09:00' });   // keeps A's draft from emptying
    await run(agent, day(7), day(13));
    expect((await lineOf(evA7)).line_status).toBe('ACTIVE');
    // Moved on the calendar to a day before the start date.
    await db.pool.query(`UPDATE events SET start_time = start_time - interval '4 days', end_time = end_time - interval '4 days' WHERE id = $1`, [evA7]);
    const r = await agent.post('/api/invoicing/runs').send({ from: day(0), to: day(6) });
    expect([r.status, r.body.summary.beforeInvoicingStart]).toEqual([201, true]);
    expect(r.body.summary.sweptBeforeStart.removed).toEqual([expect.objectContaining({ id: A.id, lines: expect.any(Number) })]);
    expect(await lineOf(evA7)).toMatchObject({ line_status: 'VOIDED', removed_reason: `Before the invoicing start date (${day(7)})` });
    const { rows: audit } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'invoice.line_removed' AND reason LIKE 'Before the invoicing start date%'`);
    expect(audit.length).toBeGreaterThanOrEqual(1);
    // The calendar re-price path: another session drafted after the start, then moved before it.
    const ev = await session_(pr, { clientId: 'ca', clientName: 'Ann A', date: day(9), start: '10:00' });
    await run(agent, day(7), day(13));
    expect((await lineOf(ev)).line_status).toBe('ACTIVE');
    await db.pool.query(`UPDATE events SET start_time = start_time - interval '7 days', end_time = end_time - interval '7 days' WHERE id = $1`, [ev]);
    await RJ.repriceNow({ orgId: org.id, eventIds: [ev] });
    expect((await lineOf(ev)).line_status).toBe('VOIDED');
    // No start date: a moved session's line follows the event as before.
    expect((await agent.put('/api/invoicing/invoicing-start').send({ date: null })).status).toBe(200);
    const ev2 = await session_(pr, { clientId: 'ca', clientName: 'Ann A', date: day(10), start: '13:00' });
    await run(agent, day(7), day(13));
    await db.pool.query(`UPDATE events SET start_time = start_time - interval '1 day', end_time = end_time - interval '1 day' WHERE id = $1`, [ev2]);
    await run(agent, day(7), day(13));
    const { rows: [l2] } = await db.pool.query(
      `SELECT line_status, to_char(service_date,'YYYY-MM-DD') AS d FROM invoice_lines WHERE calendar_event_id = $1 AND component = 'SESSION' AND line_status = 'ACTIVE'`, [ev2]);
    expect(l2.d).toBe(day(9));
  });
});

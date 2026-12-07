'use strict';

/**
 * Invoicing add-ons, group 1 (owner, 7 Dec 2026): issue date = send date and
 * due = issue + 7, lines in date order, and the open audit minors (C302/C303,
 * A301/A302, D304/D306, E301). Same harness as invoicing-audit-fixes.itest.js:
 * real Postgres, a deterministic maps provider, Splose disconnected unless a
 * test injects a fake, a fake mail transport and a fake Xero client.
 */
// Email: a fake transport so sending is observable and nothing leaves the process.
const MAIL = { sent: [], fail: false, configured: true };
jest.mock('../../email', () => {
  const actual = jest.requireActual('../../email');
  return { ...actual,
    isEmailConfigured: () => MAIL.configured,
    sendTemplated: async (m) => { if (MAIL.fail) { const e = new Error('boom'); e.status = 503; throw e; } MAIL.sent.push(m); return { messageId: 'm' + MAIL.sent.length }; },
  };
});
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const { setMapsProvider } = require('../../billing/maps-adapter');
const DR = require('../../billing/day-route');
const { displayDate } = require('../../billing/session-billing');
// Splose is not part of these scenarios (invoicing-splose.itest.js covers it): disconnected, so nothing leaves the process.
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });

const PASSWORD = 'InvPass1!';

// ── Synthetic MMM dataset: zone k is the square lng [100+2k, 101+2k], lat [-20, -19]. ──
const zonePoint = k => ({ lng: 100.5 + 2 * k, lat: -19.5 });
async function seedMmmDataset() {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH'`);
  await db.pool.query(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const { rows: [ds] } = await db.pool.query(
    `INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH', 'synthetic test squares', TRUE) RETURNING id`);
  for (let k = 1; k <= 7; k++) {
    const x0 = 100 + 2 * k, x1 = x0 + 1;
    const coords = Float64Array.from([x0, -20, x0, -19, x1, -19, x1, -20, x0, -20]);
    await db.pool.query(
      `INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords)
       VALUES ($1,$2,0,$3,-20,$4,-19,$5)`, [ds.id, k, x0, x1, Buffer.from(coords.buffer)]);
  }
}

// ── Deterministic maps provider ──
const ROUTES = new Map();
function route(o, d, minutes, km) { ROUTES.set(`${o}>${d}`, { minutes, km }); }
const geocodeCalls = [];
const routeCalls = [];
setMapsProvider({
  async geocode(address) {
    geocodeCalls.push(address);
    const m = /Zone MM(\d)/.exec(address);
    if (!m) return null;
    return { ...zonePoint(Number(m[1])), precise: true, provider: 'test' };
  },
  async route(origin, destination) {
    routeCalls.push(`${origin}>${destination}`);
    if (/NOWHERE/.test(origin + destination)) return null;
    const hit = ROUTES.get(`${origin}>${destination}`);
    return hit ? { ...hit, provider: 'test_routes' } : { minutes: 10, km: 8, provider: 'test_routes' };
  },
});

function buildApp() {
  const app = express();
  app.use(bodyParser.json({ limit: '12mb' }));
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../invoicing-routes'));
  return app;
}

async function login(app, role, orgId, extra = {}) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role, organisation_id: orgId, name: extra.name || `${role} user` });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}

// Dates: a Monday–Friday week that finished well before "now".
function perthYmd(d) { return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); }
const now = new Date();
const anchor = new Date(now.getTime() - 21 * 86400000);
const dow = new Date(perthYmd(anchor) + 'T00:00:00Z').getUTCDay();
const MON = new Date(Date.parse(perthYmd(anchor) + 'T00:00:00Z') - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
const day = n => new Date(Date.parse(MON + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();

async function practitioner(orgId, name, baseAddr, dates, { remote = false } = {}) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name });
  const schedule = {};
  for (const d of dates) {
    const wk = DR.weekKeyForDate(d);
    schedule[wk] = schedule[wk] || {};
    schedule[wk][DR.dayKeyForDate(d)] = 'home-1';
  }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: remote ? 'remote' : 'local', addr: baseAddr }] }), JSON.stringify(schedule)]);
  return u;
}

async function event(user, { clientId, clientName, date, start = '09:00', minutes = 60, location, extra = {} }) {
  const startIso = utc(date, start);
  const endIso = new Date(Date.parse(startIso) + minutes * 60000).toISOString();
  const { rows: [e] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, is_teams_meeting)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [user.id, `${clientName || 'Session'}`, startIso, endIso, location ?? `${clientName} home, Perth WA 6000`, extra.eventType || 'therapy',
      extra.status || 'confirmed', clientId, clientName, user.organisation_id, !!extra.teams]);
  return e.id;
}

async function profile(agent, clientId, body) {
  const res = await agent.put(`/api/invoicing/clients/${clientId}`).send(body);
  expect(res.status).toBe(200);
  return res.body;
}
const ADULT_DOB = '1980-01-01';
const planManaged = (name, zone, pm = 'MARS Plan Manager') => ({
  participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: pm, payerEmail: `${pm.split(' ')[0].toLowerCase()}@pm.test`, serviceAddress: `${name} home, Zone MM${zone}`,
  dateOfBirth: ADULT_DOB,   // early intervention by age (7 Dec 2026): an adult bills the standard codes
});

async function invoices(agent, q = '') {
  const res = await agent.get(`/api/invoicing/invoices${q}`);
  expect(res.status).toBe(200);
  return res.body.invoices;
}
async function detail(agent, id) {
  const res = await agent.get(`/api/invoicing/invoices/${id}`);
  // Diagnostic for a rare, unreproduced 404 (seen 3 times, 21 Nov 2026): logs only when it happens.
  expect(res.status).toBe(200);
  return res.body;
}
async function run(agent, from, to, practitionerId) {
  const res = await agent.post('/api/invoicing/runs').send({ from, to, practitionerId });
  expect(res.status).toBe(201);
  return res.body.summary;
}
const active = lines => lines.filter(l => l.line_status === 'ACTIVE');
const byComp = (lines, c) => active(lines).filter(l => l.component === c);

beforeAll(async () => { await seedMmmDataset(); });
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  ROUTES.clear(); geocodeCalls.length = 0; routeCalls.length = 0;
});
afterAll(async () => {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH'`);
  await closePool();
});

const S = require('../../billing/session-billing');
const XP = require('../../billing/xero-invoice-push');
const Delivery = require('../../billing/invoice-delivery');
const SB = require('../../billing/splose-billing-source');
let CUR_ORG = null;
const TODAY = () => S.todayInTz('Australia/Perth');

function fakeXero() {
  const X = { tenant: 'tenant-1', invoices: [], contacts: [{ ContactID: 'c-alpha', Name: 'Alpha PM', ContactStatus: 'ACTIVE' }], posts: [], voids: [], roundOff: 0 };
  X.client = {
    tenant: async () => X.tenant,
    findInvoiceByNumber: async (_o, n) => X.invoices.filter(i => i.InvoiceNumber === n && i._tenant === X.tenant),
    getInvoices: async (_o, ids) => X.invoices.filter(i => ids.includes(i.InvoiceID) && i._tenant === X.tenant),
    findContacts: async (_o, name) => X.contacts.filter(c => c.Name === name),
    createContact: async () => { throw new Error('not allowed in test'); },
    createInvoice: async (_o, p, key) => {
      X.posts.push(p);
      const total = p.LineItems.reduce((a, l) => a + Math.round(l.LineAmount * 100), 0) / 100 + X.roundOff;
      const inv = { InvoiceID: 'x-' + (X.invoices.length + 1), InvoiceNumber: p.InvoiceNumber, Type: 'ACCREC', Status: p.Status,
        Contact: p.Contact, Total: total.toFixed(2), AmountPaid: 0, _key: key, _tenant: X.tenant };
      X.invoices.push(inv);
      return inv;
    },
    voidInvoice: async (_o, id) => { X.voids.push(id); const i = X.invoices.find(x => x.InvoiceID === id); if (i) i.Status = 'VOIDED'; return i; },
  };
  XP.setClient(X.client);
  return X;
}
const XENV = { ENABLE_XERO_WRITE: process.env.ENABLE_XERO_WRITE, ENABLE_XERO_INVOICE_PUSH: process.env.ENABLE_XERO_INVOICE_PUSH, INVOICE_SMS_ENABLED: process.env.INVOICE_SMS_ENABLED };
function restoreEnv() { Object.entries(XENV).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; }); XP.setClient(null); Delivery.setSmsProvider(null); }
beforeEach(() => { MAIL.sent.length = 0; MAIL.fail = false; MAIL.configured = true; restoreEnv(); });
afterAll(() => restoreEnv());

/** One finalised-able draft for client x1 (Alpha PM), issued in the past by hand so a send visibly re-issues it. */
async function oneDraft({ pm = 'Alpha PM', finalise = true, oldIssue = '2026-01-05' } = {}) {
  const app = buildApp();
  const org = await seedOrganisation();
  CUR_ORG = org.id;
  const { agent, user } = await login(app, 'owner', org.id);
  await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' });
  const pr = await practitioner(org.id, 'G1 P', 'Base, Perth WA 6000', [day(0)]);
  await profile(agent, 'x1', planManaged('Xero Client', 1, pm));
  const ev = await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(0), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
  await run(agent, day(0), day(0));
  const [inv] = await invoices(agent);
  if (oldIssue) await db.pool.query(`UPDATE invoices SET issue_date = $2, due_date = $3 WHERE id = $1`, [inv.id, oldIssue, S.addDays(oldIssue, 30)]);
  if (finalise) expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
  return { app, agent, org, user, pr, inv, ev };
}
const dates = async id => (await db.pool.query(`SELECT to_char(issue_date,'YYYY-MM-DD') AS issue, to_char(due_date,'YYYY-MM-DD') AS due FROM invoices WHERE id = $1`, [id])).rows[0];
const finalDocs = async id => (await db.pool.query(`SELECT version, is_final FROM invoice_documents WHERE invoice_id = $1 ORDER BY version`, [id])).rows;
const auditsOf = async (id, action) => (await db.pool.query(`SELECT before_state, after_state, reason FROM billing_audit_events WHERE invoice_id = $1 AND action = $2 ORDER BY created_at`, [id, action])).rows;

describe('1 — issue date = send date, due = issue + 7, always', () => {
  test('a new draft is due 7 days after issue, whatever the payment terms say', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958', paymentTermsDays: 30 });
    const pr = await practitioner(org.id, 'G1 P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'x1', { ...planManaged('Xero Client', 1, 'Alpha PM'), paymentTermsDays: 14 });
    await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(0), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    expect(await dates(inv.id)).toEqual({ issue: TODAY(), due: S.addDays(TODAY(), 7) });
  });

  test('a draft header edit moves due with the issue date; a typed due date that is not issue + 7 is refused', async () => {
    const { agent, inv } = await oneDraft({ finalise: false });
    const r = await agent.patch(`/api/invoicing/invoices/${inv.id}`).send({ issueDate: '2026-11-02' });
    expect(r.status).toBe(200);
    expect(await dates(inv.id)).toEqual({ issue: '2026-11-02', due: '2026-11-09' });
    const bad = await agent.patch(`/api/invoicing/invoices/${inv.id}`).send({ dueDate: '2026-11-30' });
    expect([bad.status, bad.body.code]).toEqual([400, 'DUE_FIXED']);
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}`).send({ issueDate: '2026-11-03', dueDate: '2026-11-10' })).status).toBe(200);
    expect(await dates(inv.id)).toEqual({ issue: '2026-11-03', due: '2026-11-10' });
    // Undo puts both back.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`).send({})).status).toBe(200);
    expect(await dates(inv.id)).toEqual({ issue: '2026-11-02', due: '2026-11-09' });
  });

  test('email: re-issued today before the Xero copy (Xero carries the same dates), final PDF made again, audited; a resend keeps them', async () => {
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    const X = fakeXero();
    const { agent, inv } = await oneDraft();
    const before = await finalDocs(inv.id);
    expect(before.filter(d => d.is_final)).toHaveLength(1);
    const r = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({});
    expect(r.body).toMatchObject({ sent: true });
    const want = { issue: TODAY(), due: S.addDays(TODAY(), 7) };
    expect(await dates(inv.id)).toEqual(want);
    expect(X.posts).toHaveLength(1);
    expect([X.posts[0].Date, X.posts[0].DueDate]).toEqual([want.issue, want.due]);
    const after = await finalDocs(inv.id);
    expect(after.filter(d => d.is_final)).toHaveLength(1);
    expect(after.find(d => d.is_final).version).toBeGreaterThan(before.find(d => d.is_final).version);
    // The attached PDF is the new final one.
    expect(MAIL.sent[0].attachments[0].filename).toBe(`${inv.invoice_number}.pdf`);
    const a = await auditsOf(inv.id, 'invoice.send_dates_set');
    expect(a).toHaveLength(1);
    expect(a[0].before_state).toEqual({ issueDate: '2026-01-05', dueDate: '2026-02-04' });
    expect(a[0].after_state).toMatchObject({ issueDate: want.issue, dueDate: want.due, via: 'email' });
    // A resend keeps the dates.
    await db.pool.query(`UPDATE invoices SET issue_date = '2026-01-06', due_date = '2026-01-13' WHERE id = $1`, [inv.id]);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ resend: true })).body).toMatchObject({ sent: true });
    expect(await dates(inv.id)).toEqual({ issue: '2026-01-06', due: '2026-01-13' });
    expect(await auditsOf(inv.id, 'invoice.send_dates_set')).toHaveLength(1);
  });

  test('Mark sent and SMS re-issue too; send selected (draft → final → Xero → email) carries the send date to Xero', async () => {
    const m = await oneDraft();
    expect((await m.agent.post(`/api/invoicing/invoices/${m.inv.id}/mark-sent`).send({})).status).toBe(200);
    expect(await dates(m.inv.id)).toEqual({ issue: TODAY(), due: S.addDays(TODAY(), 7) });
    expect((await finalDocs(m.inv.id)).filter(d => d.is_final)).toHaveLength(1);
    expect((await auditsOf(m.inv.id, 'invoice.send_dates_set'))[0].after_state.via).toBe('manual');

    await truncateAll(); require('../../auth')._resetLoginRateLimit();
    process.env.INVOICE_SMS_ENABLED = 'true';
    const texts = [];
    Delivery.setSmsProvider({ send: async (x) => { texts.push(x); } });
    const s = await oneDraft();
    expect((await s.agent.post(`/api/invoicing/invoices/${s.inv.id}/sms`).send({ to: '0400 000 000' })).status).toBe(200);
    expect(await dates(s.inv.id)).toEqual({ issue: TODAY(), due: S.addDays(TODAY(), 7) });
    expect(texts[0].text).toContain(`due ${S.displayDate(S.addDays(TODAY(), 7))}`);

    await truncateAll(); require('../../auth')._resetLoginRateLimit();
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    const X = fakeXero();
    const b = await oneDraft({ finalise: false });
    expect((await b.agent.post('/api/invoicing/invoices/send-batch').send({ ids: [b.inv.id] })).body.sent).toBe(1);
    expect([X.posts[0].Date, X.posts[0].DueDate]).toEqual([TODAY(), S.addDays(TODAY(), 7)]);
    expect(await dates(b.inv.id)).toEqual({ issue: TODAY(), due: S.addDays(TODAY(), 7) });
  });

  test('a copy Xero already holds keeps its dates (Xero has them); a refused send changes nothing', async () => {
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    const X = fakeXero();
    const { agent, inv } = await oneDraft();
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(200);   // catch-up copy, not a send
    expect([X.posts[0].Date]).toEqual(['2026-01-05']);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).body).toMatchObject({ sent: true });
    expect(await dates(inv.id)).toEqual({ issue: '2026-01-05', due: '2026-02-04' });
    expect(await auditsOf(inv.id, 'invoice.send_dates_set')).toHaveLength(0);
  });
});

describe('1 — migration 115: unsent invoices made due issue + 7; sent ones untouched; re-runnable', () => {
  test('a draft and an unsent final invoice move; a sent one does not; audited once', async () => {
    const sql = require('fs').readFileSync(require('path').join(__dirname, '../../migrations/118_invoice_due_issue_plus_7.sql'), 'utf8');
    const a = await oneDraft({ finalise: false });
    const { agent, org } = a;
    const pr2 = await practitioner(org.id, 'G1 Q', 'Base, Perth WA 6000', [day(1), day(2)]);
    await profile(agent, 'x2', planManaged('Other Client', 1, 'Alpha PM'));
    await profile(agent, 'x3', planManaged('Third Client', 1, 'Alpha PM'));
    await event(pr2, { clientId: 'x2', clientName: 'Other Client', date: day(1), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
    await event(pr2, { clientId: 'x3', clientName: 'Third Client', date: day(2), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
    await run(agent, day(1), day(2));
    const all = await invoices(agent);
    const ready = all.find(i => i.client_id === 'x2'), sent = all.find(i => i.client_id === 'x3');
    for (const i of [ready, sent]) expect((await agent.post(`/api/invoicing/invoices/${i.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${sent.id}/mark-sent`).send({})).status).toBe(200);
    for (const i of [a.inv, ready, sent]) await db.pool.query(`UPDATE invoices SET issue_date = '2026-10-01', due_date = '2026-10-31' WHERE id = $1`, [i.id]);
    await db.pool.query(sql);
    expect(await dates(a.inv.id)).toEqual({ issue: '2026-10-01', due: '2026-10-08' });
    expect(await dates(ready.id)).toEqual({ issue: '2026-10-01', due: '2026-10-08' });
    expect(await dates(sent.id)).toEqual({ issue: '2026-10-01', due: '2026-10-31' });
    expect((await finalDocs(ready.id)).filter(d => d.is_final)).toHaveLength(0);
    await db.pool.query(sql);   // re-runnable: nothing more
    expect(await auditsOf(ready.id, 'invoice.due_date_rule')).toHaveLength(1);
    expect(await auditsOf(sent.id, 'invoice.due_date_rule')).toHaveLength(0);
    // The final PDF is made again on view, with the new due date.
    const pdf = await agent.get(`/api/invoicing/invoices/${ready.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect((await finalDocs(ready.id)).filter(d => d.is_final)).toHaveLength(1);
  });
});

describe('2 — lines in date order everywhere (page, PDF view model, Xero copy)', () => {
  test('earliest service date first; within a day session → case noting → travel; hand-added lines on their day; old sort keys fixed at read time', async () => {
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    const X = fakeXero();
    const app = buildApp();
    const org = await seedOrganisation();
    CUR_ORG = org.id;
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' });
    const pr = await practitioner(org.id, 'Order P', 'Base Rd, Canning Vale', [day(0), day(1), day(2)]);
    await profile(agent, 'x1', planManaged('Xero Client', 1, 'Alpha PM'));
    route('Base Rd, Canning Vale', 'Xero Client home, Perth WA 6000', 30, 20);
    route('Xero Client home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 20);
    // Made out of order: the later day first, a late session before an early one.
    await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(2), start: '08:00' });
    await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(0), start: '15:00' });
    await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(1), start: '10:00' });
    await run(agent, day(0), day(4));
    const [inv] = await invoices(agent);
    // A hand-added line for the first day, and one with no date.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/lines`).send({ description: 'Report writing', quantity: 1, unitPrice: 10, serviceDate: day(0), reason: 'added by hand' })).status).toBe(201);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/lines`).send({ description: 'Undated extra', quantity: 1, unitPrice: 5, reason: 'added by hand' })).status).toBe(201);
    // An invoice made before this rule: its last day's session carries the smallest sort key.
    await db.pool.query(`UPDATE invoice_lines SET sort_order = 1 WHERE invoice_id = $1 AND service_date = $2 AND component = 'SESSION'`, [inv.id, day(2)]);
    const lines = active((await detail(agent, inv.id)).lines);
    const seq = lines.map(l => [l.service_date, l.component]);
    const dates = seq.map(x => x[0] || '9999');
    expect(dates).toEqual([...dates].sort());
    for (const d of [day(0), day(1)]) {
      const comps = seq.filter(x => x[0] === d).map(x => x[1]);
      expect(comps[0]).toBe('SESSION');
      expect(comps.indexOf('SESSION')).toBeLessThan(comps.indexOf('TRAVEL_LABOUR') === -1 ? 99 : comps.indexOf('TRAVEL_LABOUR'));
    }
    expect(seq.filter(x => x[0] === day(0)).pop()[1]).toBe('MANUAL');
    expect(seq[seq.length - 1]).toEqual([null, 'MANUAL']);
    // The PDF is drawn from the same read; the Xero copy goes in the same order.
    const Life = require('../../billing/invoice-lifecycle');
    const { vm } = await Life.pdfViewModel(db.pool, org.id, inv.id);
    expect(vm.lines.map(l => l.description)).toEqual(lines.map(l => l.description));
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(200);
    expect(X.posts[0].LineItems).toHaveLength(lines.length);
    X.posts[0].LineItems.forEach((li, k) => expect(li.Description).toContain(lines[k].description));
  });
});

describe('C303 — a description-only edit is kept when the calendar re-prices the line', () => {
  test('wording held; quantity and price still follow the calendar; the edit record stays (3 times)', async () => {
    const { agent, inv, ev, pr } = await oneDraft({ finalise: false, oldIssue: null });
    const session = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${session.id}`).send({ description: 'Therapy — home visit (wording by hand)' })).status).toBe(200);
    let minutes = 50;
    for (let t = 0; t < 3; t++) {
      minutes += 10;
      await db.pool.query(`UPDATE events SET end_time = start_time + ($2 || ' minutes')::interval WHERE id = $1`, [ev, String(minutes)]);
      await run(agent, day(0), day(0), pr.id);
      const l = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
      expect(l.description).toBe('Therapy — home visit (wording by hand)');
      expect(Number(l.duration_minutes)).toBe(minutes);
      expect(l.is_overridden).toBe(false);
      expect(l.calculation.overrides).toHaveLength(1);
    }
    // Undo of the wording edit puts the line back to following the calendar's wording.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`).send({})).status).toBe(200);
    await run(agent, day(0), day(0), pr.id);
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].description).not.toBe('Therapy — home visit (wording by hand)');
  });
});

describe('fix12 G1-2 — Undo of a description-only edit leaves the line priced from the calendar as it is now', () => {
  test('moved a day and +15 min after the wording edit: Undo shows the calendar\'s quantity, amount and date at once; Finalise locks those in', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    CUR_ORG = org.id;
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' });
    const pr = await practitioner(org.id, 'G1 P', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'x1', planManaged('Xero Client', 1, 'Alpha PM'));
    const ev = await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(0), start: '09:00', minutes: 60, location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(6));
    const [inv] = await invoices(agent);
    const before = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect(Number(before.quantity)).toBe(1);
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${before.id}`).send({ description: 'Therapy (wording by hand)' })).status).toBe(200);
    // The calendar moves the session a day later and 15 minutes longer; the line follows.
    await db.pool.query(`UPDATE events SET start_time = start_time + interval '1 day', end_time = end_time + interval '1 day 15 minutes' WHERE id = $1`, [ev]);
    await run(agent, day(0), day(6), pr.id);
    const movedDetail = await detail(agent, inv.id);
    const moved = byComp(movedDetail.lines, 'SESSION')[0];
    expect(Number(moved.quantity)).toBe(1.25);
    expect(moved.description).toBe('Therapy (wording by hand)');
    // Undo: no update in between — the line is the calendar's, never the edit's stale before-values.
    const u = await agent.post(`/api/invoicing/invoices/${inv.id}/undo`).send({});
    expect(u.status).toBe(200);
    const d = await detail(agent, inv.id);
    const l = byComp(d.lines, 'SESSION')[0];
    expect(Number(l.quantity)).toBe(1.25);
    expect(l.amount).toBe(moved.amount);
    expect(l.description).not.toBe('Therapy (wording by hand)');
    expect(l.description).not.toContain(displayDate(day(0)));
    expect(String(l.service_date).slice(0, 10)).toBe(day(1));
    expect(l.calculation.overrides || []).toHaveLength(0);
    expect(d.invoice.total).toBe(movedDetail.invoice.total);
    // Finalise straight after locks in the calendar's amount.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')[0].amount).toBe(moved.amount);
  });
});

describe('A301 — the voided-work item recomputes when the partial re-draft is deleted or voided', () => {
  async function threeWeeks() {
    const app = buildApp();
    const org = await seedOrganisation();
    CUR_ORG = org.id;
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const dates = [day(-13), day(-6), day(1)];
    const pr = await practitioner(org.id, 'Ann Weeks', 'Base Rd, Canning Vale', dates);
    await profile(agent, 'c1', planManaged('Oscar One', 1));
    for (const d of dates) await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: d, start: '09:00', location: 'A home, Perth WA 6000' });
    await run(agent, day(-14), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    return { agent, org, pr, inv, mondays: [day(-14), day(-7), day(0)] };
  }
  const item = async (orgId) => (await db.pool.query(
    `SELECT id, status, message FROM billing_issues WHERE organisation_id = $1 AND issue_type = 'VOIDED_WORK_NOT_REDRAFTED' ORDER BY created_at DESC, last_seen_at DESC LIMIT 1`, [orgId])).rows[0];
  const weekWord = d => `week of ${S.displayDate(d).replace(/ \d{4}$/, '')}`;

  test('deleted: the item names every week again; voided: the same; all weeks back closes it', async () => {
    const { agent, org, pr, inv, mondays } = await threeWeeks();
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong plan manager' })).status).toBe(200);
    // The live re-price drafts one week…
    await run(agent, day(0), day(6), pr.id);
    let it = await item(org.id);
    expect(it.message).not.toContain(weekWord(mondays[2]));
    const partial = (await invoices(agent)).find(i => i.client_id === 'c1' && i.status !== 'VOID');
    // …and that partial draft is deleted: the item names that week again.
    expect((await agent.delete(`/api/invoicing/invoices/${partial.id}`)).status).toBe(200);
    it = await item(org.id);
    expect(it.status).toBe('OPEN');
    for (const m of mondays) expect(it.message).toContain(weekWord(m));
    // Every week back on a draft closes it; voiding that draft brings it back with every week.
    await run(agent, day(-14), day(4));
    expect((await item(org.id)).status).toBe('RESOLVED');
    const full = (await invoices(agent)).find(i => i.client_id === 'c1' && i.status !== 'VOID');
    expect((await agent.post(`/api/invoicing/invoices/${full.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${full.id}/void`).send({ reason: 'Wrong again' })).status).toBe(200);
    const { rows: open } = await db.pool.query(
      `SELECT invoice_id, message FROM billing_issues WHERE organisation_id = $1 AND issue_type = 'VOIDED_WORK_NOT_REDRAFTED' AND status = 'OPEN'`, [org.id]);
    const first = open.find(r => r.invoice_id === inv.id);
    expect(first).toBeTruthy();
    for (const m of mondays) expect(first.message).toContain(weekWord(m));
  });
});

describe('A302 — Finalise meeting a deadlock is retried, then refused clearly', () => {
  const Life = require('../../billing/invoice-lifecycle');
  // A pool whose transactions hit a deadlock on the invoice lock `n` times.
  function deadlockingPool(n) {
    let left = n;
    return {
      query: (...a) => db.pool.query(...a),
      connect: async () => {
        const c = await db.pool.connect();
        const real = c.query.bind(c);
        return Object.assign(Object.create(c), {
          release: (...a) => c.release(...a),
          query: async (sql, ...rest) => {
            if (left > 0 && typeof sql === 'string' && /FROM invoices WHERE id = \$1 AND organisation_id = \$2 FOR UPDATE/.test(sql)) {
              left--; throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
            }
            return real(sql, ...rest);
          },
        });
      },
    };
  }
  test('one deadlock: finalised on the retry, once; always deadlocked: 409, still a draft, nothing saved', async () => {
    const { org, user, inv } = await oneDraft({ finalise: false });
    const r = await Life.finalise({ pool: deadlockingPool(1), orgId: org.id, userId: user.id, invoiceId: inv.id });
    expect(r.status).toBe('READY');
    expect(await auditsOf(inv.id, 'invoice.finalised')).toHaveLength(1);
    expect((await db.pool.query(`SELECT COUNT(*)::int AS n FROM invoice_documents WHERE invoice_id = $1 AND is_final`, [inv.id])).rows[0].n).toBe(1);

    await truncateAll(); require('../../auth')._resetLoginRateLimit();
    const b = await oneDraft({ finalise: false });
    const e = await Life.finalise({ pool: deadlockingPool(99), orgId: b.org.id, userId: b.user.id, invoiceId: b.inv.id }).catch(x => x);
    expect([e.status, e.code]).toEqual([409, 'FINALISE_BUSY']);
    expect(e.message).toMatch(/Nothing was changed/);
    expect((await db.pool.query(`SELECT status FROM invoices WHERE id = $1`, [b.inv.id])).rows[0].status).toBe('DRAFT');
    expect(await auditsOf(b.inv.id, 'invoice.finalised')).toHaveLength(0);
  });
});

describe('D304/D306 — Xero renumber checks Splose; Void with Xero off for a copy Opal voided in Xero', () => {
  const Settings = require('../../billing/billing-settings');
  function foreign(X, number, id) {
    X.invoices.push({ InvoiceID: id, InvoiceNumber: number, Type: 'ACCREC', Status: 'AUTHORISED', Contact: { ContactID: 'c-other' }, Total: '999.00', AmountPaid: 0, _tenant: X.tenant });
  }
  afterEach(() => SB.setSploseSource({ isConfigured: () => false }));

  async function heldWithForeignNumber() {
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    const X = fakeXero();
    const d = await oneDraft();
    const realCreate = X.client.createInvoice;
    X.client.createInvoice = async () => { const e = new Error('timeout'); e.isAxiosError = true; throw e; };
    expect((await d.agent.post(`/api/invoicing/invoices/${d.inv.id}/xero`)).status).toBe(502);
    X.client.createInvoice = realCreate;
    foreign(X, d.inv.invoice_number, 'XI-foreign');
    return { ...d, X };
  }

  test('D304 — the new number skips numbers Splose has used; Splose unreadable → nothing renumbered, said clearly', async () => {
    const { agent, org, inv } = await heldWithForeignNumber();
    const st = await Settings.ensureSettings(db.pool, org.id);
    const { rows: [bs] } = await db.pool.query(`SELECT next_invoice_number, invoice_number_padding FROM billing_settings WHERE organisation_id = $1`, [org.id]);
    const next = Number(bs.next_invoice_number);
    const sploseNumbers = [0, 1, 2].map(k => Settings.formatInvoiceNumber(st.invoicePrefix, next + k, Number(bs.invoice_number_padding)));
    // Unreadable first: refused, the number stays.
    SB.setSploseSource({ isConfigured: () => true, getInvoices: async () => { throw new Error('Splose down'); } });
    const u = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
    expect([u.status, u.body.code]).toEqual([409, 'SPLOSE_UNAVAILABLE']);
    expect((await detail(agent, inv.id)).invoice.invoice_number).toBe(inv.invoice_number);
    // Readable: the new number is past every number Splose has issued.
    SB.setSploseSource({ isConfigured: () => true, getInvoices: async () => sploseNumbers.map((n, i) => ({ id: i + 1, invoiceNumber: n })) });
    const p = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
    expect(p.body.code).toBe('XERO_NUMBER_RENUMBERED');
    const now = (await detail(agent, inv.id)).invoice.invoice_number;
    expect(now).toBe(Settings.formatInvoiceNumber(st.invoicePrefix, next + 3, Number(bs.invoice_number_padding)));
    expect(sploseNumbers).not.toContain(now);
  });

  test('D306 — Xero off: Void of a failed copy Opal already voided in Xero goes through without Xero (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
      const X = fakeXero();
      X.roundOff = 0.01;   // Xero makes it a cent different → Opal voids its copy at once
      const { agent, inv } = await oneDraft();
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).body.code).toBe('XERO_TOTAL_MISMATCH');
      const { rows: [l] } = await db.pool.query(`SELECT state, may_be_in_xero, xero_status, xero_invoice_id FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l).toMatchObject({ state: 'FAILED', may_be_in_xero: false, xero_status: 'VOIDED' });
      expect(l.xero_invoice_id).toBeTruthy();
      process.env.ENABLE_XERO_INVOICE_PUSH = 'false';
      const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Start again' });
      expect(v.status).toBe(200);
      expect(X.voids).toHaveLength(1);   // only Opal's own earlier auto-void
      const { rows: [after] } = await db.pool.query(`SELECT state FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(after.state).toBe('VOIDED');
      expect((await auditsOf(inv.id, 'invoice.xero_voided')).map(a => a.after_state.alreadyVoidedInXero)).toEqual([true]);
    }
  });
});

describe('E301 — a dismissed recipient item comes back on the next update; the draft is never held with no item', () => {
  const openItem = async (orgId, type) => (await db.pool.query(
    `SELECT id, invoice_id FROM billing_issues WHERE organisation_id = $1 AND client_id = 'c1' AND issue_type = $2 AND status = 'OPEN'`, [orgId, type])).rows;
  for (const [type, gap] of [['NDIS_NUMBER_MISSING', { ndisNumber: null }], ['CLIENT_MISSING_PAYER', { payerType: null, payerName: null, payerEmail: null }]]) {
    test(`${type}: back after a calendar update and after Update from calendar`, async () => {
      const app = buildApp();
      const org = await seedOrganisation();
      CUR_ORG = org.id;
      const { agent } = await login(app, 'owner', org.id);
      await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
      const pr = await practitioner(org.id, 'Ann E', 'Base Rd, Canning Vale', [day(0), day(1)]);
      await profile(agent, 'c1', { ...planManaged('Oscar One', 1), ...gap });
      const e1 = await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: day(0), start: '09:00', location: 'A home, Perth WA 6000' });
      await event(pr, { clientId: 'c2', clientName: 'Isla Two', date: day(1), start: '09:00', location: 'B home, Perth WA 6000' });
      await profile(agent, 'c2', planManaged('Isla Two', 1));
      await run(agent, day(0), day(6));
      const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
      for (const update of ['calendar', 'regenerate', 'other-week']) {
        let [it] = await openItem(org.id, type);
        expect(it).toBeTruthy();
        expect((await agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})).status).toBe(200);
        if (update === 'calendar') {
          await db.pool.query(`UPDATE events SET end_time = end_time + interval '5 minutes' WHERE id = $1`, [e1]);
          await run(agent, day(0), day(6), pr.id);
        } else if (update === 'regenerate') {
          expect((await agent.post(`/api/invoicing/invoices/${inv.id}/regenerate`).send({})).status).toBe(200);
        } else {
          // An update that touches the draft without re-reading this client's sessions.
          await run(agent, day(1), day(1), pr.id);
        }
        const d = await detail(agent, inv.id);
        expect(d.invoice.status).toBe('NEEDS_ATTENTION');
        [it] = await openItem(org.id, type);
        expect(it).toMatchObject({ invoice_id: inv.id });
        expect(d.issues.map(i => i.issue_type)).toContain(type);
      }
    });
  }

  test('fix12 G1-1: Dismiss of the item holding a draft brings it straight back (same row), never a held draft with no item', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    CUR_ORG = org.id;
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'Ann E', 'Base Rd, Canning Vale', [day(0)]);
    await profile(agent, 'c1', { ...planManaged('Oscar One', 1), ndisNumber: null });
    await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: day(0), start: '09:00', location: 'A home, Perth WA 6000' });
    await run(agent, day(0), day(6));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    const [first] = await openItem(org.id, 'NDIS_NUMBER_MISSING');
    for (let t = 0; t < 3; t++) {
      const res = await agent.post(`/api/invoicing/issues/${first.id}/dismiss`).send({});
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, reraised: true });
      // No update in between: the draft still says why it is held.
      const d = await detail(agent, inv.id);
      expect(d.invoice.status).toBe('NEEDS_ATTENTION');
      expect(d.issues.filter(i => i.status === 'OPEN' || !i.status).map(i => i.issue_type)).toContain('NDIS_NUMBER_MISSING');
      expect(await openItem(org.id, 'NDIS_NUMBER_MISSING')).toEqual([{ id: first.id, invoice_id: inv.id }]);
    }
    // Each dismiss-and-return cycle reuses the one row: no pile of DISMISSED copies.
    const { rows: all } = await db.pool.query(
      `SELECT status FROM billing_issues WHERE organisation_id = $1 AND issue_type = 'NDIS_NUMBER_MISSING'`, [org.id]);
    expect(all).toEqual([{ status: 'OPEN' }]);
    // A run after a dismissal reuses it too.
    await db.pool.query(`UPDATE billing_issues SET status = 'DISMISSED', resolved_at = NOW() WHERE id = $1`, [first.id]);
    await run(agent, day(0), day(6));
    const { rows: after } = await db.pool.query(
      `SELECT id, status FROM billing_issues WHERE organisation_id = $1 AND issue_type = 'NDIS_NUMBER_MISSING'`, [org.id]);
    expect(after).toEqual([{ id: first.id, status: 'OPEN' }]);
    // Finalise still refuses: held, and the item says why.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);
  });
});

describe('master G1-3 — a restored draft is due 7 days after its issue date', () => {
  test('an invoice voided under the old payment terms comes back as a draft due issue + 7, audited', async () => {
    const { agent, inv } = await oneDraft();
    // Voided before migration 115 (which skips VOID rows): its due date is still issue + 30.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong plan manager' })).status).toBe(200);
    await db.pool.query(`UPDATE invoices SET due_date = issue_date + 30 WHERE id = $1`, [inv.id]);
    const before = await dates(inv.id);
    expect(before.due).toBe(S.addDays(before.issue, 30));
    const r = await agent.post(`/api/invoicing/invoices/${inv.id}/restore`).send({});
    expect(r.status).toBe(200);
    const after = await dates(inv.id);
    expect(after).toEqual({ issue: before.issue, due: S.addDays(before.issue, 7) });
    const [a] = await auditsOf(inv.id, 'invoice.restored');
    expect(a.before_state.dueDate).toBe(before.due);
    expect(a.after_state.dueDate).toBe(after.due);
  });
});

describe('master review of fix12 G1-2 — Undo leaving an earlier description-only edit re-prices from the calendar too', () => {
  test('two wording edits, the session moves, Undo of the second: the first wording stays and quantity/amount are the calendar\'s', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    CUR_ORG = org.id;
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' });
    const pr = await practitioner(org.id, 'G1 P', 'Base, Perth WA 6000', [day(0), day(1)]);
    await profile(agent, 'x1', planManaged('Xero Client', 1, 'Alpha PM'));
    const ev = await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(0), start: '09:00', minutes: 60, location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(6));
    const [inv] = await invoices(agent);
    const line = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ description: 'First wording' })).status).toBe(200);
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ description: 'Second wording' })).status).toBe(200);
    await db.pool.query(`UPDATE events SET start_time = start_time + interval '1 day', end_time = end_time + interval '1 day 15 minutes' WHERE id = $1`, [ev]);
    await run(agent, day(0), day(6), pr.id);
    const moved = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect(Number(moved.quantity)).toBe(1.25);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`).send({})).status).toBe(200);
    const l = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect(l.description).toBe('First wording');
    expect(Number(l.quantity)).toBe(1.25);
    expect(l.amount).toBe(moved.amount);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
  });
});

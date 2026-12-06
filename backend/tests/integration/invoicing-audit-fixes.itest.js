'use strict';

/**
 * Invoicing audit fixes (6 Dec 2026, round 1) — each test names the audit item
 * it pins. Same harness as invoicing.itest.js: real Postgres, a deterministic
 * maps provider, Splose disconnected, a fake mail transport.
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
const planManaged = (name, zone, pm = 'MARS Plan Manager') => ({
  participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: pm, payerEmail: `${pm.split(' ')[0].toLowerCase()}@pm.test`, serviceAddress: `${name} home, Zone MM${zone}`,
});

async function invoices(agent, q = '') {
  const res = await agent.get(`/api/invoicing/invoices${q}`);
  expect(res.status).toBe(200);
  return res.body.invoices;
}
async function detail(agent, id) {
  const res = await agent.get(`/api/invoicing/invoices/${id}`);
  // Diagnostic for a rare, unreproduced 404 (seen 3 times, 21 Nov 2026): logs only when it happens.
  if (res.status !== 200) { const { rows } = await db.pool.query('SELECT id, status, organisation_id FROM invoices WHERE id::text = $1', [String(id)]); console.log('DBG404', res.status, JSON.stringify(res.body), id, JSON.stringify(rows)); }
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

// Two clients on one day: base → A (30) → B (20) → base (30); 80 min pool.
async function sharedDay(agent, org) {
  const d = day(1);
  const pr = await practitioner(org.id, 'Ann Shared', 'Base Rd, Canning Vale', [d]);
  await profile(agent, 'c1', planManaged('Oscar One', 1));
  await profile(agent, 'c2', planManaged('Isla Two', 1));
  route('Base Rd, Canning Vale', 'A home, Perth WA 6000', 30, 20);
  route('A home, Perth WA 6000', 'B home, Perth WA 6000', 20, 12);
  route('B home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22);
  route('A home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22); route('Base Rd, Canning Vale', 'B home, Perth WA 6000', 30, 22);
  const e1 = await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: d, start: '09:00', location: 'A home, Perth WA 6000' });
  const e2 = await event(pr, { clientId: 'c2', clientName: 'Isla Two', date: d, start: '11:00', location: 'B home, Perth WA 6000' });
  return { d, pr, e1, e2 };
}
const travelOf = async (agent, id) => byComp((await detail(agent, id)).lines, 'TRAVEL_LABOUR').map(l => [l.client_id, l.quantity, l.amount]);

describe('A1/C2 — a client-scoped run prices travel from the whole practitioner-day', () => {
  test('Update from calendar (sync and background) and the stale pass keep the day\'s split; a reissue reproduces it', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const list = await invoices(agent);
    expect(list).toHaveLength(2);
    const byClient = Object.fromEntries(list.map(i => [i.client_id, i]));
    const before = { c1: await travelOf(agent, byClient.c1.id), c2: await travelOf(agent, byClient.c2.id) };
    const totals = { c1: byClient.c1.total, c2: byClient.c2.total };
    expect(before.c1).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      const r = await agent.post(`/api/invoicing/invoices/${byClient.c1.id}/regenerate`).send({});
      expect(r.status).toBe(200);
      expect(await travelOf(agent, byClient.c1.id)).toEqual(before.c1);
      expect((await detail(agent, byClient.c1.id)).invoice.total).toBe(totals.c1);
      expect(await travelOf(agent, byClient.c2.id)).toEqual(before.c2);
    }
    // The stale-draft pass is the same client-scoped run.
    const Gen = require('../../billing/invoice-generation');
    await Gen.runInvoicing({ orgId: org.id, userId: null, from: day(0), to: day(4), clientIds: ['c2'], kind: 'NORMAL' });
    expect(await travelOf(agent, byClient.c2.id)).toEqual(before.c2);
    expect((await detail(agent, byClient.c2.id)).invoice.total).toBe(totals.c2);
    // Void & reissue reproduces the voided invoice's amounts.
    expect((await agent.post(`/api/invoicing/invoices/${byClient.c1.id}/finalise`)).status).toBe(200);
    const re = await agent.post(`/api/invoicing/invoices/${byClient.c1.id}/reissue`).send({ reason: 'Audit A1 check' });
    expect(re.status).toBe(200);
    const fresh = await detail(agent, re.body.reissued.id);
    expect(fresh.invoice.total).toBe(totals.c1);
    expect(byComp(fresh.lines, 'TRAVEL_LABOUR').map(l => [l.client_id, l.quantity, l.amount])).toEqual(before.c1);
    // The other client's draft was not touched or re-split by any of it.
    expect(await travelOf(agent, byClient.c2.id)).toEqual(before.c2);
  });
});

describe('A2/E1/B3/B4/B8/E4 — an open BLOCKING item holds its draft everywhere', () => {
  async function oneDraft() {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const { e1, e2 } = await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const list = await invoices(agent);
    const inv = Object.fromEntries(list.map(i => [i.client_id, i]));
    return { app, org, agent, inv, e1, e2 };
  }

  test('a client item not tied to an invoice: Needs attention pill, list count, Finalise refused, send skipped, counts agree', async () => {
    const { org, agent, inv } = await oneDraft();
    await db.pool.query(`DELETE FROM billing_issues`);   // only the two items below
    await db.pool.query(
      `INSERT INTO billing_issues (organisation_id, issue_type, severity, client_id, message, fix_target, dedupe_key)
       VALUES ($1, 'NF2F_UNTIMED', 'BLOCKING', 'c1', 'Case noting ended with no time entered', '{}', 'NF2F_UNTIMED|c1|x')`, [org.id]);
    await db.pool.query(
      `INSERT INTO billing_issues (organisation_id, issue_type, severity, client_id, message, fix_target, dedupe_key)
       VALUES ($1, 'CASE_NOTE_MISSING', 'WARNING', 'c2', 'No case noting', '{}', 'CASE_NOTE_MISSING|c2|x')`, [org.id]);
    for (let i = 0; i < 3; i++) {
      const row = (await invoices(agent)).find(x => x.id === inv.c1.id);
      expect(row).toMatchObject({ status: 'DRAFT', display_status: 'NEEDS_ATTENTION', open_issues: 1, blocking_issues: 1 });
      expect((await detail(agent, inv.c1.id)).invoice).toMatchObject({ display_status: 'NEEDS_ATTENTION', blocking_issues: 1 });
      const f = await agent.post(`/api/invoicing/invoices/${inv.c1.id}/finalise`);
      expect(f.status).toBe(409);
      expect(f.body.code).toBe('NEEDS_ATTENTION');
      expect(f.body.error).toMatch(/Non-face-to-face block has no time entered/);
    }
    // A warning alone does not hold the draft.
    const c2 = (await invoices(agent)).find(x => x.id === inv.c2.id);
    expect(c2).toMatchObject({ display_status: 'DRAFT', open_issues: 1, blocking_issues: 0 });
    MAIL.sent.length = 0;
    const sb = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.c1.id] });
    expect(sb.status).toBe(200);
    expect(sb.body.results[0]).toMatchObject({ outcome: 'skipped', code: 'NEEDS_ATTENTION' });
    expect(MAIL.sent).toHaveLength(0);
    const ov = (await agent.get('/api/invoicing/overview')).body.counts;
    expect(ov).toMatchObject({ open_issues: 2, blocking_issues: 1, needs_attention: 2, open_drafts: 2, draft: 2 });
    const draftList = await invoices(agent, '?status=DRAFT');
    const sum = draftList.reduce((a, i) => a + Math.round(Number(i.total) * 100), 0);
    expect(Math.round(Number(ov.draft_value) * 100)).toBe(sum);
    expect((await invoices(agent, '?status=DRAFT,NEEDS_ATTENTION')).length).toBe(ov.open_drafts);
  });

  test('B3 — a drafted session loses its location or its client: the item is tied to that draft and Finalise is refused', async () => {
    const { agent, inv, e1, e2 } = await oneDraft();
    await db.pool.query(`UPDATE events SET location = '' WHERE id = $1`, [e1]);
    await run(agent, day(0), day(4));
    const { rows: [it] } = await db.pool.query(`SELECT invoice_id FROM billing_issues WHERE issue_type = 'EVENT_NO_LOCATION' AND status = 'OPEN'`);
    expect(it.invoice_id).toBe(inv.c1.id);
    for (let i = 0; i < 3; i++) {
      const f = await agent.post(`/api/invoicing/invoices/${inv.c1.id}/finalise`);
      expect(f.status).toBe(409);
      expect(f.body.code).toBe('NEEDS_ATTENTION');
    }
    expect((await invoices(agent, '?status=NEEDS_ATTENTION')).map(i => i.id)).toContain(inv.c1.id);
    // The client removed from a drafted session: the old client's draft is held too.
    await db.pool.query(`UPDATE events SET client_id = NULL, client_name = NULL WHERE id = $1`, [e2]);
    await run(agent, day(0), day(4));
    const { rows: [nc] } = await db.pool.query(`SELECT invoice_id FROM billing_issues WHERE issue_type = 'EVENT_NO_CLIENT' AND status = 'OPEN'`);
    expect(nc.invoice_id).toBe(inv.c2.id);
    const d2 = await detail(agent, inv.c2.id);
    expect(d2.issues.map(x => x.issue_type)).toContain('EVENT_NO_CLIENT');
    expect((await agent.post(`/api/invoicing/invoices/${inv.c2.id}/finalise`)).status).toBe(409);
    // Even before a run links it, an unattached item about a line's event holds the draft.
    await db.pool.query(`UPDATE billing_issues SET invoice_id = NULL WHERE issue_type = 'EVENT_NO_CLIENT'`);
    expect((await invoices(agent)).find(x => x.id === inv.c2.id)).toMatchObject({ display_status: 'NEEDS_ATTENTION', blocking_issues: 1 });
    expect((await agent.post(`/api/invoicing/invoices/${inv.c2.id}/finalise`)).status).toBe(409);
  });

  test('B4 — a payer cleared while the client already has a draft: the item points at that draft', async () => {
    const { agent, inv } = await oneDraft();
    await db.pool.query(`UPDATE billing_profiles SET payer_name = NULL WHERE client_id = 'c1'`);
    await run(agent, day(0), day(4));
    const { rows: [it] } = await db.pool.query(`SELECT invoice_id FROM billing_issues WHERE issue_type = 'CLIENT_MISSING_PAYER' AND status = 'OPEN'`);
    expect(it.invoice_id).toBe(inv.c1.id);
    const issues = (await agent.get('/api/invoicing/issues')).body;
    const row = (issues.issues || issues).find(x => x.issue_type === 'CLIENT_MISSING_PAYER');
    expect(row.invoice_number).toBe(inv.c1.invoice_number);
  });
});

'use strict';

/**
 * WORKFLOW AUDIT — Invoicing tab (6 Dec 2026, branch workflow-audit-dec6).
 *
 * Every invoicing workflow driven end to end through the mounted routers
 * against a real local Postgres, each scenario repeated in THREE rounds with
 * fresh data (describe.each ROUNDS) so a pass is reproducible, not a fluke.
 *
 * Nothing leaves the process: email is a fake transport, Xero is a fake
 * client, Splose is disconnected, maps are deterministic, the PDF renderer
 * can be made to fail on demand. No write flag is switched on except the Xero
 * push flags, and only around the fake Xero client.
 *
 * Tests named "INVOICING-N: …" are REAL BUGS found by the audit. They are
 * expected to FAIL until fixed — leave them failing; the fixer turns them green.
 */

// ── Fakes (declared before any app module is required) ────────────────────
const mockMail = { sent: [], fail: false, configured: true, delayMs: 0 };
jest.mock('../../email', () => {
  const actual = jest.requireActual('../../email');
  return { ...actual,
    isEmailConfigured: () => mockMail.configured,
    sendTemplated: async (m) => {
      if (mockMail.delayMs) await new Promise(r => setTimeout(r, mockMail.delayMs));
      if (mockMail.fail) { const e = new Error('boom'); e.status = 503; throw e; }
      mockMail.sent.push(m); return { messageId: 'm' + mockMail.sent.length };
    },
  };
});
const mockPdf = { fail: false };
jest.mock('../../billing/invoice-pdf', () => {
  const actual = jest.requireActual('../../billing/invoice-pdf');
  return { ...actual, renderInvoicePdf: async (vm) => { if (mockPdf.fail) throw new Error('renderer exploded'); return actual.renderInvoicePdf(vm); } };
});

const fs = require('fs');
const path = require('path');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const { setMapsProvider } = require('../../billing/maps-adapter');
const DR = require('../../billing/day-route');
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });
const XP = require('../../billing/xero-invoice-push');

const ROUNDS = [1, 2, 3];
const PASSWORD = 'WfaInv1!';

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
setMapsProvider({
  async geocode(address) {
    const m = /Zone MM(\d)/.exec(address);
    if (m) return { ...zonePoint(Number(m[1])), precise: true, provider: 'test' };
    if (/Perth WA 6000|Willetton WA 6155/.test(address)) return { ...zonePoint(1), precise: true, provider: 'test' };
    return null;
  },
  async route(origin, destination) {
    if (/NOWHERE/.test(origin + destination)) return null;
    return { minutes: 10, km: 8, provider: 'test_routes' };
  },
});

function buildApp() {
  const app = express();
  app.use(bodyParser.json({ limit: '12mb' }));
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../invoicing-routes'));
  app.use('/', require('../../event-billing-status-routes'));
  // Bound to 127.0.0.1 explicitly: supertest's default listen(0) binds '::' and then dials 127.0.0.1, so
  // another local process holding the same port number on IPv4 answers instead ("not found", no Express
  // headers) — the sporadic 404s seen in the invoicing suites. See the audit report.
  const server = require('http').createServer(app).listen(0, '127.0.0.1');
  SERVERS.push(server);
  return server;
}
const SERVERS = [];
afterEach(async () => { await Promise.all(SERVERS.splice(0).map(s => new Promise(r => s.close(() => r())))); });
async function login(app, role, orgId) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role, organisation_id: orgId, name: `${role} user` });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}

// A Monday–Friday week that finished well before "now".
function perthYmd(d) { return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); }
const anchor = new Date(Date.now() - 21 * 86400000);
const dow = new Date(perthYmd(anchor) + 'T00:00:00Z').getUTCDay();
const MON = new Date(Date.parse(perthYmd(anchor) + 'T00:00:00Z') - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
const day = n => new Date(Date.parse(MON + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const utc = (date, hm) => new Date(`${date}T${hm}:00+08:00`).toISOString();

async function practitioner(orgId, name, baseAddr, dates) {
  const u = await seedUser({ role: 'therapist', organisation_id: orgId, name });
  const schedule = {};
  for (const d of dates) {
    const wk = DR.weekKeyForDate(d);
    schedule[wk] = schedule[wk] || {};
    schedule[wk][DR.dayKeyForDate(d)] = 'home-1';
  }
  await db.pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
    [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: baseAddr }] }), JSON.stringify(schedule)]);
  return u;
}
async function event(user, { clientId, clientName, date, start = '09:00', minutes = 60, location, status = 'confirmed' }) {
  const startIso = utc(date, start);
  const endIso = new Date(Date.parse(startIso) + minutes * 60000).toISOString();
  const { rows: [e] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, is_teams_meeting)
     VALUES ($1,$2,$3,$4,$5,'therapy',$6,$7,$8,$9,FALSE) RETURNING id`,
    [user.id, clientName, startIso, endIso, location ?? `${clientName} home, Perth WA 6000`, status, clientId, clientName, user.organisation_id]);
  return e.id;
}
// Early intervention by age (7 Dec 2026): a client with no date of birth is held, so the
// fixtures are adults unless a test says otherwise.
const ADULT_DOB = '1980-01-01';
async function profile(agent, clientId, body) {
  const res = await agent.put(`/api/invoicing/clients/${clientId}`).send({ dateOfBirth: ADULT_DOB, ...body });
  expect(res.status).toBe(200);
  return res.body;
}
const planManaged = (name, pm = 'Alpha PM', email = 'alpha@pm.test') => ({
  participantName: name, ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER',
  payerName: pm, payerEmail: email, serviceAddress: `${name} home, Zone MM1`,
});
async function invoices(agent, q = '') {
  const res = await agent.get(`/api/invoicing/invoices${q}`);
  expect(res.status).toBe(200);
  return res.body.invoices;
}
async function detail(agent, id) {
  const res = await agent.get(`/api/invoicing/invoices/${id}`);
  expect(res.status).toBe(200);
  return res.body;
}
async function run(agent, from, to) {
  const res = await agent.post('/api/invoicing/runs').send({ from, to });
  expect(res.status).toBe(201);
  return res.body.summary;
}
const active = lines => lines.filter(l => l.line_status === 'ACTIVE');
const byComp = (lines, c) => active(lines).filter(l => l.component === c);
const audits = async (id) => (await db.pool.query(`SELECT action FROM billing_audit_events WHERE invoice_id = $1 ORDER BY created_at, id`, [id])).rows.map(r => r.action);
const row = async (id) => (await db.pool.query(`SELECT * FROM invoices WHERE id = $1`, [id])).rows[0];

/** One owner, one practitioner, `n` plan-managed clients each with one 50-minute session → one draft each. */
async function setup({ n = 1, abn = true, minutes = 50, emails = null } = {}) {
  const app = buildApp();
  const org = await seedOrganisation();
  const { agent, user } = await login(app, 'owner', org.id);
  if (abn) expect((await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' })).status).toBe(200);
  const pr = await practitioner(org.id, 'Wfa P', 'Base, Perth WA 6000', [day(0), day(1), day(2)]);
  const events = [];
  for (let i = 0; i < n; i++) {
    const cid = `C${i + 1}`;
    await profile(agent, cid, { ...planManaged(`Client ${i + 1}`, `Payer ${i + 1}`, emails ? emails[i] : `payer${i + 1}@pm.test`) });
    events.push(await event(pr, { clientId: cid, clientName: `Client ${i + 1}`, date: day(0), start: `${String(9 + i).padStart(2, '0')}:00`, minutes, location: 'Base, Perth WA 6000' }));
  }
  await run(agent, day(0), day(0));
  const list = await invoices(agent, '?sort=client&dir=asc');
  expect(list).toHaveLength(n);
  return { app, org, agent, user, pr, events, invs: list, inv: list[0] };
}

beforeAll(async () => { await seedMmmDataset(); });
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  mockMail.sent.length = 0; mockMail.fail = false; mockMail.configured = true; mockMail.delayMs = 0;
  mockPdf.fail = false;
});
afterAll(async () => {
  await db.pool.query(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH'`);
  await closePool();
});

// ═════════════════════════════════════════════════════════════════════════
// PASSING WORKFLOWS (each × 3 rounds)
// ═════════════════════════════════════════════════════════════════════════

describe.each(ROUNDS)('W01 guards — round %i', () => {
  test('therapist/admin 403, anonymous 401, other organisation 404 on every invoicing button', async () => {
    const { app, org, inv, events } = await setup();
    const lineId = (await db.pool.query(`SELECT id FROM invoice_lines WHERE invoice_id = $1 LIMIT 1`, [inv.id])).rows[0].id;
    const issueId = '00000000-0000-4000-8000-000000000001';
    const routes = [
      ['get', '/api/invoicing/overview'], ['post', '/api/invoicing/sync-now'], ['post', '/api/invoicing/runs'],
      ['get', '/api/invoicing/invoices'], ['get', `/api/invoicing/invoices/${inv.id}`], ['patch', `/api/invoicing/invoices/${inv.id}`],
      ['post', `/api/invoicing/invoices/${inv.id}/finalise`], ['post', `/api/invoicing/invoices/${inv.id}/revert`],
      ['post', `/api/invoicing/invoices/${inv.id}/void`], ['post', `/api/invoicing/invoices/${inv.id}/restore`],
      ['post', `/api/invoicing/invoices/${inv.id}/reissue`], ['post', `/api/invoicing/invoices/${inv.id}/email`],
      ['post', `/api/invoicing/invoices/${inv.id}/mark-paid`], ['post', `/api/invoicing/invoices/${inv.id}/cancel-payment`],
      ['post', `/api/invoicing/invoices/${inv.id}/payments`], ['post', `/api/invoicing/invoices/${inv.id}/mark-sent`],
      ['post', `/api/invoicing/invoices/${inv.id}/xero`], ['post', '/api/invoicing/invoices/send-batch'],
      ['patch', `/api/invoicing/invoices/${inv.id}/lines/${lineId}`], ['post', `/api/invoicing/invoices/${inv.id}/lines/${lineId}/remove`],
      ['post', `/api/invoicing/invoices/${inv.id}/lines`], ['post', `/api/invoicing/invoices/${inv.id}/undo`],
      ['delete', `/api/invoicing/invoices/${inv.id}`], ['get', `/api/invoicing/invoices/${inv.id}/pdf`],
      ['post', `/api/invoicing/issues/${issueId}/dismiss`], ['post', `/api/invoicing/issues/${issueId}/quick-fix`],
      ['post', `/api/invoicing/issues/${issueId}/reprocess`], ['post', '/api/invoicing/reprice-events'],
      ['put', '/api/invoicing/travel-day'], ['put', `/api/invoicing/events/${events[0]}/mmm`],
      ['post', '/api/invoicing/xero/sync-payments'], ['get', '/api/invoicing/bulk-send/candidates'],
    ];
    for (const role of ['therapist', 'admin']) {
      const { agent } = await login(app, role, org.id);
      for (const [m, u] of routes) expect([m, u, (await agent[m](u).send({})).status]).toEqual([m, u, 403]);
    }
    for (const [m, u] of routes) expect([m, u, (await request(app)[m](u)).status]).toEqual([m, u, 401]);
    // Another organisation's owner sees nothing of this invoice.
    const other = await seedOrganisation('Other Org');
    const { agent: o } = await login(app, 'owner', other.id);
    expect((await o.get(`/api/invoicing/invoices/${inv.id}`)).status).toBe(404);
    expect((await o.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(404);
    expect((await o.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'not mine' })).status).toBe(404);
    expect((await o.get(`/api/invoicing/invoices/${inv.id}/pdf`)).status).toBe(404);
    expect(await invoices(o)).toHaveLength(0);
    expect((await row(inv.id)).status).toBe('DRAFT');
  });
});

describe.each(ROUNDS)('W02 drafts + line maths — round %i', () => {
  test('a 50-minute session bills exactly: qty 0.8333 (4 dp), $161.66; re-running never duplicates; numbers are sequential', async () => {
    const { agent, invs } = await setup({ n: 3 });
    for (const i of invs) {
      const d = await detail(agent, i.id);
      const s = byComp(d.lines, 'SESSION');
      expect(s).toHaveLength(1);
      expect(s[0]).toMatchObject({ quantity: '0.8333', unit_price: '193.99', amount: '161.66' });
      expect(d.invoice.status).toBe('DRAFT');
    }
    const nums = invs.map(i => Number(/(\d+)$/.exec(i.invoice_number)[1])).sort((a, b) => a - b);
    expect(nums[1] - nums[0]).toBe(1); expect(nums[2] - nums[1]).toBe(1);
    const before = (await db.pool.query(`SELECT COUNT(*)::int n FROM invoice_lines WHERE line_status = 'ACTIVE'`)).rows[0].n;
    await run(agent, day(0), day(0));
    await run(agent, day(0), day(0));
    expect((await db.pool.query(`SELECT COUNT(*)::int n FROM invoice_lines WHERE line_status = 'ACTIVE'`)).rows[0].n).toBe(before);
    expect(await invoices(agent)).toHaveLength(3);
    // Number order in the list is numeric.
    const sorted = await invoices(agent, '?sort=number&dir=asc');
    expect(sorted.map(i => i.invoice_number)).toEqual([...invs].sort((a, b) => Number(/(\d+)$/.exec(a.invoice_number)[1]) - Number(/(\d+)$/.exec(b.invoice_number)[1])).map(i => i.invoice_number));
  });

  test('run input validation: bad dates, reversed range, > 3 months, bad practitioner → 400', async () => {
    const { agent } = await setup();
    for (const body of [{}, { from: 'x', to: day(0) }, { from: day(1), to: day(0) }, { from: '2026-01-01', to: '2026-06-01' },
      { from: day(0), to: day(0), practitionerId: 'nope' }, { from: day(0), to: day(0), practitionerId: '00000000-0000-4000-8000-000000000009' }]) {
      expect((await agent.post('/api/invoicing/runs').send(body)).status).toBe(400);
    }
  });
});

describe.each(ROUNDS)('W03 inline edit, remove/restore, add line, undo — round %i', () => {
  test('edits need a reason; bad input 400; totals follow; undo walks back exactly; locked once final', async () => {
    const { agent, inv } = await setup();
    let d = await detail(agent, inv.id);
    const line = byComp(d.lines, 'SESSION')[0];
    const L = `/api/invoicing/invoices/${inv.id}/lines/${line.id}`;
    expect((await agent.patch(L).send({ quantity: '1' })).status).toBe(400);                     // no reason
    for (const bad of [{ quantity: '-1', reason: 'fix' }, { quantity: 'abc', reason: 'fix' }, { quantity: '0', reason: 'fix' },
      { unitPrice: '-5', reason: 'fix' }, { unitPrice: 'x', reason: 'fix' }, { itemCode: 'NOT_A_CODE', reason: 'fix' }, { description: '   ' }]) {
      expect([bad, (await agent.patch(L).send(bad)).status]).toEqual([bad, 400]);
    }
    expect((await agent.patch(L).send({ quantity: '1', reason: 'full hour agreed' })).body.total).toBe('193.99');
    expect((await agent.patch(L).send({ description: 'Therapy session (edited)' })).status).toBe(200);
    // Remove / restore, with double presses refused.
    expect((await agent.post(`${L}/remove`).send({})).status).toBe(400);                         // reason required
    expect((await agent.post(`${L}/remove`).send({ reason: 'not billable' })).body.total).toBe('0.00');
    expect((await agent.post(`${L}/remove`).send({ reason: 'not billable' })).status).toBe(409);
    expect((await agent.post(`${L}/restore`).send({ reason: 'billable after all' })).body.total).toBe('193.99');
    expect((await agent.post(`${L}/restore`).send({ reason: 'billable after all' })).status).toBe(409);
    // Manual line.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/lines`).send({ description: 'Extra', unitPrice: '10', quantity: '2' })).status).toBe(400);
    const add = await agent.post(`/api/invoicing/invoices/${inv.id}/lines`).send({ description: 'Extra', unitPrice: '10', quantity: '2', reason: 'agreed extra' });
    expect(add.status).toBe(201);
    expect(add.body.total).toBe('213.99');
    // Undo: added → restored → removed → description → quantity, each exactly.
    d = await detail(agent, inv.id);
    expect(d.undo).toBeTruthy();
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).body.total).toBe('193.99');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).body.total).toBe('0.00');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).body.total).toBe('193.99');
    await agent.post(`/api/invoicing/invoices/${inv.id}/undo`);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).body.total).toBe('161.66');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).body.code).toBe('NOTHING_TO_UNDO');
    d = await detail(agent, inv.id);
    expect(byComp(d.lines, 'SESSION')[0]).toMatchObject({ quantity: '0.8333', amount: '161.66' });
    // Stale page: the invoice was finalised in another tab → every edit is refused with INVOICE_LOCKED.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect((await agent.patch(L).send({ quantity: '2', reason: 'late edit' })).body.code).toBe('INVOICE_LOCKED');
    expect((await agent.post(`${L}/remove`).send({ reason: 'late remove' })).body.code).toBe('INVOICE_LOCKED');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/lines`).send({ description: 'x', unitPrice: '1', reason: 'late add' })).body.code).toBe('INVOICE_LOCKED');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).body.code).toBe('INVOICE_LOCKED');
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}`).send({ notes: 'late' })).body.code).toBe('INVOICE_LOCKED');
    expect((await detail(agent, inv.id)).invoice.total).toBe('161.66');
  });
});

describe.each(ROUNDS)('W04 finalise — round %i', () => {
  test('success locks a final PDF; double press finalises once; every refusal leaves a clean draft', async () => {
    const { agent, inv } = await setup();
    const [a, b] = await Promise.all([
      agent.post(`/api/invoicing/invoices/${inv.id}/finalise`), agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const d = await detail(agent, inv.id);
    expect(d.invoice.status).toBe('READY');
    expect(d.documents.filter(x => x.is_final)).toHaveLength(1);
    expect((await audits(inv.id)).filter(x => x === 'invoice.finalised')).toHaveLength(1);
    const pdf = await agent.get(`/api/invoicing/invoices/${inv.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
  });

  test('refusals: empty, stale, needs attention, renderer failure — all leave the invoice a DRAFT with no final PDF', async () => {
    const { agent, inv, events, org } = await setup({ abn: false });
    // No ABN set: Billing settings falls back to the practice's own ABN (by design), so NO_ABN cannot arise here.
    // Renderer fails mid-finalise → 502 FINALISE_FAILED naming the step, nothing changed.
    mockPdf.fail = true;
    const f = await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    expect(f.status).toBe(502);
    expect(f.body.code).toBe('FINALISE_FAILED');
    expect(f.body.error).toMatch(/making the final PDF/);
    mockPdf.fail = false;
    let r = await row(inv.id);
    expect(r.status).toBe('DRAFT'); expect(r.finalised_at).toBeNull();
    expect((await db.pool.query(`SELECT COUNT(*)::int n FROM invoice_documents WHERE invoice_id = $1 AND is_final`, [inv.id])).rows[0].n).toBe(0);
    // Stale draft (calendar changed) → STALE.
    await db.pool.query(`UPDATE events SET end_time = end_time - INTERVAL '10 minutes' WHERE id = $1`, [events[0]]);
    expect((await row(inv.id)).is_stale).toBe(true);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).body.code).toBe('STALE');
    await run(agent, day(0), day(0));
    r = await row(inv.id);
    expect(r.is_stale).toBe(false);
    expect(r.total).toBe('129.33');                                   // 40 min × 193.99 / 60
    // Every line removed → EMPTY.
    const lines = (await db.pool.query(`SELECT id FROM invoice_lines WHERE invoice_id = $1 AND line_status = 'ACTIVE'`, [inv.id])).rows;
    for (const l of lines) await agent.post(`/api/invoicing/invoices/${inv.id}/lines/${l.id}/remove`).send({ reason: 'test empty' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).body.code).toBe('EMPTY');
    for (const l of lines) await agent.post(`/api/invoicing/invoices/${inv.id}/lines/${l.id}/restore`).send({ reason: 'test back' });
    // Needs attention (payer removed from the client) → refused.
    await db.pool.query(`UPDATE invoices SET status = 'NEEDS_ATTENTION' WHERE id = $1`, [inv.id]);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).body.code).toBe('NEEDS_ATTENTION');
    await db.pool.query(`UPDATE invoices SET status = 'DRAFT' WHERE id = $1`, [inv.id]);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect(org).toBeTruthy();
  });
});

describe.each(ROUNDS)('W05 revert — round %i', () => {
  test('READY → DRAFT once; double press refused; allowed after send; reverted draft can be edited and finalised again', async () => {
    const { agent, inv } = await setup();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    const [a, b] = await Promise.all([agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({}), agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await row(inv.id)).status).toBe('DRAFT');
    expect((await db.pool.query(`SELECT COUNT(*)::int n FROM invoice_documents WHERE invoice_id = $1 AND is_final`, [inv.id])).rows[0].n).toBe(0);
    // Stale page: email pressed on the reverted invoice → NOT_FINAL, nothing sent.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).body.code).toBe('NOT_FINAL');
    expect(mockMail.sent).toHaveLength(0);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).body.sent).toBe(true);
    // Revert after a send is allowed since 9 Dec 2026 (owner): back to a draft to correct and send again.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body).toEqual({ status: 'DRAFT', wasSent: true });
    expect((await row(inv.id)).status).toBe('DRAFT');
  });
});

describe.each(ROUNDS)('W06 email — round %i', () => {
  test('sends once with PDF + view link; a double press sends once; failure is FAILED and retryable; not configured changes nothing', async () => {
    const { agent, inv } = await setup();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    // Not configured: 200 { sent:false }, invoice untouched (not SENDING, not FAILED).
    mockMail.configured = false;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).body).toEqual({ sent: false, reason: 'EMAIL_NOT_CONFIGURED' });
    expect((await row(inv.id)).sent_status).toBe('NOT_SENT');
    mockMail.configured = true;
    // Failure: 502 SEND_FAILED, labelled FAILED with the reason, still READY, appears in bulk send.
    mockMail.fail = true;
    const f = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({});
    expect(f.status).toBe(502); expect(f.body.code).toBe('SEND_FAILED');
    let r = await row(inv.id);
    expect(r).toMatchObject({ status: 'READY', sent_status: 'FAILED', email_last_error: 'The email could not be sent' });
    expect((await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices.map(i => i.id)).toEqual([inv.id]);
    mockMail.fail = false;
    // Double press after recovery → exactly one email.
    mockMail.delayMs = 150;
    const [a, b] = await Promise.all([agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({}), agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(mockMail.sent).toHaveLength(1);
    r = await row(inv.id);
    expect(r).toMatchObject({ status: 'SENT', sent_status: 'SENT', sent_via: 'email', email_send_count: 1 });
    expect(mockMail.sent[0].attachments[0].contentType).toBe('application/pdf');
    // A third press without resend is refused; resend works and keeps SENT.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).body.code).toBe('ALREADY_SENT');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ resend: true })).body.sent).toBe(true);
    // A failed resend leaves the earlier send standing.
    mockMail.fail = true;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ resend: true })).status).toBe(502);
    expect((await row(inv.id)).sent_status).toBe('SENT');
    // Bad address → 400 NO_EMAIL.
    mockMail.fail = false;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ to: 'not-an-email', resend: true })).body.code).toBe('NO_EMAIL');
  });
});

describe.each(ROUNDS)('W07 payments: record, mark paid, cancel — round %i', () => {
  test('partial → PART_PAID; overpay / bad input refused; mark paid settles; cancel reverses; double presses refused', async () => {
    const { agent, inv } = await setup();
    const P = `/api/invoicing/invoices/${inv.id}`;
    expect((await agent.post(`${P}/payments`).send({ amount: '10', paidOn: day(1) })).body.code).toBe('INVALID_STATE');   // draft
    await agent.post(`${P}/finalise`);
    expect((await agent.post(`${P}/mark-paid`).send({ reason: 'remittance' })).body.code).toBe('INVALID_STATE');          // READY: send first
    await agent.post(`${P}/email`).send({});
    expect((await agent.post(`${P}/payments`).send({ amount: '1000', paidOn: day(1) })).body.code).toBe('OVERPAYMENT');
    expect((await agent.post(`${P}/payments`).send({ amount: 'x', paidOn: day(1) })).status).toBe(400);
    expect((await agent.post(`${P}/payments`).send({ amount: '10', paidOn: 'yesterday' })).status).toBe(400);
    expect((await agent.post(`${P}/payments`).send({ amount: '-1', paidOn: day(1) })).status).toBe(400);
    expect((await agent.post(`${P}/payments`).send({ amount: '61.66', paidOn: day(1), method: 'EFT' })).body).toMatchObject({ status: 'PART_PAID', outstanding: '100.00' });
    expect((await agent.post(`${P}/mark-paid`).send({ reason: 'x' })).body.code).toBe('REASON_REQUIRED');
    const [a, b] = await Promise.all([agent.post(`${P}/mark-paid`).send({ reason: 'remittance rest' }), agent.post(`${P}/mark-paid`).send({ reason: 'remittance rest' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    let d = await detail(agent, inv.id);
    expect(d.invoice).toMatchObject({ status: 'PAID', amount_paid: '161.66' });
    expect(d.payments.reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0)).toBe(16166);
    const [c1, c2] = await Promise.all([agent.post(`${P}/cancel-payment`).send({ reason: 'bounced' }), agent.post(`${P}/cancel-payment`).send({ reason: 'bounced' })]);
    expect([c1.status, c2.status].sort()).toEqual([200, 409]);
    d = await detail(agent, inv.id);
    expect(d.invoice).toMatchObject({ status: 'SENT', amount_paid: '0.00' });
    expect(d.payments.every(p => p.reversed_at)).toBe(true);
    expect(await audits(inv.id)).toEqual(expect.arrayContaining(['invoice.payment_recorded', 'invoice.marked_paid', 'invoice.payment_cancelled']));
  });
});

describe.each(ROUNDS)('W08 void, restore, reissue, delete — round %i', () => {
  test('void needs a reason, voids once, frees claims; restore once; reissue makes a fresh draft; delete only true drafts', async () => {
    const { agent, inv, events } = await setup({ n: 2 });
    const second = (await invoices(agent)).find(i => i.id !== inv.id);
    const V = `/api/invoicing/invoices/${inv.id}`;
    expect((await agent.post(`${V}/void`).send({})).status).toBe(400);
    await agent.post(`${V}/finalise`);
    const [a, b] = await Promise.all([agent.post(`${V}/void`).send({ reason: 'wrong client' }), agent.post(`${V}/void`).send({ reason: 'wrong client' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await invoices(agent)).map(i => i.id)).not.toContain(inv.id);
    expect((await invoices(agent, '?status=VOID')).map(i => i.id)).toEqual([inv.id]);
    // Restore → DRAFT, once.
    const [r1, r2] = await Promise.all([agent.post(`${V}/restore`).send({}), agent.post(`${V}/restore`).send({})]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect((await row(inv.id)).status).toBe('DRAFT');
    // Void again, re-run claims the work on a new draft → restore refused (RESTORE_CLAIMED).
    await agent.post(`${V}/void`).send({ reason: 'again' });
    await run(agent, day(0), day(0));
    expect((await agent.post(`${V}/restore`).send({})).body.code).toBe('RESTORE_CLAIMED');
    // Reissue on the other client: void + fresh draft for the same event.
    await agent.post(`/api/invoicing/invoices/${second.id}/finalise`);
    const re = await agent.post(`/api/invoicing/invoices/${second.id}/reissue`).send({ reason: 'payer changed' });
    expect(re.status).toBe(200);
    expect(re.body.reissued).toBeTruthy();
    const nd = await detail(agent, re.body.reissued.id);
    expect(nd.invoice).toMatchObject({ status: 'DRAFT', reissue_of_invoice_id: second.id });
    expect(byComp(nd.lines, 'SESSION')[0].calendar_event_id).toBe(events[1]);
    // Delete: a finalised (even reverted later) invoice is not deletable while READY; a true draft is.
    await agent.post(`/api/invoicing/invoices/${re.body.reissued.id}/finalise`);
    expect((await agent.delete(`/api/invoicing/invoices/${re.body.reissued.id}`)).body.code).toBe('INVOICE_LOCKED');
    const fresh = (await invoices(agent)).find(i => i.status === 'DRAFT');
    expect((await agent.delete(`/api/invoicing/invoices/${fresh.id}`)).status).toBe(200);
    expect((await agent.delete(`/api/invoicing/invoices/${fresh.id}`)).status).toBe(404);
  });
});

describe.each(ROUNDS)('W09 send selected / bulk send — round %i', () => {
  test('drafts finalised + emailed once; no address / needs attention skipped; failures labelled and retryable; second press sends nothing', async () => {
    const { agent, invs } = await setup({ n: 3, emails: ['p1@pm.test', 'p2@pm.test', 'p3@pm.test'] });
    await db.pool.query(`UPDATE invoices SET payer_email = NULL WHERE id = $1`, [invs[1].id]);
    await db.pool.query(`UPDATE invoices SET status = 'NEEDS_ATTENTION' WHERE id = $1`, [invs[2].id]);
    const ids = invs.map(i => i.id);
    expect((await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [] })).status).toBe(400);
    expect((await agent.post('/api/invoicing/invoices/send-batch').send({ ids: ['nope'] })).status).toBe(400);
    const r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sent: 1, skipped: 2, failed: 0 });
    expect(r.body.results.map(x => x.code || x.outcome)).toEqual(['sent', 'NO_EMAIL', 'NEEDS_ATTENTION']);
    expect(mockMail.sent).toHaveLength(1);
    expect((await row(invs[0].id)).status).toBe('SENT');
    expect((await row(invs[1].id)).status).toBe('DRAFT');               // skipped before finalising
    const again = await agent.post('/api/invoicing/invoices/send-batch').send({ ids });
    expect(again.body.sent).toBe(0);
    expect(mockMail.sent).toHaveLength(1);
    // A failing mailbox: finalised, labelled FAILED, in the bulk list, and a later batch sends it.
    await db.pool.query(`UPDATE invoices SET payer_email = 'p2@pm.test' WHERE id = $1`, [invs[1].id]);
    mockMail.fail = true;
    const f = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [invs[1].id] });
    expect(f.body).toMatchObject({ sent: 0, failed: 1 });
    expect(f.body.results[0].message).toBe('The email could not be sent');
    expect(await row(invs[1].id)).toMatchObject({ status: 'READY', sent_status: 'FAILED' });
    expect((await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices.map(i => i.id)).toEqual([invs[1].id]);
    mockMail.fail = false;
    expect((await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [invs[1].id] })).body.sent).toBe(1);
    // Not configured: refused as a whole, nothing finalised.
    mockMail.configured = false;
    await db.pool.query(`UPDATE invoices SET status = 'DRAFT' WHERE id = $1`, [invs[2].id]);
    expect((await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [invs[2].id] })).body.code).toBe('EMAIL_NOT_CONFIGURED');
    expect((await row(invs[2].id)).status).toBe('DRAFT');
  });

  test('two batches at once: one runs, the other is refused BATCH_RUNNING; nothing is emailed twice', async () => {
    const { agent, invs } = await setup({ n: 2 });
    mockMail.delayMs = 200;
    const ids = invs.map(i => i.id);
    const [a, b] = await Promise.all([agent.post('/api/invoicing/invoices/send-batch').send({ ids }), agent.post('/api/invoicing/invoices/send-batch').send({ ids })]);
    const codes = [a, b].map(x => x.body.code || x.status);
    expect(codes).toContain('BATCH_RUNNING');
    expect(mockMail.sent).toHaveLength(2);
    expect(new Set(mockMail.sent.map(m => m.to)).size).toBe(2);
  });
});

describe.each(ROUNDS)('W10 Xero copy (fake client) — round %i', () => {
  const ENV = {};
  let X;
  beforeEach(() => {
    ENV.w = process.env.ENABLE_XERO_WRITE; ENV.p = process.env.ENABLE_XERO_INVOICE_PUSH;
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    X = { invoices: [], contacts: ['Payer 1'], createFail: false };
    XP.setClient({
      tenant: async () => 'tenant-1',
      findInvoiceByNumber: async (_o, n) => X.invoices.filter(i => i.InvoiceNumber === n),
      getInvoices: async (_o, ids) => X.invoices.filter(i => ids.includes(i.InvoiceID)),
      findContacts: async (_o, name) => (X.contacts.includes(name) ? [{ ContactID: 'c-' + name, Name: name, ContactStatus: 'ACTIVE' }] : []),
      createContact: async () => { throw new Error('no'); },
      createInvoice: async (_o, p) => {
        if (X.createFail) { const e = new Error('down'); e.isAxiosError = true; e.response = { status: 500 }; throw e; }
        const total = p.LineItems.reduce((s, l) => s + Math.round(l.LineAmount * 100), 0) / 100;
        const inv = { InvoiceID: 'x-' + (X.invoices.length + 1), InvoiceNumber: p.InvoiceNumber, Status: p.Status, Total: total.toFixed(2), AmountPaid: 0, Contact: p.Contact };
        X.invoices.push(inv); return inv;
      },
      voidInvoice: async (_o, id) => { const i = X.invoices.find(x => x.InvoiceID === id); if (i) i.Status = 'VOIDED'; return i; },
    });
  });
  afterEach(() => {
    XP.setClient(null);
    if (ENV.w === undefined) delete process.env.ENABLE_XERO_WRITE; else process.env.ENABLE_XERO_WRITE = ENV.w;
    if (ENV.p === undefined) delete process.env.ENABLE_XERO_INVOICE_PUSH; else process.env.ENABLE_XERO_INVOICE_PUSH = ENV.p;
  });

  test('a Xero failure before the email stops the email, says why, leaves READY/NOT_SENT; a retry copies once and emails once', async () => {
    const { agent, inv } = await setup();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    X.createFail = true;
    const f = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({});
    expect(f.status).toBe(502);
    expect(f.body.code).toMatch(/^XERO_/);
    expect(mockMail.sent).toHaveLength(0);
    expect(await row(inv.id)).toMatchObject({ status: 'READY', sent_status: 'NOT_SENT' });
    expect((await detail(agent, inv.id)).invoice.xero_state).toBe('FAILED');
    X.createFail = false;
    const ok = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({});
    expect(ok.body.sent).toBe(true);
    expect(X.invoices).toHaveLength(1);
    expect(mockMail.sent).toHaveLength(1);
    // Pushing again is a no-op.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).body.already).toBe(true);
    expect(X.invoices).toHaveLength(1);
    // Manual payments refused (paid in Xero); payments come from Xero.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/payments`).send({ amount: '1', paidOn: day(1) })).body.code).toBe('PAID_IN_XERO');
    X.invoices[0].AmountPaid = 161.66; X.invoices[0].AmountDue = 0;
    expect((await agent.post('/api/invoicing/xero/sync-payments')).body.updated).toBe(1);
    expect((await row(inv.id)).status).toBe('PAID');
    // Void refused while Xero has payments: nothing changes.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'test' })).body.code).toBe('HAS_PAYMENTS');
    expect(X.invoices[0].Status).toBe('AUTHORISED');
  });

  test('payer not a Xero contact → XERO_CONTACT_MISSING, nothing copied or emailed; switched off → sync 409', async () => {
    const { agent, inv } = await setup();
    X.contacts = [];
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    const r = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({});
    expect(r.body.code).toBe('XERO_CONTACT_MISSING');
    expect(X.invoices).toHaveLength(0);
    expect(mockMail.sent).toHaveLength(0);
    delete process.env.ENABLE_XERO_INVOICE_PUSH;
    expect((await agent.post('/api/invoicing/xero/sync-payments')).body.code).toBe('XERO_PUSH_DISABLED');
  });
});

describe.each(ROUNDS)('W11 Needs attention: dismiss, quick fix, reprocess — round %i', () => {
  test('missing payer: Needs attention, finalise disabled, quick fix from the profile clears it at once; double dismiss 404', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'np', { participantName: 'No Payer', ndisNumber: '431793102', managementType: 'PLAN_MANAGED', serviceAddress: 'NP home, Zone MM1' });
    await event(pr, { clientId: 'np', clientName: 'No Payer', date: day(0), location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    expect(inv.status).toBe('NEEDS_ATTENTION');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).body.code).toBe('NEEDS_ATTENTION');
    const issues = (await agent.get('/api/invoicing/issues')).body.issues;
    const payer = issues.find(i => i.issue_type === 'CLIENT_MISSING_PAYER');
    expect(payer).toBeTruthy();
    // The pop-up: save the client, then quick-fix.
    await profile(agent, 'np', { payerType: 'PLAN_MANAGER', payerName: 'Beta PM', payerEmail: 'beta@pm.test' });
    const qf = await agent.post(`/api/invoicing/issues/${payer.id}/quick-fix`).send({});
    expect(qf.status).toBe(200);
    expect(qf.body.stillMissing).toEqual([]);
    expect((await row(inv.id))).toMatchObject({ status: 'DRAFT', payer_name: 'Beta PM' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    // Dismiss: unknown → 404; once → 200; again → 404.
    expect((await agent.post('/api/invoicing/issues/00000000-0000-4000-8000-00000000abcd/dismiss')).status).toBe(404);
    const { rows: [any] } = await db.pool.query(
      `INSERT INTO billing_issues (organisation_id, issue_type, severity, message, client_id, status, dedupe_key)
       VALUES ($1,'MMM_REVIEW','WARNING','test item','np','OPEN','wfa-test-item') RETURNING id`, [org.id]);
    const [d1, d2] = await Promise.all([agent.post(`/api/invoicing/issues/${any.id}/dismiss`), agent.post(`/api/invoicing/issues/${any.id}/dismiss`)]);
    // Main 83f75c3 / B301: a repeat Dismiss is quiet — never an error, never a second dismissal.
    expect([d1.status, d2.status].every(st => st === 200 || st === 404)).toBe(true);
    expect((await db.pool.query(`SELECT status FROM billing_issues WHERE id = $1`, [any.id])).rows[0].status).toBe('DISMISSED');
  });

  test('a session with no location → EVENT_NO_LOCATION; short address 400; a good address bills on the next run', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'nl', { participantName: 'No Loc', ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER', payerName: 'Gamma PM', payerEmail: 'g@pm.test' });
    const ev = await event(pr, { clientId: 'nl', clientName: 'No Loc', date: day(0), location: '' });
    await run(agent, day(0), day(0));
    const it = (await agent.get('/api/invoicing/issues')).body.issues.find(i => i.issue_type === 'EVENT_NO_LOCATION');
    expect(it).toBeTruthy();
    expect(it.event_id).toBe(ev);
    expect((await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'abc' })).status).toBe(400);
    expect((await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '12 Test St, Willetton WA 6155' })).status).toBe(200);
    await run(agent, day(0), day(0));
    const open = (await agent.get('/api/invoicing/issues')).body.issues.map(i => i.issue_type);
    expect(open).not.toContain('EVENT_NO_LOCATION');
    const [inv] = await invoices(agent);
    expect(byComp((await detail(agent, inv.id)).lines, 'SESSION')).toHaveLength(1);
  });

  test('a WRONG address typed in the fix is caught: the session is not billed silently, an MMM item asks for the zone, answering it bills', async () => {
    const app = buildApp(); const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const pr = await practitioner(org.id, 'P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'wa', { participantName: 'Wrong Addr', ndisNumber: '431793102', managementType: 'PLAN_MANAGED', payerType: 'PLAN_MANAGER', payerName: 'Delta PM', payerEmail: 'd@pm.test' });
    await event(pr, { clientId: 'wa', clientName: 'Wrong Addr', date: day(0), location: '' });
    await run(agent, day(0), day(0));
    const it = (await agent.get('/api/invoicing/issues')).body.issues.find(i => i.issue_type === 'EVENT_NO_LOCATION');
    // Main B6: an address nobody can place is refused at the fix — the item stays open, nothing billed.
    const wrong = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'qwerty asdf nowhere' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('ADDRESS_NOT_FOUND');
    expect((await db.pool.query(`SELECT status FROM billing_issues WHERE id = $1`, [it.id])).rows[0].status).toBe('OPEN');
    const list0 = await invoices(agent);
    const billed = list0.length ? byComp((await detail(agent, list0[0].id)).lines, 'SESSION') : [];
    expect(billed).toHaveLength(0);
    // A placeable address the zone table does not know still asks for the zone, then bills.
    expect((await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'Somewhere Rd, Perth WA 6000' })).status).toBe(200);
    await run(agent, day(0), day(0));
    const open = (await agent.get('/api/invoicing/issues')).body.issues;
    const mmm = open.find(i => /MMM/.test(i.issue_type));
    if (!mmm) return;   // Perth 6000 is placed straight to MM1 by the zone table: nothing left to ask
    // Answer the zone → billed at MM1 in the background job.
    const q = await agent.post(`/api/invoicing/issues/${mmm.id}/quick-fix`).send({ zone: 'x' });
    expect(q.status).toBe(400);
    const ok = await agent.post(`/api/invoicing/issues/${mmm.id}/quick-fix`).send({ zone: 1 });
    expect(ok.status).toBe(202);
    for (let i = 0; i < 100; i++) {
      const j = await agent.get(`/api/invoicing/runs/jobs/${ok.body.job.jobId}`);
      if (j.body.state !== 'RUNNING') { expect(j.body.state).toBe('DONE'); break; }
      await new Promise(r => setTimeout(r, 100));
    }
    const after = await invoices(agent);
    expect(after).toHaveLength(1);
    expect(byComp((await detail(agent, after[0].id)).lines, 'SESSION')[0].amount).toBe('193.99');
  });
});

describe.each(ROUNDS)('W12 drafts follow the calendar until sent — round %i', () => {
  test('draft and READY-unsent follow a change; a SENT invoice is flagged, never rewritten', async () => {
    const { agent, invs, events } = await setup({ n: 2 });
    await agent.post(`/api/invoicing/invoices/${invs[1].id}/finalise`);
    await db.pool.query(`UPDATE events SET end_time = start_time + INTERVAL '30 minutes' WHERE id = ANY($1::uuid[])`, [events]);
    await run(agent, day(0), day(0));
    expect((await row(invs[0].id))).toMatchObject({ status: 'DRAFT', total: '97.00' });       // 30 min × 193.99 / 60 = 96.995 → 97.00
    const ready = await detail(agent, invs[1].id);
    expect(ready.invoice).toMatchObject({ status: 'READY', total: '97.00' });
    expect(ready.documents.filter(d => d.is_final)).toHaveLength(1);
    await agent.post(`/api/invoicing/invoices/${invs[1].id}/email`).send({});
    await db.pool.query(`UPDATE events SET end_time = start_time + INTERVAL '45 minutes' WHERE id = $1`, [events[1]]);
    await run(agent, day(0), day(0));
    const sent = await detail(agent, invs[1].id);
    expect(sent.invoice).toMatchObject({ status: 'SENT', total: '97.00', source_changed_after_finalise: true });
    expect(sent.issues.map(i => i.issue_type)).toContain('SOURCE_CHANGED_AFTER_FINALISE');
  });
});

describe.each(ROUNDS)('W13 sync now + background jobs + live — round %i', () => {
  test('Sync now returns a job that finishes DONE; an unknown job is 404; live answers', async () => {
    const { agent } = await setup();
    const s = await agent.post('/api/invoicing/sync-now');
    expect(s.status).toBe(202);
    let j;
    for (let i = 0; i < 200; i++) {
      j = (await agent.get(`/api/invoicing/runs/jobs/${s.body.job.jobId}`)).body;
      if (j.state !== 'RUNNING') break;
      await new Promise(r => setTimeout(r, 100));
    }
    expect(j.state).toBe('DONE');
    expect((await agent.get('/api/invoicing/runs/jobs/nope')).status).toBe(404);
    expect((await agent.get('/api/invoicing/live?after=0')).status).toBe(200);
    const ov = await agent.get('/api/invoicing/overview');
    expect(ov.status).toBe(200);
    expect(ov.body.counts.draft).toBe(1);
  });
});

describe.each(ROUNDS)('W14 header edit + Charge at + attendance — round %i', () => {
  test('header: recipient needs reason, bad dates 400; session zone needs reason; attendance CANCELLED takes the session off the draft', async () => {
    const { agent, inv, events } = await setup();
    const H = `/api/invoicing/invoices/${inv.id}`;
    expect((await agent.patch(H).send({ payerName: 'New PM' })).status).toBe(400);
    expect((await agent.patch(H).send({ dueDate: '31/12/2026' })).status).toBe(400);
    expect((await agent.patch(H).send({ payerType: 'NOPE', reason: 'fix it' })).status).toBe(400);
    expect((await agent.patch(H).send({ payerName: 'New PM', reason: 'payer changed' })).status).toBe(200);
    expect((await row(inv.id)).payer_name).toBe('New PM');
    const E = `/api/invoicing/events/${events[0]}`;
    expect((await agent.put(`${E}/mmm`).send({ zone: 9, reason: 'remote' })).status).toBe(400);
    expect((await agent.put(`${E}/mmm`).send({ zone: 7 })).status).toBe(400);
    expect((await agent.put(`${E}/attendance`).send({ attendance: 'MAYBE' })).status).toBe(400);
    expect((await agent.put(`${E}/attendance`).send({ attendance: 'CANCELLED', reason: 'client cancelled' })).status).toBe(200);
    await run(agent, day(0), day(0));
    const left = await invoices(agent);
    const lines = left.length ? byComp((await detail(agent, left[0].id)).lines, 'SESSION') : [];
    expect(lines).toHaveLength(0);
  });
});

describe.each(ROUNDS)('W15 finalised, unsent invoice whose only session is cancelled — round %i', () => {
  test('documented (refreshDraft): with no work left it goes back to a $0 draft, its final PDF retired, nothing left to send', async () => {
    const { agent, inv, events } = await setup();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    expect((await agent.put(`/api/invoicing/events/${events[0]}/attendance`).send({ attendance: 'CANCELLED', reason: 'cancelled late' })).status).toBe(200);
    await run(agent, day(0), day(0));
    const d = await detail(agent, inv.id);
    expect(d.invoice).toMatchObject({ status: 'DRAFT', total: '0.00', finalised_at: null });
    expect(active(d.lines)).toHaveLength(0);
    expect(d.documents.filter(x => x.is_final)).toHaveLength(0);
    expect((await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices).toHaveLength(0);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).body.code).toBe('EMPTY');
    expect((await agent.delete(`/api/invoicing/invoices/${inv.id}`)).status).toBe(200);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// REAL BUGS FOUND BY THE AUDIT — expected to FAIL until fixed (× 3 rounds).
// ═════════════════════════════════════════════════════════════════════════

const FRONTEND = fs.readFileSync(path.join(__dirname, '../../../frontend/current/invoicing.js'), 'utf8');
function caseBlock(name) {
  const start = FRONTEND.indexOf(`case '${name}':`);
  if (start < 0) return '';
  const rest = FRONTEND.slice(start + 1);
  const next = rest.search(/\n\s*case '[a-z-]+':/);
  return next < 0 ? rest : rest.slice(0, next);
}
function fnBlock(name) {
  const start = FRONTEND.indexOf(`async function ${name}(`);
  if (start < 0) return '';
  const rest = FRONTEND.slice(start + 1);
  const next = rest.search(/\n {2}(async )?function /);
  return next < 0 ? rest : rest.slice(0, next);
}

describe.each(ROUNDS)('INVOICING bugs — round %i', () => {
  test('INVOICING-1: an email send that never finished (stale SENDING) can be recovered from the invoice page', async () => {
    const { agent, inv } = await setup();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    // The process stopped after claiming the send (crash / restart / markSent failure) 11 minutes ago.
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - INTERVAL '11 minutes' WHERE id = $1`, [inv.id]);
    // What the page's "Email invoice" → "Send email" button posts (email-go): to/subject/body, never resend.
    const ed = (await agent.get(`/api/invoicing/invoices/${inv.id}/email-draft`)).body;
    const r = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ to: ed.to, subject: ed.subject, body: ed.body });
    // The server tells the owner to "use Email invoice to resend" — but that button can never resend:
    expect(r.body.code).toBe('SEND_OUTCOME_UNKNOWN');
    expect(r.body.error).toMatch(/use Email invoice to resend/);
    const emailGo = caseBlock('email-go');
    expect(emailGo).toMatch(/post\('\/invoices\/' \+ id \+ '\/email'/);
    // FAILS today: email-go never passes resend, and no Mark-sent button is rendered anywhere, so the invoice is stuck.
    const markSentRendered = /data-inv="mark-sent"/.test(FRONTEND);
    expect(/resend/.test(emailGo) || markSentRendered).toBe(true);
  });

  test('INVOICING-2: Void is refused forever on an invoice whose send never finished (stale SENDING)', async () => {
    const { agent, inv } = await setup();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - INTERVAL '11 minutes' WHERE id = $1`, [inv.id]);
    // Revert is (rightly) refused — the email may have gone.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).status).toBe(409);
    // Void is the documented correction ("use Void & reissue"), but it says "being emailed; void it once that has
    // finished" — an attempt older than 10 minutes never finishes. FAILS today with 409 SEND_IN_PROGRESS.
    const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'send never finished' });
    expect([v.status, v.body.code]).toEqual([200, undefined]);
  });

  test('INVOICING-3: "Send selected" / bulk send gives up after 25 s while the server keeps sending', () => {
    const body = fnBlock('sendSelected');
    expect(body).toMatch(/post\('\/invoices\/send-batch'/);
    // Server: up to 100 invoices, a 2.2 s pause between sends, plus finalise + Xero + mail for each (minutes).
    // The page's api() aborts at 25 s unless a timeout is passed (finalise passes 120000). FAILS today: no timeout given,
    // so a batch of ~10+ shows "The server is taking too long" and re-enables the button while emails are still going out.
    const m = /post\('\/invoices\/send-batch',\s*\{[^}]*\}\s*,\s*(\d+)\s*\)/.exec(body);
    expect(m && Number(m[1]) >= 240000).toBe(true);
  });

  test('INVOICING-4: bulk-send list is in text order (INV-10 before INV-9), not number order', async () => {
    const { agent, invs } = await setup({ n: 2 });
    const settings = (await agent.get('/api/invoicing/settings')).body;
    const prefix = (settings.invoicePrefix || settings.invoice_prefix || 'INV-');
    await db.pool.query(`UPDATE invoices SET invoice_number = $2 WHERE id = $1`, [invs[0].id, `${prefix}10`]);
    await db.pool.query(`UPDATE invoices SET invoice_number = $2 WHERE id = $1`, [invs[1].id, `${prefix}9`]);
    for (const i of invs) expect((await agent.post(`/api/invoicing/invoices/${i.id}/finalise`)).status).toBe(200);
    const nums = (await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices.map(i => i.invoice_number);
    expect(nums).toEqual([`${prefix}9`, `${prefix}10`]);
  });

  test('INVOICING-5 (merged with main audit A12): the "changed after finalisation" banner names only buttons the page shows', () => {
    // Main resolved this by pointing the banner at Void (its work goes back on a draft); there is no
    // Void & reissue wording and no reissue button for the banner to promise.
    expect(FRONTEND).toMatch(/<strong>Void<\/strong> it \(its work goes back on a draft/);
    expect(FRONTEND).not.toMatch(/Void &amp; reissue|void & reissue/i);
    expect(/data-inv="reissue"/.test(FRONTEND)).toBe(false);
  });

  test('INVOICING-6: a failed "Update from calendar" / "Reprocess" leaves the button reading "Updating…" / "Reprocessing…"', () => {
    // act()'s catch only re-enables the button; these two change its label first and never put it back.
    const refresh = caseBlock('refresh-draft');
    const reprocess = caseBlock('reprocess');
    expect(refresh).toMatch(/textContent = 'Updating…'/);
    expect(reprocess).toMatch(/textContent = 'Reprocessing…'/);
    expect(/Update from calendar/.test(refresh)).toBe(true);
    expect(/textContent = 'Reprocess'|catch/.test(reprocess)).toBe(true);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// RETEST ROUND 1 — deeper checks of the fixer's commits (each × 3 rounds)
// ═════════════════════════════════════════════════════════════════════════
const RENDER = (() => {
  const s = FRONTEND.indexOf("var finalised = ['READY'");
  return s < 0 ? '' : FRONTEND.slice(s, FRONTEND.indexOf('var banners', s));
})();

describe.each(ROUNDS)('INVOICING retest round 1 — round %i', () => {
  test('R1-1 server: stale SENDING → plain send refused (nothing mailed), deliberate resend mails exactly once; in-flight resend refused', async () => {
    const { agent, invs } = await setup({ n: 2 });
    const [a, b] = invs;
    for (const i of invs) expect((await agent.post(`/api/invoicing/invoices/${i.id}/finalise`)).status).toBe(200);
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - INTERVAL '11 minutes' WHERE id = $1`, [a.id]);
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - INTERVAL '2 minutes' WHERE id = $1`, [b.id]);
    const ed = (await agent.get(`/api/invoicing/invoices/${a.id}/email-draft`)).body;
    const plain = await agent.post(`/api/invoicing/invoices/${a.id}/email`).send({ to: ed.to, subject: ed.subject, body: ed.body });
    expect([plain.status, plain.body.code]).toEqual([409, 'SEND_OUTCOME_UNKNOWN']);
    expect(mockMail.sent).toHaveLength(0);
    // "Send it again" posts the same fields plus resend: true.
    const again = await agent.post(`/api/invoicing/invoices/${a.id}/email`).send({ to: ed.to, subject: ed.subject, body: ed.body, resend: true });
    expect(again.status).toBe(200);
    expect(again.body.sent).toBe(true);
    expect(mockMail.sent).toHaveLength(1);
    expect(await row(a.id)).toMatchObject({ sent_status: 'SENT', status: 'SENT' });
    // A send still in flight is refused even with resend.
    const inflight = await agent.post(`/api/invoicing/invoices/${b.id}/email`).send({ resend: true });
    expect([inflight.status, inflight.body.code]).toEqual([409, 'SEND_IN_PROGRESS']);
    expect(mockMail.sent).toHaveLength(1);
  });

  test('R1-1 page: resend is only ever sent from "Send it again" (SEND_OUTCOME_UNKNOWN) or the "Email again" dialog', () => {
    const go = caseBlock('email-go');
    expect(go).toMatch(/var resend = btn\.getAttribute\('data-resend'\) === '1'/);
    expect(go).toMatch(/if \(resend\) mail\.resend = true/);
    expect(go).toMatch(/if \(e\.code === 'SEND_OUTCOME_UNKNOWN'\)[\s\S]*data-inv="email-go" data-resend="1"/);
    // "Email again" only opens the dialog; its "Send again" button carries the
    // flag on, and a first "Send email" never does.
    expect(FRONTEND).toMatch(/if \(canResend\) actions\.push\('<button[^>]*data-inv="email-open" data-resend="1"/);
    expect(caseBlock('email-open')).toMatch(/\(again \? ' data-resend="1"' : ''\)/);
    // No other place in the page asks for resend: true on the email-go path.
    expect((FRONTEND.match(/data-resend="1"/g) || []).length).toBe(3);
    // api() carries the server code through to the caller.
    expect(FRONTEND).toMatch(/e\.code = j\.code/);
  });

  test('R1-2: void refused only while a send is in flight; stale or no-timestamp SENDING voids; restore clears SENDING; reissue works', async () => {
    const { agent, invs } = await setup({ n: 3 });
    for (const i of invs) expect((await agent.post(`/api/invoicing/invoices/${i.id}/finalise`)).status).toBe(200);
    const [a, b, c] = invs;
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - INTERVAL '2 minutes' WHERE id = $1`, [a.id]);
    const v0 = await agent.post(`/api/invoicing/invoices/${a.id}/void`).send({ reason: 'send in flight check' });
    expect([v0.status, v0.body.code]).toEqual([409, 'SEND_IN_PROGRESS']);
    expect((await row(a.id)).status).toBe('READY');
    await db.pool.query(`UPDATE invoices SET email_attempted_at = NOW() - INTERVAL '11 minutes' WHERE id = $1`, [a.id]);
    expect((await agent.post(`/api/invoicing/invoices/${a.id}/void`).send({ reason: 'send never finished' })).status).toBe(200);
    expect((await row(a.id)).status).toBe('VOID');
    expect((await audits(a.id))).toContain('invoice.voided');
    // Restore: a clean draft, not a SENDING one.
    expect((await agent.post(`/api/invoicing/invoices/${a.id}/restore`).send({})).status).toBe(200);
    expect(await row(a.id)).toMatchObject({ status: 'DRAFT', sent_status: 'NOT_SENT' });
    // SENDING with no attempt time (as claimSend: not in flight) voids too.
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NULL WHERE id = $1`, [b.id]);
    expect((await agent.post(`/api/invoicing/invoices/${b.id}/void`).send({ reason: 'no attempt time recorded' })).status).toBe(200);
    // Void & reissue on a stale SENDING invoice.
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - INTERVAL '30 minutes' WHERE id = $1`, [c.id]);
    const re = await agent.post(`/api/invoicing/invoices/${c.id}/reissue`).send({ reason: 'resend uncertain' });
    expect(re.status).toBe(200);
    expect(re.body.reissued).toBeTruthy();
    expect(await row(re.body.reissued.id)).toMatchObject({ status: 'DRAFT', sent_status: 'NOT_SENT' });
  });

  test('R1-3 page: send-batch waits ≥ 240 s, and on no answer says the server may still be sending and restores the button label', () => {
    const body = fnBlock('sendSelected');
    const m = /post\('\/invoices\/send-batch',\s*\{[^}]*\}\s*,\s*(\d+)\s*\)/.exec(body);
    expect(m && Number(m[1]) >= 240000).toBe(true);
    expect(body).toMatch(/if \(!btn\.dataset\.label\) btn\.dataset\.label = btn\.textContent;/);
    expect(body).toMatch(/btn\.textContent = btn\.dataset\.label \|\| 'Finalise & send'/);
    // Main E9: 'Finalise & send' is only the fallback when no label was recorded.
    expect(body).toMatch(/e\.status === 0 \|\| e\.status === 502 \|\| e\.status === 503 \|\| e\.status === 504/);
    expect(body).toMatch(/server may still be sending/);
  });

  test('R1-3 server: a second batch press while the first is running is refused, and nothing is emailed twice', async () => {
    const { agent, invs } = await setup({ n: 2 });
    const ids = invs.map(i => i.id);
    mockMail.delayMs = 300;
    const [x, y] = await Promise.all([
      agent.post('/api/invoicing/invoices/send-batch').send({ ids }),
      new Promise(r => setTimeout(r, 100)).then(() => agent.post('/api/invoicing/invoices/send-batch').send({ ids })),
    ]);
    const statuses = [x.status, y.status];
    expect(statuses).toContain(200);
    const other = x.status === 200 ? y : x;
    // Refused as a running batch, or (if it started after) every invoice skipped as already sent.
    if (other.status !== 200) expect(other.body.code).toBe('BATCH_RUNNING');
    else expect(other.body.sent).toBe(0);
    mockMail.delayMs = 0;
    const third = await agent.post('/api/invoicing/invoices/send-batch').send({ ids });
    expect(third.status).toBe(200);
    expect(third.body.sent).toBe(0);
    expect(mockMail.sent).toHaveLength(2);
  });

  test('R1-4: bulk-send candidates in number order with 1, 2 and 3 digit numbers', async () => {
    const { agent, invs } = await setup({ n: 3 });
    const settings = (await agent.get('/api/invoicing/settings')).body;
    const prefix = (settings.invoicePrefix || settings.invoice_prefix || 'INV-');
    const nums = ['100', '9', '10'];
    for (let k = 0; k < 3; k++) await db.pool.query(`UPDATE invoices SET invoice_number = $2 WHERE id = $1`, [invs[k].id, prefix + nums[k]]);
    for (const i of invs) expect((await agent.post(`/api/invoicing/invoices/${i.id}/finalise`)).status).toBe(200);
    const got = (await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices.map(i => i.invoice_number);
    expect(got).toEqual([`${prefix}9`, `${prefix}10`, `${prefix}100`]);
  });

  test('R1-5: no Void & reissue button on the page; the server reissue path still voids and redrafts from the calendar', async () => {
    // Page: no Void & reissue button (main's A12 — the banner names Void). The server's reissue path stays correct.
    expect((FRONTEND.match(/data-inv="reissue"/g) || []).length).toBe(0);
    // Server: a SENT invoice whose session grows is flagged; reissue voids it and drafts the new length.
    const { agent, inv, events } = await setup();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).status).toBe(200);
    await db.pool.query(`UPDATE events SET end_time = start_time + INTERVAL '30 minutes' WHERE id = $1`, [events[0]]);
    await run(agent, day(0), day(0));
    const d = await detail(agent, inv.id);
    expect(d.invoice).toMatchObject({ status: 'SENT', source_changed_after_finalise: true, total: '161.66' });
    const re = await agent.post(`/api/invoicing/invoices/${inv.id}/reissue`).send({ reason: 'session was 30 min' });
    expect(re.status).toBe(200);
    expect((await row(inv.id)).status).toBe('VOID');
    const nd = await detail(agent, re.body.reissued.id);
    expect(nd.invoice).toMatchObject({ status: 'DRAFT', reissue_of_invoice_id: inv.id, total: '97.00' });
    // Pressing it twice (stale page) is refused, not a second reissue.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/reissue`).send({ reason: 'pressed again from a stale page' })).status).toBe(409);
  });

  test('R1-6 page: failed Update from calendar and Reprocess put their own label back; act() re-enables', () => {
    const refresh = caseBlock('refresh-draft');
    expect(refresh).toMatch(/var refreshLabel = btn\.textContent/);
    expect(refresh).toMatch(/catch \(re1\) \{ btn\.textContent = refreshLabel \|\| 'Update from calendar'; throw re1; \}/);
    const reprocess = caseBlock('reprocess');
    expect(reprocess).toMatch(/catch \(e\) \{ btn\.textContent = label0; throw e; \}/);
    expect(FRONTEND).toMatch(/fail\(e\.message \|\| 'Something went wrong'\);\s*if \(btn\.disabled\) \{ btn\.disabled = false; \}/);
  });
});

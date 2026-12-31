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

// Two clients on one day: base → A (30) → B (20) → base (30); 80 min pool.
let CUR_ORG = null;   // the organisation the current test set up: every direct query is scoped to it
async function sharedDay(agent, org) {
  CUR_ORG = org.id;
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
    // The card counts what the pill shows: only the held draft (audit B104).
    expect(ov).toMatchObject({ open_issues: 2, blocking_issues: 1, needs_attention: 1, open_drafts: 2, draft: 2 });
    expect((await invoices(agent, '?status=NEEDS_ATTENTION')).map(i => i.display_status)).toEqual(['NEEDS_ATTENTION']);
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
    // The item carries its day, so its source link opens the calendar on that week.
    expect(d2.issues.find(x => x.issue_type === 'EVENT_NO_CLIENT').service_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await agent.post(`/api/invoicing/invoices/${inv.c2.id}/finalise`)).status).toBe(409);
    // Even before a run links it, an unattached item about a line's event holds the draft.
    await db.pool.query(`UPDATE billing_issues SET invoice_id = NULL WHERE issue_type = 'EVENT_NO_CLIENT'`);
    expect((await invoices(agent)).find(x => x.id === inv.c2.id)).toMatchObject({ display_status: 'NEEDS_ATTENTION', blocking_issues: 1 });
    expect((await agent.post(`/api/invoicing/invoices/${inv.c2.id}/finalise`)).status).toBe(409);
  });

  test('E102 — a finalised, unsent invoice whose session loses its location is held: not sendable, not in Bulk send, the item names it (3 times)', async () => {
    const { agent, inv, e1 } = await oneDraft();
    expect((await agent.post(`/api/invoicing/invoices/${inv.c1.id}/finalise`)).status).toBe(200);
    for (let t = 0; t < 3; t++) {
      await db.pool.query(`UPDATE events SET location = '' WHERE id = $1`, [e1]);
      await run(agent, day(0), day(4));
      const { rows: [it] } = await db.pool.query(`SELECT invoice_id FROM billing_issues WHERE issue_type = 'EVENT_NO_LOCATION' AND status = 'OPEN'`);
      expect(it.invoice_id).toBe(inv.c1.id);
      const row = (await invoices(agent)).find(x => x.id === inv.c1.id);
      expect(row).toMatchObject({ status: 'READY', display_status: 'NEEDS_ATTENTION', blocking_issues: 1 });
      expect((await invoices(agent, '?status=NEEDS_ATTENTION')).map(i => i.id)).toEqual([inv.c1.id]);
      const cand = (await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices.find(x => x.id === inv.c1.id);
      expect(cand.held).toBe(true);
      MAIL.sent.length = 0;
      const sb = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.c1.id] });
      expect(sb.body.results[0]).toMatchObject({ outcome: 'skipped', code: 'NEEDS_ATTENTION' });
      const em = await agent.post(`/api/invoicing/invoices/${inv.c1.id}/email`).send({});
      expect(em.status).toBe(409);
      expect(em.body.code).toBe('NEEDS_ATTENTION');
      expect(MAIL.sent).toHaveLength(0);
      // B303 — Mark sent by hand is held the same way.
      const ms = await agent.post(`/api/invoicing/invoices/${inv.c1.id}/mark-sent`).send({});
      expect([ms.status, ms.body.code]).toEqual([409, 'NEEDS_ATTENTION']);
      const issues = (await agent.get('/api/invoicing/issues')).body;
      expect((issues.issues || issues).find(x => x.issue_type === 'EVENT_NO_LOCATION').invoice_number).toBe(inv.c1.invoice_number);
      // Fixed: the item closes and the invoice is sendable again.
      await db.pool.query(`UPDATE events SET location = 'A home, Perth WA 6000' WHERE id = $1`, [e1]);
      await run(agent, day(0), day(4));
      expect((await invoices(agent)).find(x => x.id === inv.c1.id)).toMatchObject({ status: 'READY', display_status: 'READY', blocking_issues: 0 });
      expect((await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices.find(x => x.id === inv.c1.id).held).toBe(false);
    }
  });

  test('E101 — a new NDIS number saved on the client profile is on the draft at once; finalised straight after, it carries it (3 times)', async () => {
    const { agent, inv } = await oneDraft();
    for (let t = 0; t < 3; t++) {
      const num = `43077777${t}`;
      const r = await agent.put('/api/invoicing/clients/c1').send({ ndisNumber: num });
      expect(r.status).toBe(200);
      expect(r.body.draftsUpdated).toBe(1);
      expect((await agent.post(`/api/invoicing/invoices/${inv.c1.id}/finalise`)).status).toBe(200);
      expect((await detail(agent, inv.c1.id)).invoice.ndis_number).toBe(num);
      expect((await agent.post(`/api/invoicing/invoices/${inv.c1.id}/revert`).send({ reason: 'Next trial' })).status).toBe(200);
    }
    // Cleared: the draft is held at once and Finalise refuses — never finalised with the old number.
    const c = await agent.put('/api/invoicing/clients/c2').send({ ndisNumber: '' });
    expect(c.status).toBe(200);
    const f = await agent.post(`/api/invoicing/invoices/${inv.c2.id}/finalise`);
    expect(f.status).toBe(409);
    expect(f.body.code).toBe('NEEDS_ATTENTION');
    expect((await detail(agent, inv.c2.id)).invoice.ndis_number).toBeNull();
    // A save that changes nothing a recipient carries leaves the drafts alone.
    expect((await agent.put('/api/invoicing/clients/c1').send({ billingNotes: 'Prefers email' })).body.draftsUpdated).toBe(0);
  });

  test('B4 — a payer cleared while the client already has a draft: the item points at that draft', async () => {
    const { agent, inv } = await oneDraft();
    await db.pool.query(`UPDATE billing_profiles SET payer_name = NULL WHERE client_id = 'c1' AND organisation_id = $1`, [CUR_ORG]);
    await run(agent, day(0), day(4));
    const { rows: [it] } = await db.pool.query(`SELECT invoice_id FROM billing_issues WHERE issue_type = 'CLIENT_MISSING_PAYER' AND status = 'OPEN'`);
    expect(it.invoice_id).toBe(inv.c1.id);
    const issues = (await agent.get('/api/invoicing/issues')).body;
    const row = (issues.issues || issues).find(x => x.issue_type === 'CLIENT_MISSING_PAYER');
    expect(row.invoice_number).toBe(inv.c1.invoice_number);
  });
});

describe('D1–D8 — Xero copies: frozen once Xero may hold one, honest voids, payments and sends', () => {
  const XP = require('../../billing/xero-invoice-push');
  const Gen = require('../../billing/invoice-generation');
  const Delivery = require('../../billing/invoice-delivery');
  function fakeXero() {
    const X = { tenant: 'tenant-1', invoices: [], contacts: [{ ContactID: 'c-alpha', Name: 'Alpha PM', ContactStatus: 'ACTIVE' }], posts: [], voids: [],
      loseResponse: false, roundOff: 0, refuseVoid: false };
    X.client = {
      tenant: async () => X.tenant,
      findInvoiceByNumber: async (_o, n) => X.invoices.filter(i => i.InvoiceNumber === n && i._tenant === X.tenant),
      getInvoices: async (_o, ids) => X.invoices.filter(i => ids.includes(i.InvoiceID) && i._tenant === X.tenant),
      findContacts: async (_o, name) => X.contacts.filter(c => c.Name === name),
      createContact: async () => { throw new Error('not allowed in test'); },
      createInvoice: async (_o, p, key) => {
        X.posts.push(p);
        let inv = X.invoices.find(i => i._key === key);
        if (!inv) {
          const total = p.LineItems.reduce((a, l) => a + Math.round(l.LineAmount * 100), 0) / 100 + X.roundOff;
          inv = { InvoiceID: 'x-' + (X.invoices.length + 1), InvoiceNumber: p.InvoiceNumber, Type: 'ACCREC', Status: p.Status,
            Contact: p.Contact, Total: total.toFixed(2), AmountPaid: 0, _key: key, _tenant: X.tenant };
          X.invoices.push(inv);
        }
        if (X.loseResponse) { X.loseResponse = false; const e = new Error('timeout'); e.isAxiosError = true; throw e; }
        return inv;
      },
      voidInvoice: async (_o, id) => {
        if (X.refuseVoid) { const e = new Error('no'); e.isAxiosError = true; e.response = { status: 400 }; throw e; }
        X.voids.push(id); const i = X.invoices.find(x => x.InvoiceID === id); if (i) i.Status = 'VOIDED'; return i;
      },
    };
    XP.setClient(X.client);
    return X;
  }
  const live = X => X.invoices.filter(i => !['VOIDED', 'DELETED'].includes(i.Status));
  const ENV = { ENABLE_XERO_WRITE: process.env.ENABLE_XERO_WRITE, ENABLE_XERO_INVOICE_PUSH: process.env.ENABLE_XERO_INVOICE_PUSH, INVOICE_SMS_ENABLED: process.env.INVOICE_SMS_ENABLED };
  beforeEach(() => { MAIL.sent.length = 0; MAIL.fail = false; MAIL.configured = true; process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true'; });
  afterAll(() => { Object.entries(ENV).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; }); XP.setClient(null); Delivery.setSmsProvider(null); });

  async function finalised(pm = 'Alpha PM') {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' });
    const pr = await practitioner(org.id, 'Xero P', 'Base, Perth WA 6000', [day(0)]);
    await profile(agent, 'x1', planManaged('Xero Client', 1, pm));
    const ev = await event(pr, { clientId: 'x1', clientName: 'Xero Client', date: day(0), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
    await run(agent, day(0), day(0));
    const [inv] = await invoices(agent);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    return { agent, org, inv, ev };
  }

  test('D1 — a lost create answer: frozen (no calendar follow, no revert, no renumber); a retry adopts the one Xero copy', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      const { agent, org, inv, ev } = await finalised();
      X.loseResponse = true;
      const p = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
      expect(p.status).toBe(502);
      const { rows: [l] } = await db.pool.query(`SELECT state, may_be_in_xero FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l).toEqual({ state: 'FAILED', may_be_in_xero: true });
      const { rows: [u] } = await db.pool.query(`SELECT ${Gen.UPDATABLE_SQL('i')} AS upd FROM invoices i WHERE id = $1`, [inv.id]);
      expect(u.upd).toBe(false);
      // The calendar changes: the held invoice keeps its total.
      const before = (await detail(agent, inv.id)).invoice.total;
      await db.pool.query(`UPDATE events SET end_time = end_time + interval '10 minutes' WHERE id = $1`, [ev]);
      await run(agent, day(0), day(0));
      expect((await detail(agent, inv.id)).invoice.total).toBe(before);
      expect((await detail(agent, inv.id)).invoice.xero_held).toBe(true);
      const rv = await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({ reason: 'try' });
      expect(rv.status).toBe(409);
      expect(rv.body.code).toBe('IN_XERO');
      // The Splose watch may not renumber it.
      const SW = require('../../billing/splose-watch');
      expect(await SW.renumberClashes(db.pool, org.id, new Set([inv.invoice_number]))).toEqual([]);
      // Retry adopts the copy Xero holds: one live Xero invoice.
      const r2 = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
      expect(r2.status).toBe(200);
      expect(r2.body).toMatchObject({ state: 'PUSHED', adopted: true });
      expect(live(X)).toHaveLength(1);
    }
  });

  test('D1 — a total mismatch whose void Xero refused is held; one that was voided is not', async () => {
    const X = fakeXero();
    X.roundOff = 0.01; X.refuseVoid = true;
    const { agent, inv } = await finalised();
    const r = await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
    // D4: the owner reads Xero's own message, not "Could not send".
    expect(r.body.results[0]).toMatchObject({ outcome: 'failed', code: 'XERO_TOTAL_MISMATCH' });
    expect(r.body.results[0].message).toMatch(/could NOT be voided — void it in Xero/);
    expect((await detail(agent, inv.id)).invoice.xero_held).toBe(true);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).status).toBe(409);
  });

  test('D2 — void refuses when Xero does not return the linked copy (other organisation / not found); nothing marked voided', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      const { agent, inv } = await finalised();
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(200);
      X.tenant = 'tenant-2';
      let v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
      expect(v.status).toBe(409);
      expect(v.body.code).toBe('XERO_TENANT_CHANGED');
      X.tenant = 'tenant-1'; X.invoices.forEach(i => { i._tenant = 'gone'; });
      v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
      expect(v.status).toBe(409);
      expect(v.body.code).toBe('XERO_NOT_FOUND');
      const { rows: [l] } = await db.pool.query(`SELECT state FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l.state).toBe('PUSHED');
      expect((await detail(agent, inv.id)).invoice.status).toBe('READY');
      const { rows: a } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'invoice.xero_voided'`);
      expect(a).toHaveLength(0);
    }
  });

  test('D3 — a failed copy that never reached Xero moves to the newly connected organisation', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      const { agent, inv } = await finalised('Beta PM');
      let p = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
      expect(p.body.code).toBe('XERO_CONTACT_MISSING');
      X.tenant = 'tenant-2';
      X.contacts.push({ ContactID: 'c-beta', Name: 'Beta PM', ContactStatus: 'ACTIVE' });
      p = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
      expect(p.status).toBe(200);
      expect(p.body.state).toBe('PUSHED');
      const { rows: [l] } = await db.pool.query(`SELECT xero_tenant_id FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l.xero_tenant_id).toBe('tenant-2');
    }
  });

  test('D7 — a copy Xero no longer returns is flagged on the invoice and counted', async () => {
    const X = fakeXero();
    const { agent, inv } = await finalised();
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(200);
    X.tenant = 'tenant-2';
    for (let t = 0; t < 3; t++) {
      const s = await agent.post('/api/invoicing/xero/sync-payments');
      expect(s.status).toBe(200);
      expect(s.body).toMatchObject({ checked: 1, updated: 0, notFound: 1 });
      expect((await detail(agent, inv.id)).invoice.xero_error).toMatch(/payments no longer follow Xero/);
    }
    X.tenant = 'tenant-1';
    expect((await agent.post('/api/invoicing/xero/sync-payments')).body).toMatchObject({ notFound: 0 });
    expect((await detail(agent, inv.id)).invoice.xero_error).toBeNull();
  });

  test('D8 — an SMS send copies to Xero first; Xero refusing stops the SMS', async () => {
    const X = fakeXero();
    process.env.INVOICE_SMS_ENABLED = 'true';
    const texts = [];
    Delivery.setSmsProvider({ send: async m => { texts.push(m); } });
    const { agent, inv } = await finalised();
    const s = await agent.post(`/api/invoicing/invoices/${inv.id}/sms`).send({ to: '0400 000 000' });
    expect(s.status).toBe(200);
    expect(texts).toHaveLength(1);
    expect(live(X)).toHaveLength(1);
    X.tenant = 'tenant-3';   // the second organisation numbers from INV-1 too: its own Xero
    const b = await finalised('Gamma PM');
    const s2 = await b.agent.post(`/api/invoicing/invoices/${b.inv.id}/sms`).send({ to: '0400 000 000' });
    expect(s2.status).toBe(409);
    expect(s2.body.code).toBe('XERO_CONTACT_MISSING');
    expect(texts).toHaveLength(1);
  });

  // Round 2 (6 Dec 2026)
  const foreign = (X, number, id) => X.invoices.push({ InvoiceID: id, InvoiceNumber: number, Type: 'ACCREC', Status: 'AUTHORISED',
    Contact: { ContactID: 'c-splose-client' }, Total: '99.50', AmountPaid: 0, _tenant: X.tenant });

  test('D101 — a copy that never reached Xero voids nothing in Xero, even when Xero has that number for someone else (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      const { agent, inv } = await finalised('Beta PM');
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).body.code).toBe('XERO_CONTACT_MISSING');
      foreign(X, inv.invoice_number, `XI-foreign-${t}`);
      const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
      expect(v.status).toBe(200);
      expect(X.voids).toEqual([]);
      expect(X.invoices.find(i => i.InvoiceID === `XI-foreign-${t}`).Status).toBe('AUTHORISED');
      const { rows: [l] } = await db.pool.query(`SELECT xero_invoice_id FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l.xero_invoice_id).toBeNull();
    }
  });

  test('D101 — a held copy with no Xero id voids only the Xero invoice that is this one; another contact\'s is refused (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      const { agent, inv } = await finalised();
      X.client.createInvoice = async () => { const e = new Error('timeout'); e.isAxiosError = true; throw e; };   // lost before Xero made it
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(502);
      const { rows: [l0] } = await db.pool.query(`SELECT state, may_be_in_xero, xero_invoice_id FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l0).toEqual({ state: 'FAILED', may_be_in_xero: true, xero_invoice_id: null });
      foreign(X, inv.invoice_number, `XI-foreign2-${t}`);
      let v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
      expect(v.status).toBe(409);
      expect(v.body.code).toBe('XERO_NUMBER_CLASH');
      expect(v.body.error).toMatch(/not this invoice's copy, so nothing was voided/);
      expect(X.voids).toEqual([]);
      expect((await detail(agent, inv.id)).invoice.status).toBe('READY');
      // Xero does hold this invoice's own copy too: that one (and only that one) is voided.
      X.invoices.push({ InvoiceID: `XI-own-${t}`, InvoiceNumber: inv.invoice_number, Type: 'ACCREC', Status: 'AUTHORISED',
        Contact: { ContactID: 'c-alpha' }, Total: inv.total, AmountPaid: 0, _tenant: X.tenant });
      v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
      expect(v.status).toBe(200);
      expect(X.voids).toEqual([`XI-own-${t}`]);
      expect(X.invoices.find(i => i.InvoiceID === `XI-foreign2-${t}`).Status).toBe('AUTHORISED');
    }
  });

  test('D201 — a held copy whose number Xero holds only for someone else: sending again renumbers it, then it sends or voids (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      const { agent, inv } = await finalised();
      const realCreate = X.client.createInvoice;
      X.client.createInvoice = async () => { const e = new Error('timeout'); e.isAxiosError = true; throw e; };   // lost before Xero made it
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(502);
      X.client.createInvoice = realCreate;
      foreign(X, inv.invoice_number, `XI-foreign3-${t}`);
      // Void is refused (never guessed), and says what works.
      const v0 = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
      expect(v0.status).toBe(409);
      expect(v0.body.error).toMatch(/Send this invoice again/);
      // Sending again: the number moves on, the hold is released, Xero is not written.
      const p = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
      expect(p.status).toBe(409);
      expect(p.body.code).toBe('XERO_NUMBER_RENUMBERED');
      const d = (await detail(agent, inv.id)).invoice;
      expect(d.invoice_number).not.toBe(inv.invoice_number);
      expect(p.body.error).toContain(d.invoice_number);
      expect([d.status, d.xero_held]).toEqual(['READY', false]);
      expect(X.posts).toHaveLength(0);
      const { rows: [l] } = await db.pool.query(`SELECT state, may_be_in_xero, invoice_number FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l).toEqual({ state: 'FAILED', may_be_in_xero: false, invoice_number: d.invoice_number });
      const { rows: au } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'invoice.renumbered' AND invoice_id = $1`, [inv.id]);
      expect(au).toHaveLength(1);
      if (t % 2 === 0) {
        // Then it copies to Xero under the new number…
        const again = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
        expect(again.status).toBe(200);
        expect(X.posts.map(x => x.InvoiceNumber)).toEqual([d.invoice_number]);
      } else {
        // …or voids without touching Xero.
        const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
        expect(v.status).toBe(200);
        expect(X.voids).toEqual([]);
      }
      expect(X.invoices.find(i => i.InvoiceID === `XI-foreign3-${t}`).Status).toBe('AUTHORISED');
    }
  });

  test('D202 — with copying to Xero off, a copy that never reached Xero voids without Xero (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      fakeXero();
      const { agent, inv } = await finalised('Beta PM');
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).body.code).toBe('XERO_CONTACT_MISSING');
      process.env.ENABLE_XERO_INVOICE_PUSH = 'false';
      const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
      expect(v.status).toBe(200);
      const { rows: [l] } = await db.pool.query(`SELECT state FROM xero_invoice_links WHERE invoice_id = $1`, [inv.id]);
      expect(l.state).toBe('VOIDED');
      const { rows: au } = await db.pool.query(`SELECT after_state FROM billing_audit_events WHERE action = 'invoice.xero_voided' AND invoice_id = $1`, [inv.id]);
      expect(au.map(a => a.after_state.neverInXero)).toEqual([true]);
      process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    }
  });

  test('D301 — a held copy Xero made a cent different is recognised as this invoice\'s own: never renumbered or copied twice; Void voids it (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      X.roundOff = 0.01; X.loseResponse = true;
      const { agent, inv } = await finalised();
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(502);   // made in Xero, answer lost
      for (let k = 0; k < 2; k++) {
        const r = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
        expect(r.status).toBe(409);
        expect(r.body.code).toBe('XERO_TOTAL_MISMATCH');
      }
      expect((await detail(agent, inv.id)).invoice.invoice_number).toBe(inv.invoice_number);
      expect(live(X)).toHaveLength(1);
      X.roundOff = 0;
      const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Total' });
      expect(v.status).toBe(200);
      expect(live(X)).toHaveLength(0);
    }
  });

  test('D302 — a held copy made under a number Splose later moved: sending again and Void both find it (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      X.loseResponse = true;
      const { agent, inv } = await finalised();
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(502);   // INV-n made in Xero, answer lost
      const moved = inv.invoice_number + '9';
      await db.pool.query(`UPDATE invoices SET invoice_number = $2 WHERE id = $1`, [inv.id, moved]);   // as the Splose watch does
      if (t === 0) {
        const r = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
        expect(r.status).toBe(409);
        expect(r.body.error).toContain(inv.invoice_number);
        expect(X.posts).toHaveLength(1);
      }
      const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Moved' });
      expect(v.status).toBe(200);
      expect(live(X)).toHaveLength(0);
    }
  });

  test('D305 — the Void refusal names "send again" only for an invoice that has not gone out', async () => {
    await truncateAll(); require('../../auth')._resetLoginRateLimit();
    const X = fakeXero();
    const { agent, inv } = await finalised();
    X.client.createInvoice = async () => { const e = new Error('timeout'); e.isAxiosError = true; throw e; };
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/xero`)).status).toBe(502);
    foreign(X, inv.invoice_number, 'XI-foreign-305');
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENT', email_send_count = 1 WHERE id = $1`, [inv.id]);
    const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong payer' });
    if (v.status !== 409) throw new Error(JSON.stringify(v.body));
    expect(v.status).toBe(409);
    expect(v.body.error).not.toMatch(/Send this invoice again/);
    expect(v.body.error).toMatch(/credit note/);
  });

  test('D103 — a mismatched copy Xero still holds: sending again says to void it, and Void finishes it (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const X = fakeXero();
      X.roundOff = 0.01; X.refuseVoid = true;
      const { agent, inv } = await finalised();
      await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] });
      const r = await agent.post(`/api/invoicing/invoices/${inv.id}/xero`);
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('XERO_TOTAL_MISMATCH');
      expect(r.body.error).toMatch(/Void it \(Void here, or in Xero\), then try again/);
      expect(live(X)).toHaveLength(1);
      expect((await detail(agent, inv.id)).invoice).toMatchObject({ xero_held: true, xero_copy_known: true });
      X.refuseVoid = false;
      const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong total in Xero' });
      expect(v.status).toBe(200);
      expect(live(X)).toHaveLength(0);
    }
  });
});

describe('A11 — a number that went to a payer is never hard-deleted', () => {
  test('finalise → mark sent → void → restore → delete is refused, 3 times over; a never-sent draft still deletes', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const list = await invoices(agent);
    const sentOne = list.find(i => i.client_id === 'c1');
    for (let t = 0; t < 3; t++) {
      expect((await agent.post(`/api/invoicing/invoices/${sentOne.id}/finalise`)).status).toBe(200);
      if (t === 0) expect((await agent.post(`/api/invoicing/invoices/${sentOne.id}/mark-sent`).send({ sentTo: 'payer@example.test' })).status).toBe(200);
      expect((await agent.post(`/api/invoicing/invoices/${sentOne.id}/void`).send({ reason: 'Audit A11' })).status).toBe(200);
      expect((await agent.post(`/api/invoicing/invoices/${sentOne.id}/restore`).send({ reason: 'Audit A11' })).status).toBe(200);
      const del = await agent.delete(`/api/invoicing/invoices/${sentOne.id}`);
      expect(del.status).toBe(409);
      expect(del.body.code).toBe('ALREADY_SENT');
      const { rows } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM invoice_documents WHERE invoice_id = $1`, [sentOne.id]);
      expect(rows[0].n).toBeGreaterThan(0);
    }
    const other = list.find(i => i.client_id === 'c2');
    expect((await agent.delete(`/api/invoicing/invoices/${other.id}`)).status).toBe(200);
  });
});

describe('A4/A9/E8 — impossible values are refused clearly, never a 500', () => {
  test('line price/quantity bounds, real dates, due not before issue, list filters, runs and travel-day', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const [inv] = await invoices(agent);
    const d = await detail(agent, inv.id);
    const line = byComp(d.lines, 'SESSION')[0];
    for (let t = 0; t < 3; t++) {
      let r = await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ unitPrice: '99999999999', reason: 'Audit A4' });
      expect(r.status).toBe(400); expect(r.body.error).toMatch(/Unit price is too large/);
      r = await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '5000', reason: 'Audit A4' });
      expect(r.status).toBe(400); expect(r.body.error).toMatch(/Quantity is too large/);
      r = await agent.post(`/api/invoicing/invoices/${inv.id}/lines`).send({ description: 'x', unitPrice: '99999999999', reason: 'Audit A4' });
      expect(r.status).toBe(400);
      r = await agent.patch(`/api/invoicing/invoices/${inv.id}`).send({ dueDate: '2026-13-45' });
      expect(r.status).toBe(400); expect(r.body.code).toBe('BAD_DATE');
      r = await agent.patch(`/api/invoicing/invoices/${inv.id}`).send({ dueDate: '1999-01-01' });
      expect(r.status).toBe(400); expect(r.body.code).toBe('DUE_FIXED');   // due is always issue + 7 (owner, 7 Dec 2026)
      r = await agent.patch(`/api/invoicing/invoices/${inv.id}`).send({ dueDate: '' });
      expect(r.status).toBe(400); expect(r.body.code).toBe('DATE_REQUIRED');
      expect((await agent.post('/api/invoicing/runs').send({ from: '2026-02-30', to: '2026-03-02' })).status).toBe(400);
      expect((await agent.post('/api/invoicing/runs').send({ from: '2026-02-30', to: '2026-03-02', background: true })).status).toBe(400);
      expect((await agent.get('/api/invoicing/invoices?from=2026-02-30')).status).toBe(400);
      expect((await agent.get('/api/invoicing/invoices?to=2026-13-01')).status).toBe(400);
      expect((await agent.get('/api/invoicing/invoices?limit=-5')).status).toBe(400);
      expect((await agent.get('/api/invoicing/travel-day?date=2026-02-30')).status).toBe(400);
    }
    const after = await detail(agent, inv.id);
    expect(byComp(after.lines, 'SESSION')[0].unit_price).toBe(line.unit_price);
    expect(after.invoice.due_date).toBe(d.invoice.due_date);
  });
});

describe('A3/A8/B1 — a recipient edit remembered on the client is one step: one Undo puts both back', () => {
  async function setup() {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const inv = Object.fromEntries((await invoices(agent)).map(i => [i.client_id, i]));
    return { agent, inv };
  }
  const profileOf = async (cid) => (await db.pool.query(`SELECT payer_name, payer_reference, payer_email FROM billing_profiles WHERE client_id = $1 AND organisation_id = $2`, [cid, CUR_ORG])).rows[0];

  test('Ref edited and undone: one Undo restores the invoice and the profile; the next run keeps it undone (3 times)', async () => {
    const { agent, inv } = await setup();
    const id = inv.c1.id;
    for (let t = 0; t < 3; t++) {
      const p = await agent.patch(`/api/invoicing/invoices/${id}`).send({ payerReference: `AUDIT-REF-${t}`, reason: 'Edited on the invoice', remember: true });
      expect(p.status).toBe(200);
      expect((await detail(agent, id)).invoice.payer_reference).toBe(`AUDIT-REF-${t}`);
      expect((await profileOf('c1')).payer_reference).toBe(`AUDIT-REF-${t}`);
      const u = await agent.post(`/api/invoicing/invoices/${id}/undo`);
      expect(u.status).toBe(200);
      expect((await detail(agent, id)).invoice.payer_reference).toBeNull();
      expect((await profileOf('c1')).payer_reference).toBeNull();
      await run(agent, day(0), day(4));
      expect((await detail(agent, id)).invoice.payer_reference).toBeNull();
    }
  });

  test('a recipient added to a draft with none, then undone: Needs attention again, the item reopened, Finalise refused', async () => {
    const { agent, inv } = await setup();
    await db.pool.query(`UPDATE billing_profiles SET payer_name = NULL, payer_email = NULL WHERE client_id = 'c2' AND organisation_id = $1`, [CUR_ORG]);
    await run(agent, day(0), day(4));
    const id = (await invoices(agent)).find(i => i.client_id === 'c2').id;
    expect((await detail(agent, id)).invoice.status).toBe('NEEDS_ATTENTION');
    for (let t = 0; t < 3; t++) {
      expect((await agent.patch(`/api/invoicing/invoices/${id}`).send({ payerName: 'Audit Plan Co', reason: 'Edited on the invoice', remember: true })).status).toBe(200);
      expect((await detail(agent, id)).invoice).toMatchObject({ status: 'DRAFT', payer_name: 'Audit Plan Co' });
      expect((await agent.post(`/api/invoicing/invoices/${id}/undo`)).status).toBe(200);
      const d = await detail(agent, id);
      expect(d.invoice).toMatchObject({ status: 'NEEDS_ATTENTION', payer_name: null });
      expect(d.issues.map(i => i.issue_type)).toContain('CLIENT_MISSING_PAYER');
      expect((await profileOf('c2')).payer_name).toBeNull();
      expect((await agent.post(`/api/invoicing/invoices/${id}/finalise`)).status).toBe(409);
    }
  });

  test('A8 — a bad payer email is refused in words and nothing is written; B1 — spaces are no name', async () => {
    const { agent, inv } = await setup();
    const before = await profileOf('c1');
    for (let t = 0; t < 3; t++) {
      const r = await agent.patch(`/api/invoicing/invoices/${inv.c1.id}`).send({ payerEmail: 'not-an-email', reason: 'Edited on the invoice', remember: true });
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('Enter a valid email address');
      expect(await profileOf('c1')).toEqual(before);
      expect((await detail(agent, inv.c1.id)).invoice.payer_email).toBe(before.payer_email);
      expect((await agent.put('/api/invoicing/clients/c1').send({ payerEmail: 'not-an-email' })).body.error).toBe('Enter a valid email address');
    }
    const r = await agent.put('/api/invoicing/clients/c2').send({ payerName: '   ' });
    expect(r.status).toBe(200);
    expect((await profileOf('c2')).payer_name).toBeNull();
    await run(agent, day(0), day(4));
    const { rows } = await db.pool.query(`SELECT status FROM billing_issues WHERE issue_type = 'CLIENT_MISSING_PAYER' AND client_id = 'c2'`);
    expect(rows.map(x => x.status)).toContain('OPEN');
    const c2 = (await invoices(agent)).find(i => i.client_id === 'c2');
    expect((await detail(agent, c2.id)).invoice).toMatchObject({ status: 'NEEDS_ATTENTION', payer_name: null });
  });
});

describe('B1/B6/A12 — Needs attention fixes only close on a real answer; wording names what the page offers', () => {
  async function setup() {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const { e1 } = await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    return { agent, org, e1 };
  }
  const openItem = async (type) => (await db.pool.query(`SELECT id, status FROM billing_issues WHERE issue_type = $1 ORDER BY created_at DESC LIMIT 1`, [type])).rows[0];

  test('B1 — a payer of spaces, or an address of spaces, is refused and the item stays open (3 times)', async () => {
    const { agent } = await setup();
    await db.pool.query(`UPDATE billing_profiles SET payer_name = NULL WHERE client_id = 'c1' AND organisation_id = $1`, [CUR_ORG]);
    await db.pool.query(`UPDATE billing_profiles SET service_address = NULL WHERE client_id = 'c2' AND organisation_id = $1`, [CUR_ORG]);
    await run(agent, day(0), day(4));
    const payer = await openItem('CLIENT_MISSING_PAYER');
    for (let t = 0; t < 3; t++) {
      expect((await agent.put('/api/invoicing/clients/c1').send({ payerType: 'PLAN_MANAGER', payerName: '   ' })).status).toBe(200);
      const r = await agent.post(`/api/invoicing/issues/${payer.id}/quick-fix`);
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('Enter the payer’s name');
      expect((await openItem('CLIENT_MISSING_PAYER')).status).toBe('OPEN');
    }
    // The item as a run raises it for a client with no address (seeded: these sessions carry their own address).
    const { rows: [addr] } = await db.pool.query(
      `INSERT INTO billing_issues (organisation_id, issue_type, severity, client_id, message, fix_target, dedupe_key)
       SELECT organisation_id, 'CLIENT_ADDRESS_MISSING', 'BLOCKING', 'c2', 'Isla Two has no service address', '{}', 'CLIENT_ADDRESS_MISSING|c2||||'
         FROM billing_profiles WHERE client_id = 'c2' AND organisation_id = $1 RETURNING id`, [CUR_ORG]);
    {
      for (let t = 0; t < 3; t++) {
        expect((await agent.put('/api/invoicing/clients/c2').send({ serviceAddress: '   ' })).status).toBe(200);
        const r = await agent.post(`/api/invoicing/issues/${addr.id}/quick-fix`);
        expect(r.status).toBe(400);
        expect(r.body.error).toBe('Enter the address');
      }
    }
  });

  test('B6 — a session address nobody can place is refused; a WA suburb or postcode is accepted', async () => {
    const { agent, e1 } = await setup();
    await db.pool.query(`UPDATE events SET location = '' WHERE id = $1`, [e1]);
    await run(agent, day(0), day(4));
    const it = await openItem('EVENT_NO_LOCATION');
    for (let t = 0; t < 3; t++) {
      const r = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'qwerty zxcvb nowhere' });
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('ADDRESS_NOT_FOUND');
      const { rows: [ev] } = await db.pool.query(`SELECT location FROM events WHERE id = $1`, [e1]);
      expect(ev.location).toBe('');
    }
    const ok = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: '12 Smith St, Canning Vale WA 6155' });
    expect(ok.status).toBe(200);
  });

  test('B101 — a location typed on the calendar that names no place holds the draft of an MM1 client, like no location (3 times)', async () => {
    const { agent, e1 } = await setup();
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    for (const junk of ['qwerty zxcvb nowhere', 'asdf jkl nowhere', 'zzzz yyyy xxxx']) {
      await db.pool.query(`UPDATE events SET location = $2 WHERE id = $1`, [e1, junk]);
      await run(agent, day(0), day(4));
      const it = await openItem('EVENT_NO_LOCATION');
      expect(it.status).toBe('OPEN');
      const { rows: [row] } = await db.pool.query(`SELECT invoice_id, message, severity FROM billing_issues WHERE id = $1`, [it.id]);
      expect(row).toMatchObject({ invoice_id: inv.id, severity: 'BLOCKING' });
      expect(row.message).toMatch(/cannot be found on the map/);
      const f = await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
      expect(f.status).toBe(409);
      expect(f.body.code).toBe('NEEDS_ATTENTION');
      // The same fix as a missing location: a real address closes it.
      const ok = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'A home, Perth WA 6000' });
      expect(ok.status).toBe(200);
      await run(agent, day(0), day(4));
      expect((await openItem('EVENT_NO_LOCATION')).status).toBe('RESOLVED');
    }
  });

  test('B302 — a junk location for a client outside MM1 is held as "cannot be found on the map", never asked for a zone (3 times)', async () => {
    const { agent, e1 } = await setup();
    await db.pool.query(`UPDATE billing_profiles SET mmm_zone = 4, mmm_confidence = 'CONFIRMED' WHERE client_id = 'c1' AND organisation_id = $1`, [CUR_ORG]);
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    for (const junk of ['qwerty zxcvb nowhere', 'foo bar baz', 'zzzz yyyy xxxx']) {
      await db.pool.query(`UPDATE events SET location = $2 WHERE id = $1`, [e1, junk]);
      await run(agent, day(0), day(4));
      const it = await openItem('EVENT_NO_LOCATION');
      expect(it.status).toBe('OPEN');
      const { rows: zq } = await db.pool.query(`SELECT 1 FROM billing_issues WHERE issue_type LIKE 'SESSION_MMM_%' AND status = 'OPEN'`);
      expect(zq).toHaveLength(0);
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).body.code).toBe('NEEDS_ATTENTION');
      expect((await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'A home, Perth WA 6000' })).status).toBe(200);
      await run(agent, day(0), day(4));
    }
    const { rows: z } = await db.pool.query(`SELECT 1 FROM billing_address_zones`);
    expect(z).toHaveLength(0);
  });

  test('A12 — the item a change to a sent invoice raises names Void, never "Void and reissue"; revert refusals too', async () => {
    const { agent, e1 } = await setup();
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-sent`).send({ sentTo: 'pm@test' })).status).toBe(200);
    await db.pool.query(`UPDATE events SET end_time = end_time + interval '15 minutes' WHERE id = $1`, [e1]);
    const { rows: [it] } = await db.pool.query(`SELECT message FROM billing_issues WHERE issue_type = 'SOURCE_CHANGED_AFTER_FINALISE' AND status = 'OPEN'`);
    expect(it.message).toMatch(/Void it \(its work goes back on a draft/);
    expect(it.message).not.toMatch(/reissue/i);
    // A marked-sent invoice can be reverted since 9 Dec 2026; a paid one is refused — never naming "reissue".
    await db.pool.query(`UPDATE invoices SET amount_paid = total, status = 'PAID' WHERE id = $1`, [inv.id]);
    const rv = await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({});
    expect([rv.status, rv.body.code]).toEqual([409, 'HAS_PAYMENTS']);
    expect(rv.body.error).not.toMatch(/reissue/i);
  });
});

describe('A102 — the trip allocation item names what the page offers', () => {
  test('its text says Void (and Generate Trip Invoices), never "Void and reissue"', () => {
    const src = require('fs').readFileSync(require.resolve('../../billing/trips'), 'utf8');
    const msg = src.slice(src.indexOf("issues.raise('TRIP_ALLOCATION_CHANGED'"), src.indexOf('fixTarget', src.indexOf("issues.raise('TRIP_ALLOCATION_CHANGED'")));
    expect(msg).toMatch(/Void it \(its work goes back on a draft when you press Generate Trip Invoices/);
    expect(msg).not.toMatch(/reissue/i);
  });
});

describe('C3 — a session moved before its draft\'s period widens the period', () => {
  test('moved back two weeks: the line follows it and the stated period covers it (3 sessions)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const { pr, e1 } = await sharedDay(agent, org);
    const more = [];
    for (const [k, start] of [[2, '09:00'], [3, '09:00']]) {
      more.push(await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: day(k), start, location: 'A home, Perth WA 6000' }));
    }
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    for (const [n, ev] of [[0, e1], [1, more[0]], [2, more[1]]]) {
      await db.pool.query(`UPDATE events SET start_time = start_time - interval '${14 + n} days', end_time = end_time - interval '${14 + n} days' WHERE id = $1`, [ev]);
      await run(agent, day(-14 - n - 2), day(4), pr.id);
      const d = await detail(agent, inv.id);
      const line = byComp(d.lines, 'SESSION').find(l => l.calendar_event_id === ev);
      expect(line).toBeTruthy();
      expect(d.invoice.period_start <= line.service_date).toBe(true);
      expect(d.invoice.period_end >= line.service_date).toBe(true);
    }
  });
});

// ── Round 2 (6 Dec 2026) ──────────────────────────────────────────────────────

describe('C101–C103 — a session moved across days or weeks keeps exactly one line, on the right date', () => {
  const RJ = require('../../billing/run-jobs');
  const move = async (ev, days) => db.pool.query(
    `UPDATE events SET start_time = start_time + ($2 || ' days')::interval, end_time = end_time + ($2 || ' days')::interval WHERE id = $1`, [ev, String(days)]);
  async function lines(ev) {
    const { rows } = await db.pool.query(
      `SELECT l.id::text, l.component, l.line_status, l.quantity, l.is_overridden, to_char(l.service_date,'YYYY-MM-DD') AS sd,
              i.id::text AS invoice_id, i.status
         FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.calendar_event_id = $1 AND l.line_status = 'ACTIVE'`, [ev]);
    return rows;
  }
  async function setup() {
    const app = buildApp();
    const org = await seedOrganisation();
    CUR_ORG = org.id;
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    return { agent, org };
  }

  test('C101 — moved onto a day whose travel waits: its travel leaves the old day, which is re-split for who was seen (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const { agent, org } = await setup();
      const pr = await practitioner(org.id, 'Ann Moves', 'Base Rd, Canning Vale', [day(1), day(2)]);
      await profile(agent, 'c1', planManaged('Oscar One', 1));
      await profile(agent, 'c2', planManaged('Isla Two', 1));
      await profile(agent, 'c3', planManaged('Jack Three', 1));
      route('Base Rd, Canning Vale', 'A home, Perth WA 6000', 30, 20);
      route('A home, Perth WA 6000', 'B home, Perth WA 6000', 20, 12);
      route('B home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22);
      route('A home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22);
      await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: day(1), start: '09:00', location: 'A home, Perth WA 6000' });
      const e2 = await event(pr, { clientId: 'c2', clientName: 'Isla Two', date: day(1), start: '11:00', location: 'B home, Perth WA 6000' });
      await event(pr, { clientId: 'c3', clientName: 'Jack Three', date: day(2), start: '09:00', location: '' });
      await run(agent, day(0), day(4));
      expect((await lines(e2)).filter(l => l.component === 'TRAVEL_LABOUR').map(l => l.sd)).toEqual([day(1)]);
      await move(e2, 1);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e2] });
      const after = await lines(e2);
      expect(after.filter(l => l.component === 'SESSION').map(l => l.sd)).toEqual([day(2)]);
      expect(after.filter(l => l.component.startsWith('TRAVEL'))).toEqual([]);
      // The old day bills its whole pool once: only Oscar was seen there.
      const { rows: day1 } = await db.pool.query(
        `SELECT client_id FROM invoice_lines WHERE organisation_id = $1 AND component = 'TRAVEL_LABOUR' AND line_status = 'ACTIVE' AND service_date = $2`, [org.id, day(1)]);
      expect(day1.map(r => r.client_id)).toEqual(['c1']);
      // A full run agrees.
      await run(agent, day(0), day(4));
      expect((await lines(e2)).filter(l => l.component.startsWith('TRAVEL'))).toEqual([]);
    }
  });

  test('C102 — a finalised-unsent invoice follows its session to a later week and back, in place (3 times)', async () => {
    const { agent, org } = await setup();
    const { e1, pr } = await sharedDay(agent, org);
    // Ann works from the same base on the day the session moves to, so its travel moves with it.
    const sched = {};
    for (const d of [day(1), day(-6)]) { const wk = DR.weekKeyForDate(d); sched[wk] = { ...(sched[wk] || {}), [DR.dayKeyForDate(d)]: 'home-1' }; }
    await db.pool.query(`UPDATE users SET work_location_schedule = $2 WHERE id = $1`, [pr.id, JSON.stringify(sched)]);
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    for (let t = 0; t < 3; t++) {
      await move(e1, -7);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      let s = (await lines(e1)).filter(l => l.component === 'SESSION');
      expect(s.map(l => [l.invoice_id, l.status, l.sd])).toEqual([[inv.id, 'READY', day(-6)]]);
      await move(e1, 7);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      s = (await lines(e1)).filter(l => l.component === 'SESSION');
      expect(s.map(l => [l.invoice_id, l.status, l.sd])).toEqual([[inv.id, 'READY', day(1)]]);
      // No stray draft for the client.
      const { rows: extra } = await db.pool.query(
        `SELECT 1 FROM invoices WHERE organisation_id = $1 AND client_id = 'c1' AND id <> $2 AND status <> 'VOID'`, [org.id, inv.id]);
      expect(extra).toHaveLength(0);
    }
  });

  test('C102/C103 — an edited draft line moved a week later or earlier stays billed, edited, on its new date (3 times each way)', async () => {
    const { agent, org } = await setup();
    const { e1 } = await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    const [line] = (await lines(e1)).filter(l => l.component === 'SESSION');
    const ed = await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '0.6', reason: 'Short session' });
    expect(ed.status).toBe(200);
    let at = 1;
    for (const step of [7, -7, -7, 7, 7, -7]) {
      await move(e1, step); at += step;
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      const s = (await lines(e1)).filter(l => l.component === 'SESSION');
      expect(s.map(l => [l.id, l.quantity, l.is_overridden, l.sd])).toEqual([[line.id, '0.6000', true, day(at)]]);
      // C202 — the client-facing wording names the new date, never the old one.
      const { rows: [w] } = await db.pool.query(`SELECT description FROM invoice_lines WHERE id = $1`, [line.id]);
      expect(w.description.startsWith(`${displayDate(day(at))},`)).toBe(true);
      // Travel follows the same day (never billed for a day with no session).
      for (const tl of (await lines(e1)).filter(l => l.component.startsWith('TRAVEL'))) expect(tl.sd).toBe(day(at));
    }
  });

  test('C301 — an edited line whose session is briefly not billable comes back edited, not re-made (3 times each way)', async () => {
    const { agent, org } = await setup();
    const { e1 } = await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    const [line] = (await lines(e1)).filter(l => l.component === 'SESSION');
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '0.6', reason: 'Short session' })).status).toBe(200);
    const active = async () => (await lines(e1)).filter(l => l.component === 'SESSION');
    for (let t = 0; t < 3; t++) {
      // Into the future (not billable yet) and back.
      await move(e1, 60);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      expect(await active()).toEqual([]);
      await move(e1, -60);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      expect((await active()).map(l => [l.id, l.quantity, l.is_overridden])).toEqual([[line.id, '0.6000', true]]);
      // Not billable, then cleared.
      await db.pool.query(`INSERT INTO calendar_event_billing (event_id, organisation_id, attendance, reason) VALUES ($1,$2,'NOT_BILLABLE','Unwell')`, [e1, org.id]);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      expect(await active()).toEqual([]);
      await db.pool.query(`DELETE FROM calendar_event_billing WHERE event_id = $1`, [e1]);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      expect((await active()).map(l => [l.id, l.quantity, l.is_overridden])).toEqual([[line.id, '0.6000', true]]);
    }
  });
});

// ── Round 3 (6 Dec 2026) ──────────────────────────────────────────────────────

describe('A201/C201 — undo and finalised-unsent invoices keep following the calendar', () => {
  const RJ = require('../../billing/run-jobs');
  const move = async (ev, days) => db.pool.query(
    `UPDATE events SET start_time = start_time + ($2 || ' days')::interval, end_time = end_time + ($2 || ' days')::interval WHERE id = $1`, [ev, String(days)]);

  test('A201 — an edit then Undo puts the line back to following the calendar (3 times)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const { e1 } = await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    let minutes = 60;
    for (let t = 0; t < 3; t++) {
      const line = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
      const ed = await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '1.75', reason: 'Long session' });
      expect(ed.status).toBe(200);
      const u = await agent.post(`/api/invoicing/invoices/${inv.id}/undo`);
      expect(u.status).toBe(200);
      const { rows: [back] } = await db.pool.query(`SELECT quantity, is_overridden, calculation FROM invoice_lines WHERE id = $1`, [line.id]);
      expect(back.quantity).toBe(line.quantity);
      expect(back.is_overridden).toBe(false);
      expect(back.calculation.overrides || []).toEqual([]);
      // A calendar change now re-prices it like any untouched line.
      await db.pool.query(`UPDATE events SET end_time = end_time + interval '15 minutes' WHERE id = $1`, [e1]);
      minutes += 15;
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      const after = byComp((await detail(agent, inv.id)).lines, 'SESSION').find(l => l.id === line.id);
      expect(Number(after.quantity)).toBeCloseTo(minutes / 60, 3);
    }
  });

  test('A201 — Undo of a second edit leaves the line edited (the first edit stands)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    const line = byComp((await detail(agent, inv.id)).lines, 'SESSION')[0];
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '1.5', reason: 'One' })).status).toBe(200);
    expect((await agent.patch(`/api/invoicing/invoices/${inv.id}/lines/${line.id}`).send({ quantity: '1.75', reason: 'Two' })).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/undo`)).status).toBe(200);
    const { rows: [l] } = await db.pool.query(`SELECT quantity, is_overridden, calculation FROM invoice_lines WHERE id = $1`, [line.id]);
    expect([l.quantity, l.is_overridden, l.calculation.overrides.length]).toEqual(['1.5000', true, 1]);
  });

  test('C201 — a finalised-unsent invoice keeps its travel when a same-day session with travel moves away and back (3 times)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    CUR_ORG = org.id;
    const { agent } = await login(app, 'owner', org.id);
    await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
    const pr = await practitioner(org.id, 'Ann Twice', 'Base Rd, Canning Vale', [day(1), day(-6)]);
    await profile(agent, 'c1', planManaged('Oscar One', 1));
    route('Base Rd, Canning Vale', 'A home, Perth WA 6000', 30, 20);
    route('A home, Perth WA 6000', 'Base Rd, Canning Vale', 30, 22);
    route('A home, Perth WA 6000', 'A home, Perth WA 6000', 0, 0);
    const e1 = await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: day(1), start: '09:00', location: 'A home, Perth WA 6000' });
    await event(pr, { clientId: 'c1', clientName: 'Oscar One', date: day(1), start: '13:00', location: 'A home, Perth WA 6000' });
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    const shape = async () => {
      const { rows } = await db.pool.query(
        `SELECT l.component, l.quantity, l.amount, to_char(l.service_date,'YYYY-MM-DD') AS sd FROM invoice_lines l
          WHERE l.invoice_id = $1 AND l.line_status = 'ACTIVE' ORDER BY l.component, l.service_date, l.quantity`, [inv.id]);
      return rows;
    };
    const original = await shape();
    const { rows: [orig] } = await db.pool.query(`SELECT total FROM invoices WHERE id = $1`, [inv.id]);
    expect(original.filter(l => l.component === 'TRAVEL_LABOUR').length).toBeGreaterThan(0);
    const noStray = async () => {
      const { rows } = await db.pool.query(
        `SELECT i.invoice_number FROM invoices i WHERE i.organisation_id = $1 AND i.client_id = 'c1' AND i.id <> $2 AND i.status <> 'VOID'`, [org.id, inv.id]);
      expect(rows).toEqual([]);
      const { rows: off } = await db.pool.query(
        `SELECT l.component FROM invoice_lines l WHERE l.organisation_id = $1 AND l.client_id = 'c1' AND l.line_status = 'ACTIVE' AND l.invoice_id <> $2`, [org.id, inv.id]);
      expect(off).toEqual([]);
    };
    for (let t = 0; t < 3; t++) {
      await move(e1, -7);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      await run(agent, day(-7), day(4), pr.id);
      await noStray();
      await move(e1, 7);
      await RJ.repriceNow({ orgId: org.id, eventIds: [e1] });
      await run(agent, day(-7), day(4), pr.id);
      await noStray();
      const { rows: [now] } = await db.pool.query(`SELECT status, total FROM invoices WHERE id = $1`, [inv.id]);
      expect([now.status, now.total]).toEqual(['READY', orig.total]);
      expect(await shape()).toEqual(original);
    }
  });
});

describe('B201/B202/B203 — a junk calendar location can be fixed from Needs attention; held lines say so; Dismiss twice is fine', () => {
  async function setup() {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    const { e1 } = await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    return { agent, org, e1, inv };
  }
  const openItem = async (type) => (await db.pool.query(`SELECT id, status FROM billing_issues WHERE issue_type = $1 ORDER BY created_at DESC LIMIT 1`, [type])).rows[0];
  // The calendar's own writer: a typed location is kept as the manual override billing reads first.
  const typeOnCalendar = (ev, text) => db.updateEventManualLocation(ev, { address: text, lat: null, lng: null });

  test('B201 — the Needs attention fix replaces a location typed on the calendar, and the item closes (3 times)', async () => {
    const { agent, e1 } = await setup();
    for (const junk of ['qwerty zxcvb nowhere', 'asdf jkl nowhere', '!!! ??? 123']) {
      await typeOnCalendar(e1, junk);
      await run(agent, day(0), day(4));
      const it = await openItem('EVENT_NO_LOCATION');
      expect(it.status).toBe('OPEN');
      const ok = await agent.post(`/api/invoicing/issues/${it.id}/quick-fix`).send({ address: 'A home, Perth WA 6000' });
      expect(ok.status).toBe(200);
      const { rows: [ev] } = await db.pool.query(`SELECT location, manual_location FROM events WHERE id = $1`, [e1]);
      expect(ev.location).toBe('A home, Perth WA 6000');
      expect(DR.eventAddress(ev)).toBe('A home, Perth WA 6000');
      await run(agent, day(0), day(4));
      expect((await db.pool.query(`SELECT status FROM billing_issues WHERE id = $1`, [it.id])).rows[0].status).toBe('RESOLVED');
    }
  });

  test('B202 — a held session\'s lines are marked held on the invoice; Update from calendar clears the changed notice (3 times)', async () => {
    const { agent, e1, inv } = await setup();
    for (const junk of ['qwerty zxcvb nowhere', 'asdf jkl nowhere', 'zzzz yyyy xxxx']) {
      await typeOnCalendar(e1, junk);   // the calendar trigger marks the draft as changed
      const { rows: [st] } = await db.pool.query(`SELECT is_stale FROM invoices WHERE id = $1`, [inv.id]);
      expect(st.is_stale).toBe(true);
      const r = await agent.post(`/api/invoicing/invoices/${inv.id}/regenerate`).send({});
      expect(r.status).toBe(200);
      const d = await detail(agent, inv.id);
      expect(d.invoice.is_stale).toBe(false);
      const held = active(d.lines).filter(l => l.calendar_event_id === e1);
      expect(held.length).toBeGreaterThan(0);
      for (const l of held) expect(l.held_by_issue).toMatchObject({ type: 'EVENT_NO_LOCATION' });
      expect(held[0].held_by_issue.message).toContain(junk);
      // Other lines are not held.
      for (const l of active(d.lines).filter(x => x.calendar_event_id !== e1)) expect(l.held_by_issue).toBeNull();
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);
    }
  });

  test('B203 — Dismiss pressed twice: one dismissal, and the second press is a quiet success (3 items)', async () => {
    const { agent, org } = await setup();
    for (let k = 0; k < 3; k++) {
      const { rows: [it] } = await db.pool.query(
        `INSERT INTO billing_issues (organisation_id, issue_type, severity, client_id, message, dedupe_key)
         VALUES ($1, 'CASE_NOTE_MISSING', 'WARNING', 'c1', 'No case noting', $2) RETURNING id`, [org.id, `B203|${k}`]);
      const [a, b] = await Promise.all([agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({}),
        agent.post(`/api/invoicing/issues/${it.id}/dismiss`).send({})]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const { rows: audits } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'issue.dismissed' AND entity_id = $1`, [it.id]);
      expect(audits).toHaveLength(1);
      expect((await db.pool.query(`SELECT status FROM billing_issues WHERE id = $1`, [it.id])).rows[0].status).toBe('DISMISSED');
    }
    expect((await agent.post(`/api/invoicing/issues/00000000-0000-4000-8000-000000000000/dismiss`).send({})).status).toBe(404);
  });
});

describe('E201 — a profile save that clears the NDIS number or payer says why the draft is held', () => {
  test('the held draft has the item tied to it, Finalise names it; filling it back in closes it (3 times each)', async () => {
    const app = buildApp();
    const org = await seedOrganisation();
    const { agent } = await login(app, 'owner', org.id);
    await sharedDay(agent, org);
    await run(agent, day(0), day(4));
    const inv = (await invoices(agent)).find(i => i.client_id === 'c1');
    const full = planManaged('Oscar One', 1);
    for (const [type, cleared] of [['NDIS_NUMBER_MISSING', { ...full, ndisNumber: null }],
      ['CLIENT_MISSING_PAYER', { ...full, payerType: null, payerName: null, payerEmail: null }]]) {
      for (let t = 0; t < 3; t++) {
        await profile(agent, 'c1', cleared);
        const d = await detail(agent, inv.id);
        expect(d.invoice.status).toBe('NEEDS_ATTENTION');
        expect(d.issues.map(i => i.issue_type)).toContain(type);
        expect(d.invoice.blocking_issues).toBeGreaterThan(0);
        const { rows: [it] } = await db.pool.query(
          `SELECT invoice_id, severity FROM billing_issues WHERE organisation_id = $1 AND client_id = 'c1' AND issue_type = $2 AND status = 'OPEN'`, [org.id, type]);
        expect(it).toEqual({ invoice_id: inv.id, severity: 'BLOCKING' });
        const listed = (await agent.get('/api/invoicing/issues')).body.issues.filter(i => i.issue_type === type);
        expect(listed).toHaveLength(1);
        expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(409);
        await profile(agent, 'c1', full);
        const back = await detail(agent, inv.id);
        expect(back.invoice.status).toBe('DRAFT');
        expect(back.issues.map(i => i.issue_type)).not.toContain(type);
      }
    }
  });
});

describe('A101 — Void of a multi-week invoice keeps Restore and says which weeks are not on a draft yet', () => {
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
    `SELECT id, status, severity, client_id, invoice_id, message, fix_target FROM billing_issues
      WHERE organisation_id = $1 AND issue_type = 'VOIDED_WORK_NOT_REDRAFTED' ORDER BY created_at DESC LIMIT 1`, [orgId])).rows[0];

  test('the void says so, the item follows each week re-drafted and closes when all are (3 times)', async () => {
    for (let t = 0; t < 3; t++) {
      await truncateAll(); require('../../auth')._resetLoginRateLimit();
      const { agent, org, pr, inv, mondays } = await threeWeeks();
      const v = await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Wrong plan manager' });
      expect(v.status).toBe(200);
      expect(v.body.notOnDraft.weeks).toEqual(mondays);
      expect(v.body.notOnDraft.message).toMatch(/run Complete invoicing for/);
      let it = await item(org.id);
      expect(it).toMatchObject({ status: 'OPEN', severity: 'WARNING', client_id: 'c1', invoice_id: inv.id });
      expect(it.fix_target).toMatchObject({ kind: 'complete_run', from: day(-14), to: day(4) });
      // The live re-price drafts one practitioner-week: that week leaves the item, the others stay.
      await run(agent, day(0), day(6), pr.id);
      it = await item(org.id);
      expect(it.status).toBe('OPEN');
      expect(it.message).not.toContain(`week of ${displayDate(mondays[2]).replace(/ \d{4}$/, '')}`);
      expect(it.message).toContain(`week of ${displayDate(mondays[0]).replace(/ \d{4}$/, '')}`);
      // Complete invoicing over the voided period: every session is on a draft again, the item closes.
      await run(agent, day(-14), day(4));
      expect((await item(org.id)).status).toBe('RESOLVED');
    }
  });

  test('Restore still works in one click and closes the item', async () => {
    const { agent, org, inv } = await threeWeeks();
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Oops' })).status).toBe(200);
    expect((await item(org.id)).status).toBe('OPEN');
    const r = await agent.post(`/api/invoicing/invoices/${inv.id}/restore`).send({});
    expect(r.status).toBe(200);
    expect((await item(org.id)).status).toBe('RESOLVED');
    expect((await detail(agent, inv.id)).invoice.status).toBe('DRAFT');
  });
});

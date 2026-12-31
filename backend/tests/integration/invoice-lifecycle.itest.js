'use strict';

/**
 * Invoice lifecycle (migration 098): revert, email with view link, SMS behind
 * its flag, bulk-send candidates, manual payment overrides vs Xero precedence,
 * calendar billing status. Email, SMS and Xero are fakes; nothing leaves the process.
 * Setup helpers mirror invoicing.itest.js.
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
  app.use('/', require('../../event-billing-status-routes'));
  return app;
}

// The calendar icon's status for one event (the range endpoint the calendar uses).
async function iconStatus(agent, eventId) {
  const r = await agent.get(`/api/invoicing/event-billing-status?from=${day(0)}&to=${day(6)}`);
  expect(r.status).toBe(200);
  return (r.body.events.find(e => e.eventId === eventId) || { status: 'none' });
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


const Delivery = require('../../billing/invoice-delivery');
const XP = require('../../billing/xero-invoice-push');

async function oneDraft({ email = 'alpha@pm.test' } = {}) {
  const app = buildApp();
  const org = await seedOrganisation();
  const { agent, user } = await login(app, 'owner', org.id);
  await agent.put('/api/invoicing/settings').send({ abn: '49699791958', xeroSalesAccountCode: '200' });
  const pr = await practitioner(org.id, 'Life P', 'Base, Perth WA 6000', [day(0)]);
  await profile(agent, 'L1', { ...planManaged('Life Client', 1, 'Alpha PM'), payerEmail: email });
  const eventId = await event(pr, { clientId: 'L1', clientName: 'Life Client', date: day(0), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
  await run(agent, day(0), day(0));
  const [inv] = await invoices(agent);
  return { app, org, agent, user, inv, eventId };
}
const audits = async (id) => (await db.pool.query(`SELECT action, reason FROM billing_audit_events WHERE invoice_id = $1 ORDER BY created_at`, [id])).rows;

beforeEach(() => { MAIL.sent.length = 0; MAIL.fail = false; MAIL.configured = true; });

describe('migration 098 schema', () => {
  test('new columns and the view-link table exist with their checks', async () => {
    const { rows } = await db.pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'invoices'
      AND column_name IN ('sent_via','sms_status','sms_sent_at','payment_override','payment_override_xero_paid')`);
    expect(rows).toHaveLength(5);
    const { rows: t } = await db.pool.query(`SELECT to_regclass('invoice_view_links') AS t`);
    expect(t[0].t).toBe('invoice_view_links');
  });
});

describe('guards', () => {
  test('therapist and admin get 403 on every new route; unauthenticated 401', async () => {
    const { app, org, inv, eventId } = await oneDraft();
    const routes = [
      ['post', `/api/invoicing/invoices/${inv.id}/revert`], ['get', `/api/invoicing/invoices/${inv.id}/email-draft`],
      ['post', `/api/invoicing/invoices/${inv.id}/sms`], ['post', `/api/invoicing/invoices/${inv.id}/mark-paid`],
      ['post', `/api/invoicing/invoices/${inv.id}/cancel-payment`], ['get', '/api/invoicing/bulk-send/candidates'],
      ['get', `/api/invoicing/event-billing-status?from=${day(0)}&to=${day(6)}`],
    ];
    for (const role of ['therapist', 'admin']) {
      const { agent } = await login(app, role, org.id);
      for (const [m, u] of routes) expect((await agent[m](u).send({})).status).toBe(403);
    }
    for (const [m, u] of routes) expect((await request(app)[m](u)).status).toBe(401);
  });
});

describe('finalise ↔ revert, email with its PDF, exactly once', () => {
  test('revert returns to draft before sending; refused after; email carries the PDF and no link; an older link still serves the PDF', async () => {
    const { app, org, agent, inv, eventId } = await oneDraft();
    expect(await iconStatus(agent, eventId)).toEqual({ eventId, status: 'draft', invoiceNumber: inv.invoice_number });

    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);
    expect((await iconStatus(agent, eventId)).status).toBe('finalised');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body).toEqual({ status: 'DRAFT', wasSent: false });
    expect((await detail(agent, inv.id)).invoice.status).toBe('DRAFT');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`)).status).toBe(200);   // a second final PDF is allowed

    const cand = await agent.get('/api/invoicing/bulk-send/candidates');
    expect(cand.body.invoices.map(i => i.id)).toEqual([inv.id]);

    const draft = (await agent.get(`/api/invoicing/invoices/${inv.id}/email-draft`)).body;
    expect(draft.body).toMatch(/^Hi Alpha PM,/);
    expect(draft.body).toMatch(/attached as a PDF/);
    expect(draft.sms).toEqual({ enabled: false, available: false });

    const r = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ to: 'pm@pm.test', subject: 'Your invoice', body: draft.body + '\n\nView your invoice online at {link}' });   // as an old open page would send
    expect(r.body).toMatchObject({ sent: true, to: 'pm@pm.test' });
    expect(MAIL.sent).toHaveLength(1);
    const m = MAIL.sent[0];
    expect(m.subject).toBe('Your invoice');
    expect(m.attachments[0].contentType).toBe('application/pdf');
    // The PDF only: no web link, and never the portal's address (owner, 31 Dec 2026).
    const base = require('../../email').getBaseUrl();
    for (const part of [m.text, m.html]) {
      expect(part).not.toMatch(/invoice\/view|\{link\}|online|azurewebsites/); expect(part).not.toContain(base);
      expect(part).toMatch(/attached as a PDF/);
      expect(part.match(/Opal Therapy Pty Ltd/g)).toHaveLength(1);
      expect(part.match(/regards/gi)).toHaveLength(1);
    }
    // The PDF is the only attachment, and the message has no pictures.
    expect(m.attachments).toHaveLength(1);
    expect(m.html).not.toMatch(/<img|cid:/);

    // Links in emails sent before that keep working.
    const old = await Delivery.createViewLink(db.pool, { orgId: org.id, userId: null, invoiceId: inv.id });
    const link = [null, old.token];
    const view = await request(app).get(`/invoice/view/${link[1]}`);
    expect(view.status).toBe(200);
    expect(view.headers['content-type']).toMatch(/pdf/);
    expect((await request(app).get('/invoice/view/' + 'x'.repeat(43))).status).toBe(404);

    const d = (await detail(agent, inv.id)).invoice;
    expect(d).toMatchObject({ status: 'SENT', sent_status: 'SENT', sent_via: 'email', sent_to: 'pm@pm.test' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).body.code).toBe('ALREADY_SENT');
    expect((await agent.get('/api/invoicing/bulk-send/candidates')).body.invoices).toHaveLength(0);
    expect((await iconStatus(agent, eventId)).status).toBe('sent');
    expect((await audits(inv.id)).map(a => a.action)).toEqual(expect.arrayContaining(['invoice.finalised', 'invoice.reverted_to_draft', 'invoice.sent']));
    // Once emailed it is never reverted (31 Dec 2026), covered in full below.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body.code).toBe('EMAILED');
  });
});

describe('SMS', () => {
  afterEach(() => { delete process.env.INVOICE_SMS_ENABLED; Delivery.setSmsProvider(null); });
  test('off by default; with flag + provider it sends once and greys email', async () => {
    const { agent, inv } = await oneDraft();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/sms`).send({ to: '0400 000 000' })).body.code).toBe('SMS_DISABLED');
    process.env.INVOICE_SMS_ENABLED = 'true';
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/sms`).send({ to: '0400 000 000' })).body.code).toBe('SMS_NOT_CONFIGURED');
    const sent = [];
    Delivery.setSmsProvider({ send: async (m) => { sent.push(m); } });
    const [a, b] = await Promise.all([
      agent.post(`/api/invoicing/invoices/${inv.id}/sms`).send({ to: '0400 000 000' }),
      agent.post(`/api/invoicing/invoices/${inv.id}/sms`).send({ to: '0400 000 000' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/\/invoice\/view\//);
    const d = (await detail(agent, inv.id)).invoice;
    expect(d).toMatchObject({ status: 'SENT', sms_status: 'SENT', sent_via: 'sms' });
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).body.code).toBe('ALREADY_SENT');
  });
});

describe('manual payment overrides', () => {
  test('not in Xero: mark paid records a payment; cancel reverses it; reason required; audited', async () => {
    const { agent, inv, eventId } = await oneDraft();
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-paid`).send({ reason: 'remittance' })).body.code).toBe('INVALID_STATE');
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({});
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-paid`).send({})).body.code).toBe('REASON_REQUIRED');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-paid`).send({ reason: 'PM remittance 3 Dec' })).body).toMatchObject({ status: 'PAID', override: false });
    let d = await detail(agent, inv.id);
    expect(d.invoice.status).toBe('PAID');
    expect(d.payments).toHaveLength(1);
    expect((await iconStatus(agent, eventId)).status).toBe('paid');
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/cancel-payment`).send({ reason: 'bounced' })).body).toMatchObject({ status: 'SENT' });
    d = await detail(agent, inv.id);
    expect(d.invoice).toMatchObject({ status: 'SENT', amount_paid: '0.00' });
    expect(d.payments[0].reversed_at).toBeTruthy();
    const acts = (await audits(inv.id)).map(a => a.action);
    expect(acts).toEqual(expect.arrayContaining(['invoice.marked_paid', 'invoice.payment_cancelled']));
  });

  test('in Xero: override stands until Xero reports something new, then Xero wins with an audit event', async () => {
    const ENV = { w: process.env.ENABLE_XERO_WRITE, p: process.env.ENABLE_XERO_INVOICE_PUSH };
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    const X = { invoices: [] };
    XP.setClient({
      tenant: async () => 'tenant-1',
      findInvoiceByNumber: async (_o, n) => X.invoices.filter(i => i.InvoiceNumber === n),
      getInvoices: async (_o, ids) => X.invoices.filter(i => ids.includes(i.InvoiceID)),
      findContacts: async (_o, name) => (name === 'Alpha PM' ? [{ ContactID: 'c-alpha', Name: 'Alpha PM', ContactStatus: 'ACTIVE' }] : []),
      createContact: async () => { throw new Error('no'); },
      createInvoice: async (_o, p) => {
        const total = p.LineItems.reduce((a, l) => a + Math.round(l.LineAmount * 100), 0) / 100;
        const inv = { InvoiceID: 'x-' + (X.invoices.length + 1), InvoiceNumber: p.InvoiceNumber, Status: p.Status, Total: total.toFixed(2), AmountPaid: 0 };
        X.invoices.push(inv); return inv;
      },
      voidInvoice: async () => null,
    });
    try {
      const { agent, inv } = await oneDraft();
      expect((await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] })).body.sent).toBe(1);
      await agent.post('/api/invoicing/xero/sync-payments');
      // Emailed (and in Xero): not reverted, and it says why (31 Dec 2026).
      const rx = await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({});
      expect([rx.status, rx.body.code]).toEqual([409, 'EMAILED']);
      expect(rx.body.error).toMatch(/Void it, then press Restore/);
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-paid`).send({ reason: 'paid by cheque' })).body).toMatchObject({ status: 'PAID', override: true });
      await agent.post('/api/invoicing/xero/sync-payments');                 // Xero still says 0 → override stands
      expect((await detail(agent, inv.id)).invoice).toMatchObject({ status: 'PAID', payment_override: 'PAID' });
      X.invoices[0].AmountPaid = 50;                                          // new information in Xero
      await agent.post('/api/invoicing/xero/sync-payments');
      expect((await detail(agent, inv.id)).invoice).toMatchObject({ status: 'PART_PAID', amount_paid: '50.00', payment_override: null });
      expect((await audits(inv.id)).map(a => a.action)).toContain('invoice.payment_override_superseded_by_xero');
    } finally {
      XP.setClient(null);
      if (ENV.w === undefined) delete process.env.ENABLE_XERO_WRITE; else process.env.ENABLE_XERO_WRITE = ENV.w;
      if (ENV.p === undefined) delete process.env.ENABLE_XERO_INVOICE_PUSH; else process.env.ENABLE_XERO_INVOICE_PUSH = ENV.p;
    }
  });
});

// ── Bulk actions + revert after email (9 Dec 2026) ─────────────────────────

async function threeDrafts() {
  const app = buildApp();
  const org = await seedOrganisation();
  const { agent, user } = await login(app, 'owner', org.id);
  await agent.put('/api/invoicing/settings').send({ abn: '49699791958' });
  const pr = await practitioner(org.id, 'Bulk P', 'Base, Perth WA 6000', [day(0), day(1), day(2)]);
  const ids = {};
  for (const [k, n, d] of [['B1', 'Bulk One', 0], ['B2', 'Bulk Two', 1], ['B3', 'Bulk Three', 2]]) {
    await profile(agent, k, planManaged(n, 1, `PM ${k}`));
    await event(pr, { clientId: k, clientName: n, date: day(d), start: '09:00', minutes: 50, location: 'Base, Perth WA 6000' });
  }
  await run(agent, day(0), day(2));
  for (const i of await invoices(agent)) ids[i.client_id] = i;
  return { app, org, agent, user, ids };
}
const statusOf = async id => ((await db.pool.query(`SELECT status FROM invoices WHERE id = $1`, [id])).rows[0] || {}).status;

describe('bulk Finalise / Delete / Void on the invoice list', () => {
  test('guard: therapist and admin get 403; unauthenticated 401; nothing changes', async () => {
    const { app, org, ids } = await threeDrafts();
    const body = { action: 'finalise', ids: [ids.B1.id] };
    for (const role of ['therapist', 'admin']) {
      const { agent } = await login(app, role, org.id);
      expect((await agent.post('/api/invoicing/invoices/bulk').send(body)).status).toBe(403);
      expect((await agent.post('/api/invoicing/invoices/bulk').send({ ...body, action: 'delete' })).status).toBe(403);
    }
    expect((await request(app).post('/api/invoicing/invoices/bulk').send(body)).status).toBe(401);
    expect(await statusOf(ids.B1.id)).toBe('DRAFT');
  });

  test('another organisation\'s invoice is "not found", never touched', async () => {
    const { ids } = await threeDrafts();
    const other = buildApp();
    const org2 = await seedOrganisation();
    const { agent: a2 } = await login(other, 'owner', org2.id);
    const r = await a2.post('/api/invoicing/invoices/bulk').send({ action: 'delete', ids: [ids.B1.id] });
    expect(r.body).toMatchObject({ done: 0, failed: 1, results: [{ id: ids.B1.id, ok: false, code: 'NOT_FOUND' }] });
    expect(await statusOf(ids.B1.id)).toBe('DRAFT');
  });

  test('refuses a bad request: unknown action, no ids, a malformed id, too many, void without a reason', async () => {
    const { agent, ids } = await threeDrafts();
    const post = b => agent.post('/api/invoicing/invoices/bulk').send(b);
    expect((await post({ action: 'pay', ids: [ids.B1.id] })).body.code).toBe('BAD_ACTION');
    expect((await post({ action: 'constructor', ids: [ids.B1.id] })).status).toBe(400);
    expect((await post({ action: 'finalise', ids: [] })).status).toBe(400);
    expect((await post({ action: 'finalise', ids: ['not-a-uuid'] })).status).toBe(400);
    const many = Array.from({ length: 101 }, (_, k) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`);
    expect((await post({ action: 'finalise', ids: many })).body.code).toBe('TOO_MANY');
    expect((await post({ action: 'void', ids: [ids.B1.id] })).body.code).toBe('REASON_REQUIRED');
    expect((await post({ action: 'void', ids: [ids.B1.id], reason: '   ' })).body.code).toBe('REASON_REQUIRED');
  });

  test('each invoice is judged by its own button\'s rules and reported; refusals leave the others alone', async () => {
    const { agent, ids } = await threeDrafts();
    const bulk = b => agent.post('/api/invoicing/invoices/bulk').send(b);
    // Finalise two drafts.
    const f = await bulk({ action: 'finalise', ids: [ids.B1.id, ids.B2.id] });
    expect(f.status).toBe(200);
    expect(f.body).toMatchObject({ action: 'finalise', done: 2, failed: 0 });
    expect(f.body.results.map(r => [r.number, r.ok, r.status])).toEqual([[ids.B1.invoice_number, true, 'READY'], [ids.B2.invoice_number, true, 'READY']]);
    for (const id of [ids.B1.id, ids.B2.id]) {
      expect(await statusOf(id)).toBe('READY');
      const { rows } = await db.pool.query(`SELECT 1 FROM invoice_documents WHERE invoice_id = $1 AND is_final`, [id]);
      expect(rows).toHaveLength(1);
    }
    // Finalising a finalised invoice again is refused, as its own button would be.
    const again = await bulk({ action: 'finalise', ids: [ids.B1.id] });
    expect(again.body.results[0]).toMatchObject({ ok: false, code: 'INVOICE_LOCKED' });
    // Delete: the finalised one is refused (Void it instead), the draft goes.
    const d = await bulk({ action: 'delete', ids: [ids.B1.id, ids.B3.id] });
    expect(d.body).toMatchObject({ done: 1, failed: 1 });
    expect(d.body.results.find(r => r.id === ids.B1.id)).toMatchObject({ ok: false, code: 'INVOICE_LOCKED' });
    expect(d.body.results.find(r => r.id === ids.B3.id)).toMatchObject({ ok: true, status: 'DELETED' });
    expect(await statusOf(ids.B1.id)).toBe('READY');
    expect(await statusOf(ids.B3.id)).toBeUndefined();
    // Void both finalised ones with one reason; each is audited with it.
    const v = await bulk({ action: 'void', ids: [ids.B1.id, ids.B2.id], reason: 'Wrong week' });
    expect(v.body).toMatchObject({ done: 2, failed: 0 });
    expect(await statusOf(ids.B1.id)).toBe('VOID');
    expect(await statusOf(ids.B2.id)).toBe('VOID');
    const { rows: va } = await db.pool.query(
      `SELECT invoice_id, reason FROM billing_audit_events WHERE action = 'invoice.voided' AND invoice_id = ANY($1::uuid[])`, [[ids.B1.id, ids.B2.id]]);
    expect(va.map(a => a.reason).sort()).toEqual(['Wrong week', 'Wrong week']);
    // Voiding a void invoice again is refused, per invoice.
    expect((await bulk({ action: 'void', ids: [ids.B1.id], reason: 'Again' })).body.results[0]).toMatchObject({ ok: false });
    const { rows: da } = await db.pool.query(`SELECT 1 FROM billing_audit_events WHERE action = 'invoice.draft_deleted' AND invoice_id = $1`, [ids.B3.id]);
    expect(da).toHaveLength(1);
  });

  test('the list says which drafts were ever sent (bulk Delete is not offered for them)', async () => {
    const { agent, ids } = await threeDrafts();
    await agent.post(`/api/invoicing/invoices/${ids.B1.id}/finalise`);
    await agent.post(`/api/invoicing/invoices/${ids.B1.id}/mark-sent`).send({ sentTo: 'pm@test' });
    expect((await agent.post(`/api/invoicing/invoices/${ids.B1.id}/revert`).send({})).status).toBe(200);
    const list = await invoices(agent);
    expect(list.find(i => i.id === ids.B1.id)).toMatchObject({ status: 'DRAFT', ever_sent: true });
    expect(list.find(i => i.id === ids.B2.id)).toMatchObject({ ever_sent: false });
    const d = await agent.post('/api/invoicing/invoices/bulk').send({ action: 'delete', ids: [ids.B1.id] });
    expect(d.body.results[0]).toMatchObject({ ok: false, code: 'ALREADY_SENT' });
  });
});

describe('once emailed, Void is the only way back to a draft (owner, 31 Dec 2026)', () => {
  test('Revert is refused; void and restore gives a draft with a new number that can be corrected and sent; the old link is dead', async () => {
    const { app, org, agent, inv } = await oneDraft();
    const url = `/api/invoicing/invoices/${inv.id}`;
    expect((await agent.post(`${url}/finalise`)).status).toBe(200);
    expect((await agent.post(`${url}/email`).send({})).body.sent).toBe(true);
    const oldLink = (await Delivery.createViewLink(db.pool, { orgId: org.id, userId: null, invoiceId: inv.id })).token;   // from an email sent before 31 Dec 2026

    const rv = await agent.post(`${url}/revert`).send({ reason: 'Change it' });
    expect([rv.status, rv.body.code]).toEqual([409, 'EMAILED']);
    expect(rv.body.error).toMatch(/use Email again/); expect(rv.body.error).toMatch(/Void it, then press Restore/);
    expect((await detail(agent, inv.id)).invoice).toMatchObject({ status: 'SENT', sent_status: 'SENT', invoice_number: inv.invoice_number });
    expect((await request(app).get(`/invoice/view/${oldLink}`)).status).toBe(200);

    expect((await agent.post(`${url}/void`).send({ reason: 'Wrong length' })).status).toBe(200);
    const rs = await agent.post(`${url}/restore`).send({});
    expect(rs.body.status).toBe('DRAFT');
    expect(rs.body.invoiceNumber).not.toBe(inv.invoice_number);
    expect((await request(app).get(`/invoice/view/${oldLink}`)).status).toBe(404);
    expect((await agent.delete(url)).body.code).toBe('ALREADY_SENT');   // work that went out is never deleted
    const { rows: [audit] } = await db.pool.query(
      `SELECT before_state, after_state FROM billing_audit_events WHERE invoice_id = $1 AND action = 'invoice.restored'`, [inv.id]);
    expect([audit.before_state.invoiceNumber, audit.after_state.invoiceNumber]).toEqual([inv.invoice_number, rs.body.invoiceNumber]);

    // The new number has never gone out, so before it is emailed it can still be reverted.
    expect((await agent.patch(url).send({ payerEmail: 'new@pm.test', reason: 'Correct it' })).status).toBe(200);
    expect((await agent.post(`${url}/finalise`)).status).toBe(200);
    expect((await agent.post(`${url}/revert`).send({})).body.status).toBe('DRAFT');
    expect((await agent.post(`${url}/finalise`)).status).toBe(200);
    expect((await agent.post(`${url}/email`).send({})).body).toMatchObject({ sent: true, to: 'new@pm.test' });
    expect((await agent.post(`${url}/revert`).send({})).body.code).toBe('EMAILED');
    expect((await detail(agent, inv.id)).invoice.invoice_number).toBe(rs.body.invoiceNumber);
  });

  test('an email that failed is not an email sent: it can still be reverted, and keeps its number', async () => {
    const { agent, inv } = await oneDraft();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    MAIL.fail = true;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({})).status).toBeGreaterThanOrEqual(400);
    MAIL.fail = false;
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body.status).toBe('DRAFT');
    expect((await detail(agent, inv.id)).invoice.invoice_number).toBe(inv.invoice_number);
  });

  test('refused, with the reason, when paid, when an earlier send did not finish, or when void', async () => {
    const { agent, inv } = await oneDraft();
    await agent.post(`/api/invoicing/invoices/${inv.id}/finalise`);
    // An email whose outcome is unknown (stale SENDING) may have gone: not reverted.
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() - INTERVAL '11 minutes' WHERE id = $1`, [inv.id]);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body.code).toBe('SEND_OUTCOME_UNKNOWN');
    await db.pool.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW() WHERE id = $1`, [inv.id]);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body.code).toBe('SEND_IN_PROGRESS');
    await db.pool.query(`UPDATE invoices SET sent_status = 'NOT_SENT', email_attempted_at = NULL WHERE id = $1`, [inv.id]);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-sent`).send({ sentTo: 'pm@test' })).status).toBe(200);
    // Paid (by hand here; from Xero the same): refused, saying why.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/mark-paid`).send({ reason: 'paid by cheque' })).status).toBe(200);
    const paid = await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({});
    expect([paid.status, paid.body.code]).toEqual([409, 'HAS_PAYMENTS']);
    expect(paid.body.error).toMatch(/has been paid/);
    expect((await detail(agent, inv.id)).invoice.status).toBe('PAID');
    // Payment cancelled, but a payment was recorded against it: still refused.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/cancel-payment`).send({ reason: 'bounced' })).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body.code).toBe('HAS_PAYMENTS');
    // Void: Restore, not Revert.
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/void`).send({ reason: 'Not needed' })).status).toBe(200);
    expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body.code).toBe('NOT_REVERTIBLE');
  });
});

describe('Email again — a sent invoice in Xero to a corrected address (9 Dec 2026)', () => {
  test('same number and Xero copy; recorded as sent to the new address; a therapist is refused', async () => {
    const ENV = { w: process.env.ENABLE_XERO_WRITE, p: process.env.ENABLE_XERO_INVOICE_PUSH };
    process.env.ENABLE_XERO_WRITE = 'true'; process.env.ENABLE_XERO_INVOICE_PUSH = 'true';
    const X = { invoices: [], creates: 0 };
    XP.setClient({
      tenant: async () => 'tenant-1',
      findInvoiceByNumber: async (_o, n) => X.invoices.filter(i => i.InvoiceNumber === n),
      getInvoices: async (_o, ids) => X.invoices.filter(i => ids.includes(i.InvoiceID)),
      findContacts: async (_o, name) => (name === 'Alpha PM' ? [{ ContactID: 'c-alpha', Name: 'Alpha PM', ContactStatus: 'ACTIVE' }] : []),
      createContact: async () => { throw new Error('no'); },
      createInvoice: async (_o, p) => {
        X.creates++;
        const total = p.LineItems.reduce((a, l) => a + Math.round(l.LineAmount * 100), 0) / 100;
        const inv = { InvoiceID: 'x-' + (X.invoices.length + 1), InvoiceNumber: p.InvoiceNumber, Status: p.Status, Total: total.toFixed(2), AmountPaid: 0, Contact: { ContactID: 'c-alpha' } };
        X.invoices.push(inv); return inv;
      },
      voidInvoice: async () => null,
    });
    try {
      const { app, org, agent, inv } = await oneDraft({ email: 'alpah@pm.test' });
      expect((await agent.post('/api/invoicing/invoices/send-batch').send({ ids: [inv.id] })).body.sent).toBe(1);
      expect(X.creates).toBe(1);
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/revert`).send({})).body.error).toMatch(/use Email again/);
      // Without "resend" a second email is refused (sent exactly once unless asked).
      expect((await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ to: 'alpha@pm.test' })).body.code).toBe('ALREADY_SENT');
      const { agent: th } = await login(app, 'therapist', org.id);
      expect((await th.post(`/api/invoicing/invoices/${inv.id}/email`).send({ to: 'x@pm.test', resend: true })).status).toBe(403);

      const r = await agent.post(`/api/invoicing/invoices/${inv.id}/email`).send({ to: 'alpha@pm.test', resend: true });
      expect(r.body).toEqual({ sent: true, to: 'alpha@pm.test' });
      expect(MAIL.sent.map(m => m.to)).toEqual(['alpah@pm.test', 'alpha@pm.test']);
      expect(MAIL.sent[1].attachments[0].filename).toBe(MAIL.sent[0].attachments[0].filename);
      expect(X.creates).toBe(1);   // Xero's copy is the same one: nothing new, nothing voided
      const d = (await detail(agent, inv.id)).invoice;
      expect(d).toMatchObject({ status: 'SENT', sent_status: 'SENT', sent_to: 'alpha@pm.test', invoice_number: inv.invoice_number, xero_state: 'PUSHED', email_send_count: 2 });
      expect((await audits(inv.id)).filter(a => a.action === 'invoice.sent')).toHaveLength(2);
    } finally {
      XP.setClient(null);
      if (ENV.w === undefined) delete process.env.ENABLE_XERO_WRITE; else process.env.ENABLE_XERO_WRITE = ENV.w;
      if (ENV.p === undefined) delete process.env.ENABLE_XERO_INVOICE_PUSH; else process.env.ENABLE_XERO_INVOICE_PUSH = ENV.p;
    }
  });
});

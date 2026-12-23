'use strict';

/**
 * Calendar finalisation over real Postgres (migration 128): a therapist reviews
 * and submits their billable hours, the owner reads them in Invoicing, and a
 * later round carries only what is new or changed. Synthetic people only.
 */

const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
require('../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });
require('../../billing/maps-adapter').setMapsProvider({ geocode: async () => null, route: async () => null });
const Fin = require('../../billing/finalisation');

const PASSWORD = 'FinPass1!';
const q = (sql, p) => db.pool.query(sql, p).then(r => r.rows);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const MON = addDays(Fin.mondayOf(today), -14);          // a finished week
const day = n => addDays(MON, n);
const FRI = day(4);

function buildApp() {
  const app = express();
  app.set('trust proxy', true);   // each synthetic user signs in from their own address (the login limiter is per IP)
  app.use(express.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../finalisation-routes'));
  app.use('/', require('../../invoicing-routes'));
  return app;
}
const app = buildApp();
let ip = 0;
async function login(role, orgId, name) {
  const user = await seedUser({ password_hash: await bcrypt.hash(PASSWORD, 4), role, organisation_id: orgId, name });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').set('X-Forwarded-For', `10.0.0.${++ip}`).send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return { user, agent };
}
async function event(user, date, clientId, minutes = 60, over = {}) {
  const start = new Date(`${date}T${over.at || '09:00'}:00+08:00`);
  const [e] = await q(
    `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata)
     VALUES ($1,'Synthetic',$2,$3,$4,$5,'confirmed',$6,$7,$8,$9) RETURNING id`,
    [user.id, start.toISOString(), new Date(start.getTime() + minutes * 60000).toISOString(), over.location === undefined ? '1 Test St, Perth WA 6000' : over.location,
      over.type || 'therapy', clientId, clientId && `Client ${clientId}`, user.organisation_id, JSON.stringify(over.meta || {})]);
  return e.id;
}
async function setMinutes(id, minutes) { await q(`UPDATE events SET end_time = start_time + make_interval(mins => $2) WHERE id = $1`, [id, minutes]); }
let seqNo = 0;
/** A synthetic invoice holding one event's session line. */
async function invoice(user, eventId, clientId, date, hours, { status = 'SENT', lineStatus = 'ACTIVE' } = {}) {
  const [i] = await q(
    `INSERT INTO invoices (organisation_id, invoice_number, client_id, payer_key, client_name, practitioner_names, issue_date, status, sent_status)
     VALUES ($1,$2,$3,'k',$3,$4,$5,$6,$7) RETURNING id`,
    [user.organisation_id, `SYN-${++seqNo}`, clientId, user.name, date, status, status === 'SENT' ? 'SENT' : 'NOT_SENT']);
  await q(`INSERT INTO invoice_lines (invoice_id, organisation_id, component, calendar_event_id, client_id, practitioner_user_id, service_date, description, quantity, unit_price, amount, line_status)
           VALUES ($1,$2,'SESSION',$3,$4,$5,$6,'Synthetic',$7,100,100,$8)`, [i.id, user.organisation_id, eventId, clientId, user.id, date, hours, lineStatus]);
  return i.id;
}
const review = async (t, from = MON, to = FRI) => { const r = await t.agent.get(`/api/finalisation/preview?from=${from}&to=${to}`); expect(r.status).toBe(200); return r.body; };
const send = (t, p, from = MON, to = FRI) => t.agent.post('/api/finalisation/submit').send({ from, to, token: p.token });
async function finalise(t, from, to) { const p = await review(t, from, to); const r = await send(t, p, from, to); expect(r.status).toBe(201); return r.body; }

let org, owner, ther;
beforeEach(async () => {
  await truncateAll();
  await q('DELETE FROM billing_settings');
  org = await seedOrganisation();
  owner = await login('owner', org.id, 'Owner One');
  ther = await login('therapist', org.id, 'Therapist One');
});
afterAll(closePool);

describe('first round', () => {
  test('hours by client are reviewed, submitted, and read by the owner; no invoice is made', async () => {
    await event(ther.user, day(0), 'A', 60);
    await event(ther.user, day(1), 'A', 45);
    await event(ther.user, day(2), 'B', 90);
    await event(ther.user, day(2), null, 30, { type: 'outlook', at: '14:00' });   // not client work
    await event(ther.user, day(7), 'C', 60);                                     // next week
    const p = await review(ther);
    expect(p.clients.map(c => [c.clientName, c.hours, c.new])).toEqual([['Client A', '1.75', 2], ['Client B', '1.50', 1]]);
    expect(p.total).toMatchObject({ hours: '3.25', new: 3, corrections: 0 });
    expect(await q('SELECT 1 FROM billing_finalisations')).toHaveLength(0);        // reviewing writes nothing
    expect((await send(ther, p)).status).toBe(201);

    const l = (await owner.agent.get('/api/invoicing/finalisations')).body;
    expect(l.total).toBe(1);
    expect(l.finalisations[0]).toMatchObject({ practitionerName: 'Therapist One', from: MON, to: FRI, total: { hours: '3.25' } });
    const d = (await owner.agent.get(`/api/invoicing/finalisations/${l.finalisations[0].id}`)).body;
    expect(d.items).toHaveLength(3);
    expect(d.items.every(i => i.invoice === null)).toBe(true);
    expect(await q('SELECT 1 FROM invoices')).toHaveLength(0);
    const [a] = await q(`SELECT after_state FROM billing_audit_events WHERE action = 'finalisation.submitted' AND organisation_id = $1`, [org.id]);
    expect(a.after_state.hours).toBe('3.25');
    expect(JSON.stringify(a.after_state)).not.toMatch(/Client/);
  });

  test('a single day; future sessions are counted as not over, sessions missing a location are held', async () => {
    await event(ther.user, day(0), 'A');
    await event(ther.user, day(1), 'B');
    await event(ther.user, day(1), 'C', 60, { location: null, at: '12:00' });
    expect((await review(ther, day(1), day(1))).clients.map(c => c.clientId)).toEqual(['B']);
    expect((await review(ther)).held).toEqual([expect.objectContaining({ clientName: 'Client C', reason: 'EVENT_NO_LOCATION' })]);
    await event(ther.user, addDays(today, 2), 'A');
    expect(await review(ther, addDays(today, 2), addDays(today, 2))).toMatchObject({ items: [], notOver: 1 });
  });

  test('a report block and a timed two-client block are each client\'s own hours', async () => {
    await event(ther.user, day(0), null, 120, { type: 'outlook', meta: { booking: { group: 'report', kind: 'fca', clientId: 'A', clientName: 'Client A' } } });
    const nf = await event(ther.user, day(1), null, 60, { type: 'outlook', meta: { booking: { group: 'nf2f', kind: 'case-noting', clients: [{ id: 'A', clientId: 'A', clientName: 'Client A', name: 'Client A' }, { id: 'B', clientId: 'B', clientName: 'Client B', name: 'Client B' }] } } });
    await q(`INSERT INTO event_billing_timers (event_id, user_id, status, accumulated_seconds, limit_seconds) VALUES ($1,$2,'STOPPED',3600,3600)`, [nf, ther.user.id]);
    const p = await review(ther);
    expect(p.items.map(i => [i.kind, i.clientId, i.seconds])).toEqual([['REPORT', 'A', 7200], ['NF2F', 'A', 1800], ['NF2F', 'B', 1800]]);
    await finalise(ther);
    expect((await review(ther)).items).toEqual([]);
  });
});

describe('later rounds', () => {
  test('unchanged work never comes back; new, changed, moved and deleted work does, once', async () => {
    const a = await event(ther.user, day(0), 'A', 60);
    const b = await event(ther.user, day(1), 'B', 60);
    const c = await event(ther.user, day(2), 'C', 60);
    await event(ther.user, day(3), 'D', 60);
    await finalise(ther);
    const none = await review(ther);
    expect(none).toMatchObject({ items: [], unchanged: 4 });
    const again = await send(ther, none);
    expect([again.status, again.body.code]).toEqual([409, 'NOTHING_TO_FINALISE']);

    await setMinutes(a, 90);
    await q(`UPDATE events SET start_time = start_time + interval '1 day', end_time = end_time + interval '1 day' WHERE id = $1`, [b]);
    await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [c]);
    await event(ther.user, day(4), 'E', 30);
    const p = await review(ther);
    expect(Object.fromEntries(p.items.map(i => [i.clientId, [i.change, i.seconds, i.previousSeconds]]))).toEqual({
      A: ['CHANGED', 5400, 3600], B: ['CHANGED', 3600, 3600], C: ['REMOVED', 0, 3600], E: ['NEW', 1800, 0] });
    expect(p.items.find(i => i.clientId === 'B')).toMatchObject({ date: day(2), previousDate: day(1) });
    expect(p.total.hours).toBe('0.00');                                         // +0.5 −1 +0.5: net, never the full hours again
    await finalise(ther);
    expect((await review(ther)).items).toEqual([]);

    // History kept: both rounds, and the net of them is what the calendar holds now.
    const l = (await owner.agent.get('/api/invoicing/finalisations')).body.finalisations;
    expect(l.map(f => f.total.hours)).toEqual(['0.00', '4.00']);
    expect((await ther.agent.get('/api/finalisation/history')).body.total).toBe(2);
    await expect(q(`UPDATE billing_finalisation_items SET seconds = 1`)).rejects.toThrow(/append-only/);
    await expect(q(`DELETE FROM billing_finalisation_items`)).rejects.toThrow(/append-only/);
  });

  test('a time-of-day move changes nothing; a new client is a removal and a new item; restored work is new again', async () => {
    const a = await event(ther.user, day(0), 'A', 60);
    await finalise(ther);
    await q(`UPDATE events SET start_time = start_time + interval '2 hours', end_time = end_time + interval '2 hours' WHERE id = $1`, [a]);
    expect((await review(ther)).items).toEqual([]);
    await q(`UPDATE events SET client_id = 'B', client_name = 'Client B' WHERE id = $1`, [a]);
    expect((await review(ther)).items.map(i => [i.clientId, i.change])).toEqual([['A', 'REMOVED'], ['B', 'NEW']]);
    await finalise(ther);
    await q(`UPDATE events SET client_id = 'A', client_name = 'Client A' WHERE id = $1`, [a]);
    expect((await review(ther)).items.map(i => [i.clientId, i.change])).toEqual([['A', 'NEW'], ['B', 'REMOVED']]);
  });

  test('moved to another week: one round removes it, the other adds it, the net is unchanged', async () => {
    const a = await event(ther.user, day(0), 'A', 60);
    await finalise(ther);
    await q(`UPDATE events SET start_time = start_time + interval '7 days', end_time = end_time + interval '7 days' WHERE id = $1`, [a]);
    await finalise(ther, MON, day(6));
    await finalise(ther, day(7), day(13));
    const [n] = await q(`SELECT SUM(seconds - previous_seconds)::int AS s FROM billing_finalisation_items`);
    expect(n.s).toBe(3600);
    expect((await review(ther, MON, day(13))).items).toEqual([]);
  });

  test('a calendar change after the review is refused until it is reviewed again; two submits make one round', async () => {
    const a = await event(ther.user, day(0), 'A', 60);
    const p = await review(ther);
    await setMinutes(a, 30);
    const stale = await send(ther, p);
    expect([stale.status, stale.body.code]).toEqual([409, 'CHANGED_SINCE_REVIEW']);
    expect(await q('SELECT 1 FROM billing_finalisations')).toHaveLength(0);
    const p2 = await review(ther);
    const both = await Promise.all([send(ther, p2), send(ther, p2)]);
    expect(both.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await q('SELECT 1 FROM billing_finalisation_items')).toHaveLength(1);
  });
});

describe('work already on an invoice', () => {
  test('sent and matching: left out. Changed since: a correction, apart from the hours to invoice. The invoice is untouched', async () => {
    const a = await event(ther.user, day(0), 'A', 60);
    const b = await event(ther.user, day(1), 'B', 60);
    const inv = await invoice(ther.user, a, 'A', day(0), 1);
    await invoice(ther.user, b, 'B', day(1), 1, { status: 'DRAFT' });             // a draft follows the calendar: still to finalise
    const p = await review(ther);
    expect(p.items.map(i => [i.clientId, i.alreadyInvoiced])).toEqual([['B', false]]);
    expect(p.alreadyInvoiced).toBe(1);
    expect(JSON.stringify(p)).not.toMatch(/SYN-/);                              // no invoice detail for a therapist

    await setMinutes(a, 90);
    const p2 = await review(ther);
    expect(p2.items.find(i => i.clientId === 'A')).toMatchObject({ change: 'CHANGED', previousSeconds: 3600, seconds: 5400, alreadyInvoiced: true });
    expect(p2.total).toMatchObject({ hours: '1.00', correctionHours: '0.50', corrections: 1 });
    const done = await finalise(ther);
    const d = (await owner.agent.get(`/api/invoicing/finalisations/${done.id}`)).body;
    expect(d.items.find(i => i.clientId === 'A').invoice).toMatchObject({ id: inv, status: 'SENT' });
    const [line] = await q(`SELECT quantity FROM invoice_lines WHERE invoice_id = $1`, [inv]);
    expect(Number(line.quantity)).toBe(1);
    expect((await review(ther)).items).toEqual([]);
  });

  test('finalised, invoiced, then deleted: reported as a correction', async () => {
    const a = await event(ther.user, day(0), 'A', 60);
    await finalise(ther);
    await invoice(ther.user, a, 'A', day(0), 1);
    expect((await review(ther)).items).toEqual([]);
    await q(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [a]);
    expect((await review(ther)).items).toEqual([expect.objectContaining({ change: 'REMOVED', alreadyInvoiced: true })]);
  });
});

describe('the overdue warning', () => {
  const status = async () => { const r = await ther.agent.get('/api/finalisation/status'); expect(r.status).toBe(200); return r.body; };
  test('a finished week with work not finalised warns until it is, and again when it changes', async () => {
    const a = await event(ther.user, day(0), 'A');
    await event(ther.user, today, 'B', 5, { at: '00:01' });                       // this week never warns
    expect(await status()).toEqual({ overdue: false, weeks: [] });                // before the practice's start: history is not overdue
    await q(`UPDATE billing_settings SET finalisation_warns_from = $1`, [MON]);
    expect(await status()).toEqual({ overdue: true, weeks: [{ from: MON, to: day(6), items: 1 }] });
    await finalise(ther);
    expect((await status()).overdue).toBe(false);
    await setMinutes(a, 30);
    expect((await status()).overdue).toBe(true);
  });
  test('work before "Invoicing starts from" is neither warned about nor finalised', async () => {
    await event(ther.user, day(0), 'A');
    await status();
    await q(`UPDATE billing_settings SET finalisation_warns_from = $1, invoicing_starts_from = $2`, [MON, day(7)]);
    expect((await status()).overdue).toBe(false);
    expect((await review(ther)).items).toEqual([]);
  });
});

describe('who may do what', () => {
  test('only therapists finalise, only their own; only the owner reads the practice\'s', async () => {
    const two = await login('therapist', org.id, 'Therapist Two');
    await event(ther.user, day(0), 'A');
    await event(two.user, day(0), 'B');
    expect((await review(two)).clients.map(c => c.clientId)).toEqual(['B']);
    const mine = await two.agent.get(`/api/finalisation/preview?from=${MON}&to=${FRI}&userId=${ther.user.id}&practitionerId=${ther.user.id}`);
    expect(mine.body.clients.map(c => c.clientId)).toEqual(['B']);
    const done = await finalise(ther);
    expect((await two.agent.get('/api/finalisation/history')).body.total).toBe(0);
    for (const path of ['/api/invoicing/finalisations', `/api/invoicing/finalisations/${done.id}`]) expect((await two.agent.get(path)).status).toBe(403);
    for (const role of ['owner', 'admin', 'read_only']) {
      const u = role === 'owner' ? owner : await login(role, org.id, role);
      for (const path of ['status', 'preview?from=' + MON + '&to=' + FRI, 'history']) expect((await u.agent.get('/api/finalisation/' + path)).status).toBe(403);
      expect((await u.agent.post('/api/finalisation/submit').send({ from: MON, to: FRI, token: 'x' })).status).toBe(403);
      if (role !== 'owner') expect((await u.agent.get('/api/invoicing/finalisations')).status).toBe(403);
    }
    expect((await request(app).get('/api/finalisation/status')).status).toBe(401);
  });
  test('another practice sees nothing', async () => {
    await event(ther.user, day(0), 'A');
    const done = await finalise(ther);
    const other = await login('owner', (await seedOrganisation()).id, 'Other Owner');
    expect((await other.agent.get('/api/invoicing/finalisations')).body.total).toBe(0);
    expect((await other.agent.get(`/api/invoicing/finalisations?practitionerId=${ther.user.id}`)).body.total).toBe(0);
    expect((await other.agent.get(`/api/invoicing/finalisations/${done.id}`)).status).toBe(404);
  });
  test('bad ranges and ids are refused', async () => {
    for (const r of ['from=2026-02-30&to=2026-03-01', `from=${FRI}&to=${MON}`, `from=2020-01-01&to=${FRI}`, '']) expect((await ther.agent.get('/api/finalisation/preview?' + r)).status).toBe(400);
    expect((await ther.agent.post('/api/finalisation/submit').send({ from: MON, to: FRI })).status).toBe(400);
    for (const r of ['practitionerId=x', 'limit=0', 'from=nope']) expect((await owner.agent.get('/api/invoicing/finalisations?' + r)).status).toBe(400);
  });
});

describe('the Practitioner filter', () => {
  test('lists every practitioner on an invoice, new ones included, and filters the list', async () => {
    const two = await login('therapist', org.id, 'Therapist Two');
    const left = await login('admin', org.id, 'Was A Therapist');                 // no longer treats, still on an invoice
    const a = await invoice(ther.user, await event(ther.user, day(0), 'A'), 'A', day(0), 1);
    const b = await invoice(two.user, await event(two.user, day(0), 'B'), 'B', day(0), 1);
    await invoice(left.user, await event(left.user, day(0), 'C'), 'C', day(0), 1);
    await q(`UPDATE users SET is_active = FALSE WHERE id = $1`, [left.user.id]);
    const names = async () => (await owner.agent.get('/api/invoicing/practitioners')).body.practitioners.map(p => p.name);
    expect(await names()).toEqual(['Owner One', 'Therapist One', 'Therapist Two', 'Was A Therapist']);
    const ids = async id => (await owner.agent.get(`/api/invoicing/invoices?practitionerId=${id}`)).body.invoices.map(i => i.id);
    expect(await ids(ther.user.id)).toEqual([a]);
    expect(await ids(two.user.id)).toEqual([b]);
    await login('therapist', org.id, 'New Starter');
    expect(await names()).toContain('New Starter');
    await login('therapist', (await seedOrganisation()).id, 'Elsewhere');
    expect(await names()).not.toContain('Elsewhere');
  });
  test('a line taken off an invoice no longer matches its practitioner', async () => {
    await invoice(ther.user, await event(ther.user, day(0), 'A'), 'A', day(0), 1, { status: 'DRAFT', lineStatus: 'VOIDED' });
    expect((await owner.agent.get(`/api/invoicing/invoices?practitionerId=${ther.user.id}`)).body.invoices).toEqual([]);
  });
});

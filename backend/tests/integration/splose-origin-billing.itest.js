'use strict';
/**
 * Reports and non-face-to-face work typed in Splose: never billed as a therapy
 * session unconfirmed, never billed twice beside a portal block unasked, and
 * ordinary sessions bill as before. Real Postgres, synthetic data; Splose and
 * maps are fakes.
 */
const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const { setMapsProvider } = require('../../billing/maps-adapter');
const SB = require('../../billing/splose-billing-source');
const Gen = require('../../billing/invoice-generation');
const Settings = require('../../billing/billing-settings');
const RJ = require('../../billing/run-jobs');
const { snapshotWeek } = require('../../billing/snapshot-hours');
const { createBackfill } = require('../../sync-backfill');
const { createBlockReview } = require('../../block-review');

setMapsProvider({ async geocode() { return { lat: -19.5, lng: 102.5, precise: true, provider: 'test' }; }, async route() { return { minutes: 10, km: 8, provider: 'test' }; } });

const SERVICES = [
  { id: 1, title: 'Functional Capacity Assessment (Occupational Therapy)', code: '15_617_0128_1_3_RR' },
  { id: 2, title: 'Case Management', code: '15_617_0128_1_3_NF' },
  { id: 3, title: 'Assessment Report', code: '15_617_0128_1_3_RR' },
  { id: 4, title: 'Telehealth Video Call (Occupational Therapy)', code: '15_617_0128_1_3' },
];
const ADDRESS = '12 Example Street, Applecross WA 6153';
const P = { id: 9001, fullName: 'Harper Testwell', ndisNumber: '431876925', fundManagement: 'Plan-managed', formattedAddress: ADDRESS, dateOfBirth: '1979-04-12' };
const D = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
const at = h => `${D}T${String(h).padStart(2, '0')}:00:00.000Z`;

let appts, sploseUp = true, services = SERVICES;
const need = v => { if (!sploseUp) throw new Error('Splose is down'); return v; };
const api = { isConfigured: () => true, getServices: async () => need(services), getAppointments: async () => need(appts),
  getAppointment: async id => need(appts.find(a => String(a.id) === String(id))), getInvoices: async () => need([]), getSupportActivities: async () => need([]),
  getContacts: async () => need([]), getPatientBillingDetails: async () => need([P]), getPatients: async () => need([P]) };

let org, owner, me, bf, br, agent;
const q = (sql, p) => db.pool.query(sql, p).then(r => r.rows);

beforeAll(async () => {
  // One synthetic MM1 square around the fake geocoder's point.
  await q(`DELETE FROM mmm_datasets WHERE version = 'TEST-SYNTH-SO'`);
  await q(`UPDATE mmm_datasets SET is_active = FALSE WHERE is_active`);
  const [ds] = await q(`INSERT INTO mmm_datasets (version, source, is_active) VALUES ('TEST-SYNTH-SO', 'synthetic', TRUE) RETURNING id`);
  const c = Float64Array.from([102, -20, 102, -19, 103, -19, 103, -20, 102, -20]);
  await q(`INSERT INTO mmm_dataset_rings (dataset_id, mmm, part_index, min_lng, min_lat, max_lng, max_lat, coords) VALUES ($1,1,0,102,-20,103,-19,$2)`, [ds.id, Buffer.from(c.buffer)]);
});
beforeEach(async () => {
  await truncateAll();
  sploseUp = true; services = SERVICES; appts = [];
  SB.setSploseSource(api);
  org = await seedOrganisation();
  owner = await seedUser({ role: 'owner', organisation_id: org.id, password_hash: await bcrypt.hash('SoPass1!', 4) });
  me = await seedUser({ role: 'therapist', organisation_id: org.id });
  bf = createBackfill({ db, outlookApi: {}, sploseApi: api, draftSync: { ownAppointment: async () => null }, getToken: async () => null, practitionerFor: async () => '19521' });
  br = createBlockReview({ db, sploseApi: api, log: () => {} });
  const app = express();
  app.use(express.json());
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../invoicing-routes'));
  app.use('/', require('../../event-type-routes'));
  agent = request.agent(app);
});
afterAll(closePool);
/** Only the tests that use the API sign in: the login route is rate limited. */
const signIn = async () => expect((await agent.post('/api/auth/login').send({ email: owner.email, password: 'SoPass1!' })).status).toBe(200);

/** Type an appointment into the fake Splose and import it the way the app does. */
async function imported(serviceId, { h = 2, len = 1, address = true } = {}) {
  const id = 'S' + (appts.length + 1);
  appts.push({ id, serviceId, practitionerId: 19521, start: at(h), end: at(h + len), patients: [{ patientId: 9001, invoiceId: null, doNotInvoice: false }] });
  const r = await bf.autoImport(me.id, id);
  expect(r.eventId).toBeTruthy();
  if (address) await q('UPDATE events SET location = $2 WHERE id = $1', [r.eventId, ADDRESS]);
  return r.eventId;
}
async function portal(kind, group, { h = 2, len = 1, clientId = '9001', user = me } = {}) {
  const [e] = await q(`INSERT INTO events (user_id, title, start_time, end_time, event_type, source, created_by_source, custom_metadata)
    VALUES ($1, $2, $3, $4, $5, 'app', 'app', $6) RETURNING id`,
  [user.id, kind, at(h), at(h + len), group === 'report' ? 'report' : 'admin', JSON.stringify({ booking: { kind, group, clientId, clientName: P.fullName } })]);
  return e.id;
}
const sweep = () => br.sweep(me.id, { since: '2026-01-01', clients: [{ id: '9001', fullName: P.fullName, formattedAddress: ADDRESS }] });
const confirm = async id => { await sweep(); await br.confirmAllGuessed(me.id, [id]); expect((await q('SELECT status FROM event_block_reviews WHERE event_id = $1', [id]))[0].status).toBe('confirmed'); };
const run = async (over = {}) => { await Gen.runInvoicing({ orgId: org.id, userId: owner.id, from: D, to: D, ...over }); return state(); };
const state = async () => ({
  lines: (await q(`SELECT calendar_event_id AS id, component, item_code, amount FROM invoice_lines WHERE organisation_id = $1 AND line_status = 'ACTIVE' AND component IN ('SESSION','NF2F') ORDER BY service_date, created_at`, [org.id])),
  issues: await q(`SELECT * FROM billing_issues WHERE organisation_id = $1 AND status = 'OPEN'`, [org.id]),
});
const of = (s, id) => s.lines.filter(l => l.id === id).map(l => l.component);
const open = (s, type) => s.issues.filter(i => i.issue_type === type);
const answer = async (issue, decision) => {
  const r = await agent.post(`/api/invoicing/issues/${issue.id}/quick-fix`).send({ decision });
  // Its background run must end before the next step touches the tables.
  if (r.body.job) for (let i = 0; i < 200; i++) { const j = RJ.getJob(org.id, r.body.job.jobId); if (j && j.state !== 'RUNNING') break; if (!j) throw new Error('job not found'); await new Promise(z => setTimeout(z, 50)); }
  return r;
};

describe('not confirmed: never a therapy session', () => {
  test.each([[1, 'report'], [2, 'non-face-to-face'], [3, 'report']])('service %i, not swept yet and with an address: held, and said so', async (svc, word) => {
    const id = await imported(svc);
    const s = await run();
    expect(s.lines).toEqual([]);
    const [i] = open(s, 'BLOCK_AWAITING_REVIEW');
    expect(i.calendar_event_id).toBe(id);
    expect(i.message).toContain(word);
  });

  test('dismissed in the review: still held, and points at the calendar; choosing a type there bills it as that', async () => {
    await signIn();
    const id = await imported(3);
    await sweep(); await br.dismiss(me.id, id);
    await q('UPDATE events SET location = $2 WHERE id = $1', [id, ADDRESS]);
    let s = await run();
    expect(s.lines).toEqual([]);
    expect(open(s, 'BLOCK_AWAITING_REVIEW')[0].fix_target.kind).toBe('event');
    const r = await agent.post(`/api/events/${id}/swap-type`).send({ kind: 'fca' });
    expect([r.status, r.body.error]).toEqual([200, undefined]);
    s = await run();
    expect(of(s, id)).toEqual(['NF2F']);
    expect(s.lines[0].item_code).toMatch(/_RR$/);
    expect(open(s, 'BLOCK_AWAITING_REVIEW')).toEqual([]);
  });

  test('a session line drafted before this rule comes off the draft', async () => {
    services = SERVICES.map(s => (s.id === 3 ? { ...s, title: 'Telehealth Video Call', code: '15_617_0128_1_3' } : s));
    const id = await imported(3);
    expect(of(await run(), id)).toEqual(['SESSION']);
    services = SERVICES; SB.setSploseSource(api);
    const s = await run();
    expect(s.lines).toEqual([]);
    expect(open(s, 'BLOCK_AWAITING_REVIEW')).toHaveLength(1);
  });

  test('Splose cannot be read: a block made in Splose whose service is unknown is held; the hours snapshot agrees', async () => {
    const id = await imported(1);
    sploseUp = false; SB.setSploseSource(api);
    const s = await run();
    expect(s.lines).toEqual([]);
    expect(open(s, 'BLOCK_AWAITING_REVIEW')[0].calendar_event_id).toBe(id);
    const snap = await snapshotWeek(db.pool, { userId: me.id, orgId: org.id, date: D });
    expect(snap.notCounted.heldForReview).toMatchObject({ count: 1, minutes: 60 });
    expect(snap.notCounted.notBillable.count).toBe(0);
  });
});

describe('ordinary sessions bill as before', () => {
  test('an imported direct session, unswept', async () => {
    const id = await imported(4);
    const s = await run();
    expect(of(s, id)).toEqual(['SESSION']);
    expect(Number(s.lines[0].amount)).toBeGreaterThan(0);
    expect(open(s, 'BLOCK_AWAITING_REVIEW')).toEqual([]);
  });
  test('it stays billed when Splose then goes down', async () => {
    const id = await imported(4);
    const before = await run();
    sploseUp = false; SB.setSploseSource(api);
    const s = await run();
    expect(of(s, id)).toEqual(['SESSION']);
    expect(s.lines[0].amount).toBe(before.lines[0].amount);
  });
  test('portal and Outlook sessions linked to Splose bill with Splose down', async () => {
    const ids = [];
    for (const [n, src] of ['app', 'outlook'].entries()) {
      const [e] = await q(`INSERT INTO events (user_id, title, start_time, end_time, event_type, source, created_by_source, splose_id, client_id, client_name, location)
        VALUES ($1, 'Session', $2, $3, 'therapy', $4::varchar, $4::varchar, $5, '9001', $6, $7) RETURNING id`, [me.id, at(1 + 2 * n), at(2 + 2 * n), src, 'L' + n, P.fullName, ADDRESS]);
      ids.push(e.id);
    }
    sploseUp = false; SB.setSploseSource(api);
    const s = await run();
    for (const id of ids) expect(of(s, id)).toEqual(['SESSION']);
  });
  test.each([['switched off', async () => q(`UPDATE billing_settings SET splose_invoice_check = FALSE WHERE organisation_id = $1`, [org.id])],
    ['invoice list unreadable', async () => SB.setSploseSource({ ...api, getInvoices: async () => { throw new Error('no invoices'); } })]])(
    'Splose invoicing %s: the session still bills, the report is still held as a report', async (_n, off) => {
      const a = await imported(4), b = await imported(3, { h: 4 });
      await Settings.ensureSettings(db.pool, org.id); await off();
      const s = await run();
      expect([of(s, a), of(s, b)]).toEqual([['SESSION'], []]);
      const held = open(s, 'BLOCK_AWAITING_REVIEW');
      expect(held.map(i => i.calendar_event_id)).toEqual([b]);
      expect(held[0].message).toContain('is a report in Splose');
    });
  test('a preview, which never reads Splose, counts the session a run would bill', async () => {
    await run();   // any earlier run has read the service list
    await imported(4); await imported(3, { h: 4 });
    const snap = await snapshotWeek(db.pool, { userId: me.id, orgId: org.id, date: D });
    expect(snap.notCounted.heldForReview).toMatchObject({ count: 1, minutes: 60 });
    expect(snap.billable.sessions.minutes).toBe(60);
  });
  test('a no-show is charged for a session, never for an unconfirmed report', async () => {
    const a = await imported(4), b = await imported(3, { h: 4 });
    for (const id of [a, b]) await q(`INSERT INTO calendar_event_billing (event_id, organisation_id, attendance) VALUES ($1, $2, 'DID_NOT_ATTEND')`, [id, org.id]);
    const s = await run();
    expect([of(s, a), of(s, b)]).toEqual([['SESSION'], []]);
    expect(s.lines[0].item_code).toMatch(/_CA$/);
    expect(open(s, 'NO_SHOW_CHARGED').map(i => i.calendar_event_id)).toEqual([a]);
  });
  test('a session and a portal report at the same time are not called duplicates', async () => {
    const a = await imported(4), b = await portal('fca', 'report');
    const s = await run();
    expect([of(s, a), of(s, b), open(s, 'LIKELY_DUPLICATE')]).toEqual([['SESSION'], ['NF2F'], []]);
  });
});

describe('confirmed work', () => {
  test('a confirmed report bills once as a report', async () => {
    const id = await imported(1); await confirm(id);
    const s = await run();
    expect(of(s, id)).toEqual(['NF2F']);
    expect(s.lines[0].item_code).toMatch(/_RR$/);
    expect(open(s, 'LIKELY_DUPLICATE')).toEqual([]);
  });

  test('beside the same report in the portal: one line, one question; "both are real" bills both and is remembered', async () => {
    await signIn();
    const p = await portal('fca', 'report'), i = await imported(1); await confirm(i);
    let s = await run();
    expect([of(s, p), of(s, i)]).toEqual([['NF2F'], []]);
    expect(open(s, 'LIKELY_DUPLICATE')).toHaveLength(1);
    s = await run();   // running again neither bills it nor asks twice
    expect([of(s, i), open(s, 'LIKELY_DUPLICATE').length]).toEqual([[], 1]);

    expect((await answer(open(s, 'LIKELY_DUPLICATE')[0], 'BOTH')).status).toBe(202);
    s = await run(); s = await run();
    expect([of(s, p), of(s, i), open(s, 'LIKELY_DUPLICATE')]).toEqual([['NF2F'], ['NF2F'], []]);

    // A second portal look-alike is a new question.
    await portal('fca', 'report', { h: 6 });
    expect(open(await run(), 'LIKELY_DUPLICATE')).toHaveLength(1);
  });

  test('"same work" keeps it off for good; the event stays on the calendar', async () => {
    await signIn();
    const p = await portal('fca', 'report'), i = await imported(1); await confirm(i);
    const s0 = await run();
    expect((await answer(open(s0, 'LIKELY_DUPLICATE')[0], 'NOT_BILLABLE')).status).toBe(202);
    const s = await run();
    expect([of(s, p), of(s, i), open(s, 'LIKELY_DUPLICATE')]).toEqual([['NF2F'], [], []]);
    expect((await q('SELECT COALESCE(is_deleted, FALSE) AS gone FROM events WHERE id = $1', [i]))[0].gone).toBe(false);
  });

  test('Dismiss is not an answer; a bad answer is refused; a therapist cannot answer', async () => {
    await signIn();
    await portal('fca', 'report'); const i = await imported(1); await confirm(i);
    const [issue] = open(await run(), 'LIKELY_DUPLICATE');
    const d = await agent.post(`/api/invoicing/issues/${issue.id}/dismiss`).send({});
    expect(d.body).toMatchObject({ ok: true, reraised: true });
    expect((await answer(issue, 'MAYBE')).status).toBe(400);
    await q(`UPDATE users SET role = 'therapist' WHERE id = $1`, [owner.id]);
    expect([401, 403]).toContain((await answer(issue, 'BOTH')).status);
    expect(open(await state(), 'LIKELY_DUPLICATE')).toHaveLength(1);
  });

  test('Resync to calendar does not bring a held duplicate back', async () => {
    await signIn();
    const i = await imported(1); await confirm(i);
    await run();
    const [l] = await q(`SELECT id, invoice_id FROM invoice_lines WHERE calendar_event_id = $1`, [i]);
    await q(`UPDATE invoice_lines SET line_status = 'REMOVED', removed_by_user_id = $2, removed_reason = 'by hand', removed_at = NOW() WHERE id = $1`, [l.id, owner.id]);
    const p = await portal('fca', 'report');
    const r = await agent.post(`/api/invoicing/invoices/${l.invoice_id}/resync`).send({});
    expect([r.status, r.body.error]).toEqual([200, undefined]);
    const s = await state();
    expect([of(s, p), of(s, i), open(s, 'LIKELY_DUPLICATE').length]).toEqual([['NF2F'], [], 1]);
  });

  test('a run limited to the imported event still sees the portal one', async () => {
    await portal('fca', 'report'); const i = await imported(1); await confirm(i);
    const s = await run({ eventIds: [i] });
    expect([of(s, i), open(s, 'LIKELY_DUPLICATE').length]).toEqual([[], 1]);
  });

  test('a cancelled portal copy does not hold the Splose one', async () => {
    const p = await portal('fca', 'report'), i = await imported(1); await confirm(i);
    await q(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [p]);
    const s = await run();
    expect([of(s, i), open(s, 'LIKELY_DUPLICATE')]).toEqual([['NF2F'], []]);
  });

  test('distinct work bills without a question: other therapist, other client, other length', async () => {
    const i = await imported(1); await confirm(i);
    const other = await seedUser({ role: 'therapist', organisation_id: org.id });
    const ids = [i, await portal('fca', 'report', { user: other }), await portal('fca', 'report', { clientId: '9002' }), await portal('fca', 'report', { h: 6, len: 2 })];
    const s = await run();
    for (const id of ids) expect(of(s, id)).toEqual(['NF2F']);
    expect(open(s, 'LIKELY_DUPLICATE')).toEqual([]);
  });

  test('already sent: the portal copy added later is the one held, the sent invoice is untouched', async () => {
    const i = await imported(1); await confirm(i);
    await run();
    await q(`UPDATE invoices SET status = 'SENT', sent_at = NOW() WHERE organisation_id = $1`, [org.id]);
    const p = await portal('fca', 'report');
    const s = await run();
    expect([of(s, i), of(s, p)]).toEqual([['NF2F'], []]);
    expect(open(s, 'LIKELY_DUPLICATE')[0].calendar_event_id).toBe(p);
    expect(open(s, 'INVOICED_LINE_DIFFERS')).toEqual([]);
  });

  test('non-face-to-face: timed on both sides, one is held; "same work" keeps it off', async () => {
    await signIn();
    const p = await portal('case-management', 'nf2f'), i = await imported(2); await confirm(i);
    for (const id of [p, i]) await q(`INSERT INTO event_billing_timers (event_id, user_id, status, accumulated_seconds, limit_seconds, resolution) VALUES ($1, $2, 'STOPPED', 3600, 3600, 'FULL_BLOCK')
      ON CONFLICT (event_id) DO UPDATE SET status = 'STOPPED', accumulated_seconds = 3600, resolution = 'FULL_BLOCK'`, [id, me.id]);
    let s = await run();
    expect([of(s, p), of(s, i), open(s, 'LIKELY_DUPLICATE').length]).toEqual([['NF2F'], [], 1]);
    expect((await answer(open(s, 'LIKELY_DUPLICATE')[0], 'NOT_BILLABLE')).status).toBe(202);
    s = await run();
    expect([of(s, p), of(s, i), open(s, 'LIKELY_DUPLICATE')]).toEqual([['NF2F'], [], []]);
  });
});

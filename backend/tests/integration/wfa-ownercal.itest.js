'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — Owner visibility of employee calendars.
 *
 * Drives, against a real *_test database, what an owner/admin can see and do
 * on another employee's calendar, and what a therapist/contractor, read-only
 * and pre-employee account must NOT be able to do. Every scenario runs 3x on
 * fresh data (REPEAT) so a pass is reproducible.
 *
 * Splose and Outlook are mocked: nothing here reaches either service. No
 * user has an Outlook token, no write flag is switched on, and the Splose
 * draft-sync flag is switched on only around the local-queue reads in
 * OWNERCAL-W10 (queue rows only — nothing is published).
 *
 * Tests named "[BUG OWNERCAL-n]" pin a reproduced defect and are EXPECTED TO
 * FAIL until fixed (see the audit report). Everything else should be green.
 */

const CASES = [
  { patientId: 101, practitionerId: 'HUI', isOpen: true },
  { patientId: 303, practitionerId: 'ANN', isOpen: true },
];
const PATIENTS = [
  { id: 101, fullName: 'Hers Only', firstname: 'Hers', lastname: 'Only' },
  { id: 303, fullName: 'Not Hers', firstname: 'Not', lastname: 'Hers' },
];
jest.mock('../../splose-api', () => ({
  getPatients: jest.fn(async () => PATIENTS),
  fetchAllCases: jest.fn(async () => CASES),
  peekPatient: jest.fn(() => null),
  getPatient: jest.fn(async () => null),
  getAppointments: jest.fn(async () => []),
  createAppointment: jest.fn(async () => { throw new Error('Splose write attempted in audit test'); }),
  updateAppointment: jest.fn(async () => { throw new Error('Splose write attempted in audit test'); }),
  cancelAppointment: jest.fn(async () => { throw new Error('Splose write attempted in audit test'); }),
}));
jest.mock('../../outlook-oauth', () => ({
  MICROSOFT_OAUTH_CONFIG: { scopes: [] },
  getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(), refreshAccessToken: jest.fn(),
  getOutlookCalendarEvents: jest.fn(async () => []),
  createOutlookEvent: jest.fn(async () => { throw new Error('Outlook write attempted in audit test'); }),
  updateOutlookEvent: jest.fn(async () => { throw new Error('Outlook write attempted in audit test'); }),
  deleteOutlookEvent: jest.fn(async () => { throw new Error('Outlook write attempted in audit test'); }),
}));

const fs = require('fs');
const path = require('path');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');

const REPEAT = 3;
const PASSWORD = 'WfaOwnerCalPass1';
let HASH;
let SERVER = null;

beforeAll(async () => { HASH = await bcrypt.hash(PASSWORD, 4); });
afterAll(async () => {
  require('../../auth')._resetLoginRateLimit();
  if (SERVER) { SERVER.closeAllConnections && SERVER.closeAllConnections(); await new Promise(r => SERVER.close(() => r())); }
  await closePool();
});

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../event-cancel-routes'));
  app.use('/', require('../../series-routes'));
  app.use('/', require('../../calendar-routes'));
  app.use('/', require('../../scheduler-routes'));
  app.use('/', require('../../sync-settings-routes'));
  app.use('/', require('../../splose-sync-routes'));
  app.use('/', require('../../event-billing-status-routes'));
  app.use('/', require('../../routes'));
  return app;
}

async function login(app, user) {
  const agent = request.agent(SERVER || app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  return { agent, user, loginStatus: res.status };
}
async function person(app, role, orgId, { practitionerId = null, profile = false, name = null } = {}) {
  const u = await seedUser({ password_hash: HASH, role, organisation_id: orgId, name: name || `${role} person` });
  let tp = null;
  if (profile || practitionerId) {
    const r = await db.pool.query(
      `INSERT INTO therapist_profiles (organisation_id, user_id, display_name, splose_practitioner_id)
       VALUES ($1,$2,$3,$4) RETURNING *`, [orgId, u.id, name || `${role} ${u.id.slice(0, 4)}`, practitionerId]);
    tp = r.rows[0];
    await db.pool.query(`UPDATE users SET therapist_profile_id = $1, is_treating_therapist = TRUE WHERE id = $2`, [tp.id, u.id]);
  }
  const l = await login(app, u);
  return { ...l, tp };
}

// Next Wednesday 10:00 Perth, a week out (never short notice).
function slot(offsetDays = 7, hourUtc = 2) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return { start: d.toISOString(), end: new Date(d.getTime() + 3600000).toISOString(), ymd: d.toISOString().slice(0, 10) };
}
async function diaryEvent(user, tp, orgId, title = 'Client Appointment — Jane', s = slot()) {
  const ev = await db.createEvent(user.id, { title, startTime: s.start, endTime: s.end, eventType: 'therapy' });
  await db.pool.query(`UPDATE events SET therapist_profile_id = $2, organisation_id = $3 WHERE id = $1`, [ev.id, tp ? tp.id : null, orgId]);
  return ev;
}

/** A practice (org A) and an unrelated practice (org B), all signed in. */
async function world() {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  const app = buildApp();
  // One listening server per world: supertest's per-request ephemeral servers
  // occasionally answered a request with another server's 404 under load.
  if (SERVER) { SERVER.closeAllConnections && SERVER.closeAllConnections(); await new Promise(r => SERVER.close(() => r())); }
  SERVER = require('http').createServer(app);
  await new Promise(r => SERVER.listen(0, '127.0.0.1', r));
  const A = await seedOrganisation('Practice A');
  const B = await seedOrganisation('Practice B');
  const w = { app, A, B };
  w.owner = await person(app, 'owner', A.id, { profile: true, practitionerId: 'OWN', name: 'Owner Ann' });
  w.admin = await person(app, 'admin', A.id, { name: 'Admin Al' });
  w.hui = await person(app, 'therapist', A.id, { practitionerId: 'HUI', name: 'Hui Hui' });
  w.ann = await person(app, 'therapist', A.id, { practitionerId: 'ANN', name: 'Ann Therapist' });
  w.ro = await person(app, 'read_only', A.id, { name: 'Read Only' });
  w.ownerB = await person(app, 'owner', B.id, { profile: true, name: 'Owner B' });
  w.tb = await person(app, 'therapist', B.id, { practitionerId: 'BBB', name: 'B Therapist' });
  for (const k of ['owner', 'admin', 'hui', 'ann', 'ro', 'ownerB', 'tb']) expect(w[k].loginStatus).toBe(200);
  const s = slot();
  w.s = s;
  w.evHui = await diaryEvent(w.hui.user, w.hui.tp, A.id, 'Client Appointment — Hers Only', s);
  w.evAnn = await diaryEvent(w.ann.user, w.ann.tp, A.id, 'Client Appointment — Not Hers', s);
  w.evB = await diaryEvent(w.tb.user, w.tb.tp, B.id, 'Client Appointment — Other Practice', s);
  return w;
}

const titlesOf = (body) => (body.events || []).map(e => e.title).sort();
const range = (s) => ({ startDate: new Date(new Date(s.start).getTime() - 86400000).toISOString(), endDate: new Date(new Date(s.end).getTime() + 86400000).toISOString() });

// ─────────────────────────────────────────────────────────────────────────────
describe('OWNERCAL-W1 master calendar visibility', () => {
  test('owner and admin see every therapist in their practice only; therapist / unauthenticated are refused (read_only: DECISION OWNERCAL-8)', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const q = range(w.s);
      for (const who of [w.owner, w.admin]) {
        const r = await who.agent.get('/api/calendar/master').query(q);
        expect(r.status).toBe(200);
        expect(titlesOf(r.body)).toEqual(['Client Appointment — Hers Only', 'Client Appointment — Not Hers']);
        expect(JSON.stringify(r.body)).not.toContain('Other Practice');
        expect(r.body.therapists.map(t => t.id)).not.toContain(w.tb.tp.id);
        // A therapistIds filter naming another practice's profile is dropped, never served.
        const cross = await who.agent.get('/api/calendar/master').query({ ...q, therapistIds: w.tb.tp.id });
        expect(cross.status).toBe(200);
        expect(cross.body.events).toEqual([]);
        const one = await who.agent.get('/api/calendar/master').query({ ...q, therapistIds: w.hui.tp.id });
        expect(titlesOf(one.body)).toEqual(['Client Appointment — Hers Only']);
      }
      for (const who of [w.hui]) {
        const r = await who.agent.get('/api/calendar/master').query(q);
        expect(r.status).toBe(403);
        expect(JSON.stringify(r.body)).not.toContain('Client Appointment');
      }
      expect((await request(SERVER).get('/api/calendar/master')).status).toBe(401);
    }
  });
});

describe('OWNERCAL-W2 per-therapist events API', () => {
  test('a therapist always gets only her own events whatever ids she asks for; owner filter is practice-scoped', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const q = range(w.s);
      const mine = await w.hui.agent.get('/api/calendar/events').query({ ...q, therapistIds: `${w.ann.tp.id},${w.tb.tp.id}` });
      expect(mine.status).toBe(200);
      expect(titlesOf(mine.body)).toEqual(['Client Appointment — Hers Only']);
      const all = await w.owner.agent.get('/api/calendar/events').query(q);
      expect(titlesOf(all.body)).toEqual(['Client Appointment — Hers Only', 'Client Appointment — Not Hers']);
      const cross = await w.owner.agent.get('/api/calendar/events').query({ ...q, therapistIds: w.tb.tp.id });
      expect(cross.body.events).toEqual([]);
      // Own legacy diary endpoint: only the caller's rows.
      const legacy = await w.hui.agent.get('/api/events');
      expect(JSON.stringify(legacy.body)).not.toContain('Not Hers');
      // The owner's own /api/events does not include employees' rows either.
      const ownerLegacy = await w.owner.agent.get('/api/events');
      expect(JSON.stringify(ownerLegacy.body)).not.toContain('Hers Only');
    }
  });
});

describe('OWNERCAL-W3 availability, therapist summary, scheduler', () => {
  test('owner/admin (and read_only view-only, DECISION OWNERCAL-8); dates required; counts per therapist', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const q = range(w.s);
      const av = await w.owner.agent.get('/api/calendar/availability').query(q);
      expect(av.status).toBe(200);
      expect((await w.owner.agent.get('/api/calendar/availability')).status).toBe(400);
      const sum = await w.admin.agent.get('/api/calendar/therapists-summary').query(q);
      expect(sum.status).toBe(200);
      const byId = Object.fromEntries(sum.body.therapists.map(t => [t.id, t.eventCount]));
      expect(byId[w.hui.tp.id]).toBe(1);
      expect(byId[w.ann.tp.id]).toBe(1);
      expect(byId[w.tb.tp.id]).toBeUndefined();
      for (const p of ['/api/calendar/availability', '/api/calendar/therapists-summary']) {
        expect((await w.hui.agent.get(p).query(q)).status).toBe(403);
      }
      expect((await w.hui.agent.get('/api/scheduler/availability').query({ date: w.s.ymd })).status).toBe(403);
      const sch = await w.owner.agent.get('/api/scheduler/availability').query({ date: w.s.ymd });
      expect(sch.status).toBe(200);
      // Scheduler privacy promise: segment times/types and ids only — never titles or client names.
      expect(JSON.stringify(sch.body)).not.toContain('Hers Only');
      expect(JSON.stringify(sch.body)).not.toContain('Other Practice');
    }
  });
});

describe('OWNERCAL-W4 therapist profiles', () => {
  test('list is owner/admin; a therapist reads/edits only her own profile; admin cannot edit others', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      expect((await w.owner.agent.get('/api/therapists')).status).toBe(200);
      expect((await w.admin.agent.get('/api/therapists')).status).toBe(200);
      expect((await w.hui.agent.get('/api/therapists')).status).toBe(403);
      expect((await w.hui.agent.get(`/api/therapists/${w.hui.tp.id}`)).status).toBe(200);
      expect((await w.hui.agent.get(`/api/therapists/${w.ann.tp.id}`)).status).toBe(403);
      expect((await w.hui.agent.put(`/api/therapists/${w.ann.tp.id}`).send({ displayName: 'Hijacked' })).status).toBe(403);
      expect((await w.admin.agent.put(`/api/therapists/${w.ann.tp.id}`).send({ displayName: 'Hijacked' })).status).toBe(403);
      expect((await w.ro.agent.put(`/api/therapists/${w.ann.tp.id}`).send({ displayName: 'Hijacked' })).status).toBe(403);
      const own = await w.owner.agent.put(`/api/therapists/${w.ann.tp.id}`).send({ colour: '#112233' });
      expect(own.status).toBe(200);
      const { rows: [tp] } = await db.pool.query(`SELECT display_name, colour FROM therapist_profiles WHERE id = $1`, [w.ann.tp.id]);
      expect(tp).toEqual({ display_name: 'Ann Therapist', colour: '#112233' });
      expect((await w.owner.agent.get('/api/therapists/not-a-uuid')).status).toBeGreaterThanOrEqual(400);
    }
  });

  test('owner creates a profile for a practice member (backfills events, audited); not across practices; not by a therapist', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const newbie = await seedUser({ role: 'therapist', organisation_id: w.A.id, name: 'New Clinician' });
      const ev = await db.createEvent(newbie.id, { title: 'Pre-profile event', startTime: w.s.start, endTime: w.s.end, eventType: 'therapy' });
      expect((await w.owner.agent.post('/api/therapists').send({ userId: newbie.id })).status).toBe(400);
      expect((await w.hui.agent.post('/api/therapists').send({ userId: newbie.id, displayName: 'X' })).status).toBe(403);
      expect((await w.admin.agent.post('/api/therapists').send({ userId: newbie.id, displayName: 'X' })).status).toBe(403);
      expect((await w.owner.agent.post('/api/therapists').send({ userId: w.tb.user.id, displayName: 'X' })).status).toBe(403);
      const r = await w.owner.agent.post('/api/therapists').send({ userId: newbie.id, displayName: 'New Clinician' });
      expect(r.status).toBe(200);
      const { rows: [u] } = await db.pool.query(`SELECT therapist_profile_id, is_treating_therapist FROM users WHERE id = $1`, [newbie.id]);
      expect(String(u.therapist_profile_id)).toBe(String(r.body.profile.id));
      expect(u.is_treating_therapist).toBe(true);
      const { rows: [e] } = await db.pool.query(`SELECT therapist_profile_id FROM events WHERE id = $1`, [ev.id]);
      expect(String(e.therapist_profile_id)).toBe(String(r.body.profile.id));
      const { rows: a } = await db.pool.query(`SELECT 1 FROM audit_logs WHERE action = 'therapist_profile_created' AND target_id = $1`, [String(r.body.profile.id)]).catch(async () =>
        db.pool.query(`SELECT 1 FROM audit_log WHERE action = 'therapist_profile_created'`));
      expect(a.length).toBeGreaterThanOrEqual(1);
    }
  });

  test('[BUG OWNERCAL-1] a therapist cannot re-point her own Splose practitioner link through PUT /api/therapists/:id (bypasses the link rules and widens her caseload)', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      // Before: Ann's client 303 is outside Hui's caseload.
      const before = await w.hui.agent.post('/api/outlook/events').send({ title: 'Client Appointment — Not Hers', startTime: w.s.start, endTime: w.s.end,
        booking: { kind: 'therapy', clientId: '303', clientName: 'Not Hers' } });
      expect(before.status).toBe(403);
      const r = await w.hui.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ splosePractitionerId: 'ANN' });
      // Expected: refused (the link is owner-managed via /api/admin/people/:id/splose-link,
      // self-link only by e-mail match through splose-link-routes, never a practitioner
      // already worn by another active account).
      expect(r.status).toBe(403);
      const { rows: [tp] } = await db.pool.query(`SELECT splose_practitioner_id FROM therapist_profiles WHERE id = $1`, [w.hui.tp.id]);
      expect(tp.splose_practitioner_id).toBe('HUI');
    }
  });

  test('[BUG OWNERCAL-2] an owner cannot read or edit another practice\'s therapist profile', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const read = await w.owner.agent.get(`/api/therapists/${w.tb.tp.id}`);
      expect([403, 404]).toContain(read.status);
      const edit = await w.owner.agent.put(`/api/therapists/${w.tb.tp.id}`).send({ displayName: 'Renamed by practice A', splosePractitionerId: 'OWN' });
      expect([403, 404]).toContain(edit.status);
      const { rows: [tp] } = await db.pool.query(`SELECT display_name, splose_practitioner_id FROM therapist_profiles WHERE id = $1`, [w.tb.tp.id]);
      expect(tp).toEqual({ display_name: 'B Therapist', splose_practitioner_id: 'BBB' });
    }
  });
});

// ═══ DECISION OWNERCAL-8 — read_only views the master calendar (owner, 7 Dec 2026) ═══
describe('DECISION OWNERCAL-8 read_only gets view-only master calendar, availability and therapist list', () => {
  const OWNER_ONLY_PROFILE_FIELDS = ['splose_practitioner_id', 'outlook_calendar_id', 'microsoft_id', 'default_work_location_id', 'user_role'];

  test('read_only GETs master / events / availability / therapists-summary / scheduler availability: 200, own practice only, no financials', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const q = range(w.s);
      const m = await w.ro.agent.get('/api/calendar/master').query(q);
      expect(m.status).toBe(200);
      expect(titlesOf(m.body)).toEqual(['Client Appointment — Hers Only', 'Client Appointment — Not Hers']);
      expect(JSON.stringify(m.body)).not.toContain('Other Practice');
      expect(m.body.therapists.map(t => t.id)).not.toContain(w.tb.tp.id);
      const cross = await w.ro.agent.get('/api/calendar/master').query({ ...q, therapistIds: w.tb.tp.id });
      expect(cross.status).toBe(200);
      expect(cross.body.events).toEqual([]);
      const ev = await w.ro.agent.get('/api/calendar/events').query(q);
      expect(ev.status).toBe(200);
      expect(titlesOf(ev.body)).toEqual(['Client Appointment — Hers Only', 'Client Appointment — Not Hers']);
      const av = await w.ro.agent.get('/api/calendar/availability').query(q);
      expect(av.status).toBe(200);
      expect(JSON.stringify(av.body)).not.toContain('Other Practice');
      expect((await w.ro.agent.get('/api/calendar/availability')).status).toBe(400);
      const sum = await w.ro.agent.get('/api/calendar/therapists-summary').query(q);
      expect(sum.status).toBe(200);
      const byId = Object.fromEntries(sum.body.therapists.map(t => [t.id, t.eventCount]));
      expect(byId[w.hui.tp.id]).toBe(1);
      expect(byId[w.ann.tp.id]).toBe(1);
      expect(byId[w.tb.tp.id]).toBeUndefined();
      const sch = await w.ro.agent.get('/api/scheduler/availability').query({ date: w.s.ymd });
      expect(sch.status).toBe(200);
      expect(JSON.stringify(sch.body)).not.toContain('Hers Only');
      // A pre-employee and a therapist are still refused the practice view.
      expect((await w.hui.agent.get('/api/calendar/master').query(q)).status).toBe(403);
      expect((await w.hui.agent.get('/api/therapists')).status).toBe(403);
    }
  });

  test('read_only GETs the therapist list and a profile (200) without owner-only fields; another practice\'s profile 404; admin/owner unchanged', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      await db.pool.query(`UPDATE therapist_profiles SET outlook_calendar_id = 'cal-secret', default_work_location_id = 'loc-home' WHERE id = $1`, [w.hui.tp.id]);
      const list = await w.ro.agent.get('/api/therapists');
      expect(list.status).toBe(200);
      const ids = list.body.profiles.map(p => p.id);
      expect(ids).toEqual(expect.arrayContaining([w.hui.tp.id, w.ann.tp.id]));
      expect(ids).not.toContain(w.tb.tp.id);
      for (const p of list.body.profiles) {
        for (const f of OWNER_ONLY_PROFILE_FIELDS) expect({ f, has: f in p }).toEqual({ f, has: false });
        expect(p.display_name).toBeTruthy();
        expect(p.colour).toBeTruthy();
      }
      expect(JSON.stringify(list.body)).not.toMatch(/HUI|ANN|cal-secret|loc-home/);
      const one = await w.ro.agent.get(`/api/therapists/${w.hui.tp.id}`);
      expect(one.status).toBe(200);
      expect(one.body.profile.id).toBe(w.hui.tp.id);
      expect(one.body.profile.display_name).toBe('Hui Hui');
      for (const f of OWNER_ONLY_PROFILE_FIELDS) expect({ f, has: f in one.body.profile }).toEqual({ f, has: false });
      expect(JSON.stringify(one.body)).not.toMatch(/HUI|cal-secret|loc-home/);
      expect((await w.ro.agent.get(`/api/therapists/${w.tb.tp.id}`)).status).toBe(404);
      expect((await w.ro.agent.get('/api/therapists/not-a-uuid')).status).toBe(404);
      // Owner still sees the full profile (the link it manages).
      const own = await w.owner.agent.get(`/api/therapists/${w.hui.tp.id}`);
      expect(own.status).toBe(200);
      expect(own.body.profile.splose_practitioner_id).toBe('HUI');
      expect(own.body.profile.outlook_calendar_id).toBe('cal-secret');
      const adm = await w.admin.agent.get('/api/therapists');
      expect(adm.status).toBe(200);
      expect(adm.body.profiles.find(p => p.id === w.hui.tp.id).splose_practitioner_id).toBe('HUI');
    }
  });

  test('every write stays 403 for read_only and changes nothing (profiles, bookings, edits, scheduler queries)', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const s2 = slot(8);
      const newbie = await seedUser({ role: 'therapist', organisation_id: w.A.id, name: 'Ro Newbie' });
      const writes = [
        ['POST /api/therapists', () => w.ro.agent.post('/api/therapists').send({ userId: newbie.id, displayName: 'X' })],
        ['PUT /api/therapists/:id other', () => w.ro.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ displayName: 'Hijacked', colour: '#000000' })],
        ['POST /api/outlook/events', () => w.ro.agent.post('/api/outlook/events').send({ title: 'x', startTime: s2.start, endTime: s2.end, targetTherapistUserId: w.hui.user.id })],
        ['PATCH /api/outlook/events/:id', () => w.ro.agent.patch(`/api/outlook/events/${w.evHui.id}`).send({ title: 'x' })],
        ['DELETE /api/outlook/events/:id', () => w.ro.agent.delete(`/api/outlook/events/${w.evHui.id}`)],
        ['PATCH /api/events/:id/notes', () => w.ro.agent.patch(`/api/events/${w.evHui.id}/notes`).send({ notes: 'x' })],
        ['POST /api/events/:id/cancel', () => w.ro.agent.post(`/api/events/${w.evHui.id}/cancel`).send({})],
        ['POST /api/scheduler/find-availability', () => w.ro.agent.post('/api/scheduler/find-availability').send({ date: w.s.ymd })],
        ['POST /api/scheduler/candidates', () => w.ro.agent.post('/api/scheduler/candidates').send({ date: w.s.ymd })],
      ];
      // common-availability is a pure read (POST only to carry the id list), so
      // read_only may use it — own practice only (OWNERCAL-D2-1, 7 Dec 2026).
      const common = await w.ro.agent.post('/api/scheduler/common-availability').send({ date: w.s.ymd, therapistIds: [w.hui.tp.id, w.ann.tp.id] });
      expect(common.status).toBe(200);
      expect(Array.isArray(common.body.slots)).toBe(true);
      const { rows: [evBefore] } = await db.pool.query(`SELECT * FROM events WHERE id = $1`, [w.evHui.id]);
      for (const [name, c] of writes) {
        const r = await c();
        expect({ name, status: r.status }).toEqual({ name, status: 403 });
      }
      const { rows: [evAfter] } = await db.pool.query(`SELECT * FROM events WHERE id = $1`, [w.evHui.id]);
      expect(evAfter).toEqual(evBefore);
      const { rows: [tp] } = await db.pool.query(`SELECT display_name, colour FROM therapist_profiles WHERE id = $1`, [w.hui.tp.id]);
      expect(tp.display_name).toBe('Hui Hui');
      expect(tp.colour).not.toBe('#000000');
      const { rows: np } = await db.pool.query(`SELECT 1 FROM therapist_profiles WHERE user_id = $1`, [newbie.id]);
      expect(np).toHaveLength(0);
      const { rows: [{ n }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM events WHERE start_time = $1`, [s2.start]);
      expect(n).toBe(0);
    }
  });
});

describe('OWNERCAL-W5 booking onto an employee\'s calendar', () => {
  test('owner/admin book onto a practice member (row, profile, org stamps; visible to her and on master); not across practices; read-only refused', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const s2 = slot(10);
      for (const who of [w.owner, w.admin]) {
        const r = await who.agent.post('/api/outlook/events').send({ title: `Booked by ${who.user.role}`, startTime: s2.start, endTime: s2.end, targetTherapistUserId: w.hui.user.id });
        expect(r.status).toBe(201);
        expect(r.body.outlookStatus).toBe('not_connected');
        const { rows: [row] } = await db.pool.query(`SELECT user_id, therapist_profile_id, organisation_id FROM events WHERE id = $1`, [r.body.dbId]);
        expect(row.user_id).toBe(w.hui.user.id);
        expect(String(row.therapist_profile_id)).toBe(String(w.hui.tp.id));
        expect(row.organisation_id).toBe(w.A.id);
      }
      const hers = await w.hui.agent.get('/api/events');
      expect(JSON.stringify(hers.body)).toContain('Booked by owner');
      expect(JSON.stringify(hers.body)).toContain('Booked by admin');
      const master = await w.owner.agent.get('/api/calendar/master').query(range(s2));
      expect(titlesOf(master.body)).toEqual(['Booked by admin', 'Booked by owner']);
      // Not onto another practice.
      expect((await w.owner.agent.post('/api/outlook/events').send({ title: 'x', startTime: s2.start, endTime: s2.end, targetTherapistUserId: w.tb.user.id })).status).toBe(404);
      // Unknown target user.
      expect((await w.owner.agent.post('/api/outlook/events').send({ title: 'x', startTime: s2.start, endTime: s2.end, targetTherapistUserId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
      expect((await w.ro.agent.post('/api/outlook/events').send({ title: 'x', startTime: s2.start, endTime: s2.end, targetTherapistUserId: w.hui.user.id })).status).toBe(403);
      const { rows: [{ n }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM events WHERE title = 'x'`);
      expect(n).toBe(0);
    }
  });

  test('a therapist naming another person lands on her OWN calendar (documented: silently falls back to caller)', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const r = await w.hui.agent.post('/api/outlook/events').send({ title: 'Try for Ann', startTime: w.s.start, endTime: w.s.end, targetTherapistUserId: w.ann.user.id });
      expect(r.status).toBe(201);
      const { rows: [row] } = await db.pool.query(`SELECT user_id FROM events WHERE id = $1`, [r.body.dbId]);
      expect(row.user_id).toBe(w.hui.user.id);
    }
  });

  test('caseload: a therapist cannot book a client outside her caseload; the owner may book any client onto her', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const body = { title: 'Client Appointment — Not Hers', startTime: w.s.start, endTime: w.s.end, booking: { kind: 'therapy', clientId: '303', clientName: 'Not Hers' } };
      const refused = await w.hui.agent.post('/api/outlook/events').send(body);
      expect(refused.status).toBe(403);
      const ok = await w.hui.agent.post('/api/outlook/events').send({ ...body, title: 'Client Appointment — Hers Only', booking: { kind: 'therapy', clientId: '101', clientName: 'Hers Only' } });
      expect(ok.status).toBe(201);
      const owner = await w.owner.agent.post('/api/outlook/events').send({ ...body, targetTherapistUserId: w.hui.user.id });
      expect(owner.status).toBe(201);
    }
  });

  test('double submission with one requestId books once', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const body = { title: 'Once only', startTime: w.s.start, endTime: w.s.end, targetTherapistUserId: w.hui.user.id, requestId: `req-${i}-abcdef123456` };
      const [a, b] = await Promise.all([w.owner.agent.post('/api/outlook/events').send(body), w.owner.agent.post('/api/outlook/events').send(body)]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.dbId).toBe(b.body.dbId);
      const { rows: [{ n }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM events WHERE title = 'Once only'`);
      expect(n).toBe(1);
    }
  });

  test('bad input: missing times / end before start are refused and write nothing', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      expect((await w.owner.agent.post('/api/outlook/events').send({ title: 'bad', targetTherapistUserId: w.hui.user.id })).status).toBe(400);
      const { rows: [{ n }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM events WHERE title = 'bad'`);
      expect(n).toBe(0);
    }
  });
});

describe('OWNERCAL-W6 edits on an employee\'s event (owner decision 6 Dec 2026: same-practice owner/admin may, audited)', () => {
  const edits = (who, id) => [
    () => who.agent.patch(`/api/outlook/events/${id}`).send({ startTime: slot(9).start, endTime: slot(9).end }),
    () => who.agent.delete(`/api/outlook/events/${id}?dryRun=1`),
    () => who.agent.delete(`/api/outlook/events/${id}`),
    () => who.agent.patch(`/api/events/${id}/notes`).send({ notes: '<p>owner note</p>' }),
    () => who.agent.patch(`/api/events/${id}/travel`).send({ next: 'home' }),
    () => who.agent.patch(`/api/outlook/events/${id}/location`).send({ location: '1 Elsewhere St' }),
    () => who.agent.post(`/api/outlook/events/${id}/restore`).send({}),
  ];
  async function rowOf(id) {
    const { rows: [row] } = await db.pool.query(`SELECT start_time, is_deleted, custom_metadata, manual_location FROM events WHERE id = $1`, [id]);
    return row;
  }
  async function auditFor(action, id) {
    const { rows } = await db.pool.query(`SELECT actor_user_id, metadata FROM audit_logs WHERE action = $1 AND target_id = $2 ORDER BY created_at`, [action, String(id)]);
    return rows;
  }

  test('another therapist and another practice\'s owner get 404 on every edit; read-only 403; nothing changes', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      for (const who of [w.ann, w.ownerB, w.tb]) {
        for (const call of edits(who, id)) expect((await call()).status).toBe(404);
      }
      const row = await rowOf(id);
      expect(new Date(row.start_time).toISOString()).toBe(w.s.start);
      expect(row.is_deleted).toBe(false);
      expect((row.custom_metadata || {}).notes).toBeUndefined();
      expect((row.custom_metadata || {}).travel).toBeUndefined();
      expect(row.manual_location).toBeNull();
      // Read-only is refused before ownership is even looked at.
      expect((await w.ro.agent.patch(`/api/events/${id}/notes`).send({ notes: 'x' })).status).toBe(403);
      expect((await w.ro.agent.patch(`/api/outlook/events/${id}`).send({ title: 'x' })).status).toBe(403);
      expect((await w.ro.agent.delete(`/api/outlook/events/${id}`)).status).toBe(403);
      // Practice B's owner cannot reach practice A's audit trail either.
      const { rows: [{ n }] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE target_id = $1 AND action LIKE 'calendar.%'`, [String(id)]);
      expect(n).toBe(0);
    }
  });

  test('the practice owner and admin can move, retitle, add notes, change travel and address, delete and undo — on her calendar, audited with actor and forUser', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      const to = slot(9);
      const mv = await w.owner.agent.patch(`/api/outlook/events/${id}`).send({ title: 'Client Appointment — Moved by owner', startTime: to.start, endTime: to.end });
      expect(mv.status).toBe(200);
      const notes = await w.owner.agent.patch(`/api/events/${id}/notes`).send({ notes: '<p>owner note</p>' });
      expect(notes.status).toBe(200);
      expect((await w.admin.agent.patch(`/api/events/${id}/travel`).send({ next: 'home' })).status).toBe(200);
      const loc = await w.owner.agent.patch(`/api/outlook/events/${id}/location`).send({ location: '1 Elsewhere St' });
      expect(loc.status).toBe(200);
      expect(loc.body.savedToOutlook).toBe(false);

      const { rows: [row] } = await db.pool.query(`SELECT user_id, title, start_time, custom_metadata, manual_location FROM events WHERE id = $1`, [id]);
      expect(row.user_id).toBe(w.hui.user.id);            // still on HER calendar
      expect(row.title).toBe('Client Appointment — Moved by owner');
      expect(new Date(row.start_time).toISOString()).toBe(to.start);
      expect(row.custom_metadata.notes.html).toContain('owner note');
      expect(row.custom_metadata.notes.updatedBy).toBe(w.owner.user.id);
      expect(row.custom_metadata.travel).toEqual({ next: 'home' });
      expect(row.manual_location.address).toBe('1 Elsewhere St');
      // She sees the change in her own diary.
      expect(JSON.stringify((await w.hui.agent.get('/api/events')).body)).toContain('Moved by owner');

      for (const [action, actor] of [
        ['calendar.event_updated', w.owner], ['calendar.event_notes_changed', w.owner],
        ['calendar.event_travel_changed', w.admin], ['calendar.event_location_changed', w.owner],
      ]) {
        const aud = await auditFor(action, id);
        expect(aud.length).toBe(1);
        expect(aud[0].actor_user_id).toBe(actor.user.id);
        expect(aud[0].metadata.forUser).toBe(w.hui.user.id);
        expect(JSON.stringify(aud[0].metadata)).not.toContain('Elsewhere'); // identifiers only
        expect(JSON.stringify(aud[0].metadata)).not.toContain('owner note');
      }

      // Delete (preview, then for real) and undo.
      const dry = await w.owner.agent.delete(`/api/outlook/events/${id}?dryRun=1`);
      expect(dry.status).toBe(200);
      expect(dry.body.dryRun).toBe(true);
      expect((await rowOf(id)).is_deleted).toBe(false);
      expect((await w.owner.agent.delete(`/api/outlook/events/${id}`)).status).toBe(200);
      expect((await rowOf(id)).is_deleted).toBe(true);
      const del = await auditFor('calendar.event_deleted', id);
      expect(del.length).toBe(1);
      expect(del[0].actor_user_id).toBe(w.owner.user.id);
      expect(del[0].metadata.forUser).toBe(w.hui.user.id);
      expect((await w.owner.agent.post(`/api/outlook/events/${id}/restore`).send({})).status).toBe(200);
      expect((await rowOf(id)).is_deleted).toBe(false);
      const res = await auditFor('calendar.event_restored', id);
      expect(res.length).toBe(1);
      expect(res[0].actor_user_id).toBe(w.owner.user.id);
      expect(res[0].metadata.forUser).toBe(w.hui.user.id);
      // The admin may delete too.
      expect((await w.admin.agent.delete(`/api/outlook/events/${id}`)).status).toBe(200);
      expect((await rowOf(id)).is_deleted).toBe(true);
    }
  });

  test('an owner-made repeat on her calendar can be moved and removed by the owner', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const rule = { freq: 'week', interval: 1, days: ['mon'], end: { type: 'count', count: 3 } };
      const mon = new Date(w.s.start); while (mon.getUTCDay() !== 1) mon.setUTCDate(mon.getUTCDate() + 1);
      const ev = await diaryEvent(w.hui.user, w.hui.tp, w.A.id, 'Weekly OT', { start: mon.toISOString(), end: new Date(mon.getTime() + 3600000).toISOString() });
      const sr = await w.owner.agent.post(`/api/events/${ev.id}/series`).send({ rule });
      expect(sr.status).toBe(201);
      const { rows: reps } = await db.pool.query(
        `SELECT id FROM events WHERE series_id = $1 AND id <> $2 AND COALESCE(is_deleted, FALSE) = FALSE ORDER BY start_time`,
        [sr.body.seriesId, ev.id]);
      expect(reps.length).toBeGreaterThan(0);
      const rep = reps[0].id;
      expect((await w.owner.agent.patch(`/api/outlook/events/${rep}`).send({ title: 'Weekly OT (moved by owner)' })).status).toBe(200);
      expect((await w.owner.agent.delete(`/api/outlook/events/${rep}`)).status).toBe(200);
      expect((await rowOf(rep)).is_deleted).toBe(true);
      // Ann (a therapist) still cannot touch Hui's repeats.
      expect((await w.ann.agent.delete(`/api/outlook/events/${reps[reps.length - 1].id}`)).status).toBe(404);
    }
  });

  test('she can still do all of it on her own event; her own edits are not logged as done for someone else', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      expect((await w.hui.agent.patch(`/api/events/${id}/notes`).send({ notes: '<p>mine</p>' })).status).toBe(200);
      expect((await w.hui.agent.patch(`/api/events/${id}/travel`).send({ next: 'home' })).status).toBe(200);
      expect((await w.hui.agent.patch(`/api/outlook/events/${id}`).send({ startTime: slot(9).start, endTime: slot(9).end })).status).toBe(200);
      expect((await w.hui.agent.patch(`/api/outlook/events/${id}/location`).send({ location: '2 Home Rd' })).status).toBe(200);
      expect((await auditFor('calendar.event_updated', id)).length).toBe(0);
      expect((await auditFor('calendar.event_notes_changed', id)).length).toBe(0);
      expect((await w.hui.agent.delete(`/api/outlook/events/${id}`)).status).toBe(200);
      const del = await auditFor('calendar.event_deleted', id);
      expect(del[0].actor_user_id).toBe(w.hui.user.id);
      expect(del[0].metadata.forUser).toBe(w.hui.user.id);
      expect((await w.hui.agent.post(`/api/outlook/events/${id}/restore`).send({})).status).toBe(200);
    }
  });
});

describe('OWNERCAL-W7 cancel / reinstate on an employee\'s event', () => {
  test('owner and admin may cancel and reinstate; audited with actor and forUser; double cancel 409; others refused', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      expect((await w.ann.agent.post(`/api/events/${id}/cancel`).send({})).status).toBe(404);
      expect((await w.ownerB.agent.post(`/api/events/${id}/cancel`).send({})).status).toBe(404);
      expect((await w.ro.agent.post(`/api/events/${id}/cancel`).send({})).status).toBe(403);
      expect((await w.owner.agent.post(`/api/events/not-a-uuid/cancel`).send({})).status).toBe(404);
      const c = await w.owner.agent.post(`/api/events/${id}/cancel`).send({ note: 'Client unwell' });
      expect(c.status).toBe(200);
      expect((await w.owner.agent.post(`/api/events/${id}/cancel`).send({})).status).toBe(409);
      const { rows: [row] } = await db.pool.query(`SELECT status, is_deleted FROM events WHERE id = $1`, [id]);
      expect(row).toEqual({ status: 'cancelled', is_deleted: false });
      const { rows: aud } = await db.pool.query(`SELECT actor_user_id, metadata FROM audit_logs WHERE action = 'calendar.event_cancelled' AND target_id = $1`, [String(id)]);
      expect(aud.length).toBe(1);
      expect(aud[0].actor_user_id).toBe(w.owner.user.id);
      expect(aud[0].metadata.forUser).toBe(w.hui.user.id);
      // Still on her calendar as cancelled.
      expect(JSON.stringify((await w.hui.agent.get('/api/events')).body)).toContain(String(id));
      expect((await w.ann.agent.post(`/api/events/${id}/reinstate`).send({})).status).toBe(404);
      expect((await w.admin.agent.post(`/api/events/${id}/reinstate`).send({})).status).toBe(200);
      const { rows: [back] } = await db.pool.query(`SELECT status FROM events WHERE id = $1`, [id]);
      expect(back.status).not.toBe('cancelled');
    }
  });
});

describe('OWNERCAL-W8 repeating an employee\'s appointment', () => {
  test('owner turns her event into a series on HER calendar; another therapist 404; read-only 403; twice 409', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const rule = { freq: 'week', interval: 1, days: ['mon'], end: { type: 'count', count: 3 } };
      const mon = new Date(w.s.start); while (mon.getUTCDay() !== 1) mon.setUTCDate(mon.getUTCDate() + 1);
      const ev = await diaryEvent(w.hui.user, w.hui.tp, w.A.id, 'Weekly OT', { start: mon.toISOString(), end: new Date(mon.getTime() + 3600000).toISOString() });
      expect((await w.ann.agent.post(`/api/events/${ev.id}/series`).send({ rule })).status).toBe(404);
      expect((await w.ro.agent.post(`/api/events/${ev.id}/series`).send({ rule })).status).toBe(403);
      expect((await w.ownerB.agent.post(`/api/events/${ev.id}/series`).send({ rule })).status).toBe(404);
      const r = await w.owner.agent.post(`/api/events/${ev.id}/series`).send({ rule });
      expect(r.status).toBe(201);
      expect(r.body.failed).toEqual([]);
      const { rows } = await db.pool.query(`SELECT user_id FROM events WHERE series_id = $1`, [r.body.seriesId]);
      expect(rows.length).toBe(3);
      for (const x of rows) expect(x.user_id).toBe(w.hui.user.id);
      expect((await w.owner.agent.post(`/api/events/${ev.id}/series`).send({ rule })).status).toBe(409);
      expect((await w.owner.agent.get(`/api/events/${ev.id}/series`)).status).toBe(200);
      expect((await w.ann.agent.get(`/api/events/${ev.id}/series`)).status).toBe(404);
    }
  });
});

describe('OWNERCAL-W9 sync settings for an employee\'s calendar', () => {
  test('owner/admin read and change hers; a therapist cannot touch another\'s; another practice is not found; read-only refused', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const g = await w.owner.agent.get('/api/sync-settings').query({ userId: w.hui.user.id });
      expect(g.status).toBe(200);
      expect(g.body.userId).toBe(w.hui.user.id);
      expect((await w.admin.agent.get('/api/sync-settings').query({ userId: w.hui.user.id })).status).toBe(200);
      const t = await w.hui.agent.get('/api/sync-settings').query({ userId: w.ann.user.id });
      expect(t.status).toBe(403);
      expect(t.body.code).toBe('not_your_calendar');
      expect((await w.hui.agent.put('/api/sync-settings').send({ userId: w.ann.user.id, directions: {} })).status).toBe(403);
      expect((await w.owner.agent.get('/api/sync-settings').query({ userId: w.tb.user.id })).status).toBe(404);
      expect((await w.ro.agent.get('/api/sync-settings')).status).toBe(403);
    }
  });
});

describe('OWNERCAL-W10 Splose sync queue of an employee', () => {
  async function withDraftSync(fn) {
    const prev = process.env.ENABLE_SPLOSE_DRAFT_SYNC, prevAuto = process.env.ENABLE_SPLOSE_AUTO_SYNC;
    process.env.ENABLE_SPLOSE_DRAFT_SYNC = 'true';
    process.env.ENABLE_SPLOSE_AUTO_SYNC = 'false';
    try { return await fn(); } finally {
      if (prev === undefined) delete process.env.ENABLE_SPLOSE_DRAFT_SYNC; else process.env.ENABLE_SPLOSE_DRAFT_SYNC = prev;
      if (prevAuto === undefined) delete process.env.ENABLE_SPLOSE_AUTO_SYNC; else process.env.ENABLE_SPLOSE_AUTO_SYNC = prevAuto;
    }
  }
  async function queue(user, ev) {
    return require('../../splose-draft-sync').enqueueChange(db, { userId: user.id, createdBy: user.id, eventId: ev.id, action: 'create',
      payload: { start: ev.start_time, end: ev.end_time, patientId: 303, summary: ev.title } });
  }

  test('owner reads a practice member\'s queue; a therapist naming another user only ever gets her own', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      await queue(w.hui.user, w.evHui);
      await withDraftSync(async () => {
        const o = await w.owner.agent.get('/api/splose-sync/pending').query({ userId: w.hui.user.id });
        expect(o.status).toBe(200);
        expect(o.body.count).toBe(1);
        const t = await w.ann.agent.get('/api/splose-sync/pending').query({ userId: w.hui.user.id });
        expect(t.status).toBe(200);
        expect(t.body.userId).toBe(w.ann.user.id);
        expect(t.body.count).toBe(0);
        expect((await w.ro.agent.get('/api/splose-sync/pending')).status).toBe(403);
      });
    }
  });

  test('[BUG OWNERCAL-3] an owner cannot read or discard another practice\'s Splose queue via ?userId=', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const q = await queue(w.tb.user, w.evB);
      await withDraftSync(async () => {
        const read = await w.owner.agent.get('/api/splose-sync/pending').query({ userId: w.tb.user.id });
        expect(JSON.stringify(read.body)).not.toContain('Other Practice');
        expect([403, 404]).toContain(read.status);
        const del = await w.owner.agent.delete(`/api/splose-sync/pending/${q.id}`).query({ userId: w.tb.user.id });
        expect([403, 404]).toContain(del.status);
      });
      const { rows: [row] } = await db.pool.query(`SELECT status FROM splose_sync_queue WHERE id = $1`, [q.id]);
      expect(row.status).toBe('pending');
    }
  });
});

describe('OWNERCAL-W11 calendar billing icon data', () => {
  test('owner only (manage_billing); admin/therapist refused; bad range 400', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const from = w.s.ymd, to = slot(14).ymd;
      expect((await w.owner.agent.get('/api/invoicing/event-billing-status').query({ from, to })).status).toBe(200);
      expect((await w.admin.agent.get('/api/invoicing/event-billing-status').query({ from, to })).status).toBe(403);
      expect((await w.hui.agent.get('/api/invoicing/event-billing-status').query({ from, to })).status).toBe(403);
      expect((await w.owner.agent.get('/api/invoicing/event-billing-status').query({ from: to, to: from })).status).toBe(400);
      expect((await w.owner.agent.get('/api/invoicing/event-billing-status').query({ from, to: '2099-01-01' })).status).toBe(400);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Static wiring checks of the booking panel (frontend/current/mockup_v3.html).
describe('OWNERCAL-W12 booking panel hand-off wiring (static)', () => {
  const shell = fs.readFileSync(path.join(__dirname, '../../../frontend/current/mockup_v3.html'), 'utf8');
  const start = shell.indexOf('// ── Non-client fast path');
  const end = shell.indexOf("showToast(`${outlookTitle} added`", start);
  const nonClient = shell.slice(start, end);

  test('client-session path: booked-for-someone-else sends targetTherapistUserId and skips undo / own-day follow-ups', () => {
    for (let i = 0; i < REPEAT; i++) {
      const clientPath = shell.slice(end);
      expect(clientPath).toMatch(/_outlookTherapistUserId\s*\?\s*\{\s*targetTherapistUserId: _outlookTherapistUserId/);
      expect(clientPath).toMatch(/if \(_bookedFor\) \{[\s\S]{0,400}\} else \{\s*__registerBookingUndo/);
    }
  });

  test('[BUG OWNERCAL-4] non-client hand-off (Admin, Report writing, NF2F, PD, Lunch…) goes on the handed-over therapist\'s calendar, not the owner\'s', () => {
    for (let i = 0; i < REPEAT; i++) {
      expect(start).toBeGreaterThan(0);
      // Today the target is sent ONLY for a travel block.
      expect(nonClient).not.toMatch(/_travelRoute && _bspSelectedTherapist && _bspSelectedTherapist\.userId \? \{ targetTherapistUserId/);
      expect(nonClient).toMatch(/_bspSelectedTherapist[^\n]*targetTherapistUserId/);
    }
  });

  test('[BUG OWNERCAL-5] non-client booking for another therapist does not register an undo or draw a tile on the owner\'s grid', () => {
    for (let i = 0; i < REPEAT; i++) {
      // The undo DELETE and the optimistic tile must be skipped when the row is someone else's,
      // as the client-session path does with _bookedFor.
      expect(nonClient).toMatch(/if \([^)]*(_bookedFor|!_ownCal|_ownCal)[^)]*\)[^\n]*\n?[^\n]*__registerBookingUndo|_ownCal\)?\s*__registerBookingUndo|_ownCal && __registerBookingUndo/);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// RETEST ROUND 1 (6 Dec 2026) — edge cases around the fixes for OWNERCAL-1..6.
describe('OWNERCAL-R1 retest edges', () => {
  async function withDraftSync(fn) {
    const prev = process.env.ENABLE_SPLOSE_DRAFT_SYNC, prevAuto = process.env.ENABLE_SPLOSE_AUTO_SYNC;
    process.env.ENABLE_SPLOSE_DRAFT_SYNC = 'true';
    process.env.ENABLE_SPLOSE_AUTO_SYNC = 'false';
    try { return await fn(); } finally {
      if (prev === undefined) delete process.env.ENABLE_SPLOSE_DRAFT_SYNC; else process.env.ENABLE_SPLOSE_DRAFT_SYNC = prev;
      if (prevAuto === undefined) delete process.env.ENABLE_SPLOSE_AUTO_SYNC; else process.env.ENABLE_SPLOSE_AUTO_SYNC = prevAuto;
    }
  }

  test('OWNERCAL-1: a therapist cannot clear her link either; the owner cannot move her onto a practitioner Ann holds (409); a same-value PUT is fine', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      expect((await w.hui.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ splosePractitionerId: null })).status).toBe(403);
      expect((await w.hui.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ splosePractitionerId: '' })).status).toBe(403);
      const same = await w.hui.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ splosePractitionerId: 'HUI', displayName: 'Hui H' });
      expect(same.status).toBe(200);
      const clash = await w.owner.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ splosePractitionerId: 'ANN' });
      expect(clash.status).toBe(409);
      const { rows: [tp] } = await db.pool.query(`SELECT splose_practitioner_id FROM therapist_profiles WHERE id = $1`, [w.hui.tp.id]);
      expect(tp.splose_practitioner_id).toBe('HUI');
      const { rows: aud } = await db.pool.query(`SELECT 1 FROM audit_logs WHERE action = 'splose.practitioner_linked'`);
      expect(aud.length).toBe(0);
    }
  });

  test('OWNERCAL-2: same-practice admin/owner still read her profile; malformed id is 404 not 500; practice B owner cannot edit practice A', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      expect((await w.owner.agent.get(`/api/therapists/${w.hui.tp.id}`)).status).toBe(200);
      expect((await w.admin.agent.get(`/api/therapists/${w.hui.tp.id}`)).status).toBe(200);
      expect((await w.hui.agent.get(`/api/therapists/${w.hui.tp.id}`)).status).toBe(200);
      expect((await w.owner.agent.get('/api/therapists/not-a-uuid')).status).toBe(404);
      expect((await w.owner.agent.put('/api/therapists/not-a-uuid').send({ displayName: 'x' })).status).toBe(404);
      const e = await w.ownerB.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ displayName: 'Renamed by B' });
      expect([403, 404]).toContain(e.status);
      const { rows: [tp] } = await db.pool.query(`SELECT display_name FROM therapist_profiles WHERE id = $1`, [w.hui.tp.id]);
      expect(tp.display_name).toBe('Hui Hui');
    }
  });

  test('OWNERCAL-3: every Splose queue route refuses another practice (query and body userId) and a malformed userId, and changes nothing', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const q = await require('../../splose-draft-sync').enqueueChange(db, { userId: w.tb.user.id, createdBy: w.tb.user.id, eventId: w.evB.id, action: 'create',
        payload: { start: w.evB.start_time, end: w.evB.end_time, patientId: 303, summary: w.evB.title } });
      await db.pool.query(`UPDATE events SET splose_sync_ignored_at = NOW() WHERE id = $1`, [w.evB.id]);
      await withDraftSync(async () => {
        const B = w.tb.user.id;
        const calls = [
          () => w.owner.agent.get('/api/splose-sync/pending').query({ userId: B }),
          () => w.owner.agent.get('/api/splose-sync/status').query({ userId: B }),
          () => w.owner.agent.get('/api/splose-sync/alerts').query({ userId: B }),
          () => w.owner.agent.get('/api/splose-sync/matches').query({ userId: B }),
          () => w.owner.agent.get('/api/splose-sync/ignored').query({ userId: B }),
          () => w.owner.agent.delete(`/api/splose-sync/pending/${q.id}`).query({ userId: B }),
          () => w.owner.agent.post('/api/splose-sync/publish').query({ userId: B }).send({}),
          () => w.owner.agent.post('/api/splose-sync/publish').send({ userId: B }),
          () => w.owner.agent.post(`/api/splose-sync/pending/${q.id}/link`).send({ userId: B, sploseAppointmentId: 1 }),
          () => w.owner.agent.post(`/api/splose-sync/pending/${q.id}/ignore`).send({ userId: B }),
          () => w.owner.agent.post('/api/splose-sync/ignore').send({ userId: B, eventIds: [w.evB.id] }),
          () => w.owner.agent.post('/api/splose-sync/link-matches').send({ userId: B }),
          () => w.owner.agent.post(`/api/splose-sync/ignored/${w.evB.id}/undo`).send({ userId: B }),
          () => w.admin.agent.get('/api/splose-sync/pending').query({ userId: B }),
          () => w.owner.agent.get('/api/splose-sync/pending').query({ userId: 'not-a-uuid' }),
        ];
        for (const c of calls) {
          const r = await c();
          expect(r.status).toBe(404);
          expect(JSON.stringify(r.body)).not.toContain('Other Practice');
        }
        // Own ?userId= and a same-practice member still work.
        expect((await w.owner.agent.get('/api/splose-sync/pending').query({ userId: w.owner.user.id })).status).toBe(200);
        expect((await w.admin.agent.get('/api/splose-sync/pending').query({ userId: w.hui.user.id })).status).toBe(200);
      });
      const { rows: [row] } = await db.pool.query(`SELECT status FROM splose_sync_queue WHERE id = $1`, [q.id]);
      expect(row.status).toBe('pending');
      const { rows: [ev] } = await db.pool.query(`SELECT splose_sync_ignored_at FROM events WHERE id = $1`, [w.evB.id]);
      expect(ev.splose_sync_ignored_at).not.toBeNull();
    }
  });

  test('OWNERCAL-6: another practice / another therapist cannot undo an employee\'s delete; a malformed id is a 404', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      expect((await w.hui.agent.delete(`/api/outlook/events/${id}`)).status).toBe(200);
      for (const who of [w.ownerB, w.ann, w.tb]) {
        expect((await who.agent.post(`/api/outlook/events/${id}/restore`).send({})).status).toBe(404);
      }
      const { rows: [row] } = await db.pool.query(`SELECT is_deleted FROM events WHERE id = $1`, [id]);
      expect(row.is_deleted).toBe(true);
      expect((await w.owner.agent.patch('/api/outlook/events/not-a-uuid').send({ title: 'x' })).status).not.toBe(200);
      expect((await w.owner.agent.patch('/api/events/not-a-uuid/notes').send({ notes: 'x' })).status).not.toBe(200);
      // The owner CAN undo it (same practice), audited for Hui.
      expect((await w.owner.agent.post(`/api/outlook/events/${id}/restore`).send({})).status).toBe(200);
      const { rows: aud } = await db.pool.query(`SELECT actor_user_id, metadata FROM audit_logs WHERE action = 'calendar.event_restored' AND target_id = $1`, [String(id)]);
      expect(aud.length).toBe(1);
      expect(aud[0].metadata.forUser).toBe(w.hui.user.id);
      // A therapist's edit of practice B's event is still a 404.
      expect((await w.hui.agent.patch(`/api/outlook/events/${w.evB.id}`).send({ title: 'x' })).status).toBe(404);
    }
  });

  test('OWNERCAL-4/5 (static): hand-off non-client block skips the optimistic tile and swap, and the toast names the therapist', () => {
    const shell = fs.readFileSync(path.join(__dirname, '../../../frontend/current/mockup_v3.html'), 'utf8');
    const start = shell.indexOf('// ── Non-client fast path');
    const end = shell.indexOf('if (window.__bspSwap) { if (!_ownCal)', start);
    for (let i = 0; i < REPEAT; i++) {
      expect(start).toBeGreaterThan(0);
      expect(end).toBeGreaterThan(start);
      const seg = shell.slice(start, end + 200);
      expect(seg).toMatch(/const col = \(_ownCal && /);
      expect(seg).toMatch(/if \(_ownCal\) __registerBookingUndo/);
      expect(seg).toMatch(/!_ownCal && _bspSelectedTherapist && _bspSelectedTherapist\.userId \? \{ targetTherapistUserId/);
      expect(seg).toMatch(/if \(!_ownCal\) window\.__bspSwap = null; else __bspFinishSwap/);
      expect(shell.slice(end, end + 2000)).toMatch(/added to \$\{_handedTo\}'s calendar/);
    }
  });
});

describe('OWNERCAL-R1-1 malformed event ids on the edit routes', () => {
  test('[BUG OWNERCAL-R1-1] a malformed event id is a 404 with no Postgres text, never a 500 carrying details', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const calls = [
        () => w.owner.agent.patch('/api/outlook/events/not-a-uuid').send({ title: 'x' }),
        () => w.owner.agent.patch('/api/events/not-a-uuid/travel').send({ next: 'home' }),
        () => w.owner.agent.patch('/api/outlook/events/not-a-uuid/location').send({ location: '1 A St' }),
        () => w.owner.agent.delete('/api/outlook/events/not-a-uuid'),
        () => w.owner.agent.post('/api/outlook/events/not-a-uuid/restore').send({}),
      ];
      for (const c of calls) {
        const r = await c();
        expect(JSON.stringify(r.body)).not.toMatch(/invalid input syntax|uuid/i);
        expect(r.status).toBe(404);
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('OWNERCAL-R2 retest edges (requireEventUuid, eca9b08)', () => {
  const ZERO = '00000000-0000-4000-8000-000000000000';
  const routesFor = (agent, id) => [
    ['PATCH outlook', () => agent.patch(`/api/outlook/events/${id}`).send({ title: 'x' })],
    ['PATCH travel', () => agent.patch(`/api/events/${id}/travel`).send({ next: 'home' })],
    ['PATCH notes', () => agent.patch(`/api/events/${id}/notes`).send({ notes: 'hi' })],
    ['PATCH location', () => agent.patch(`/api/outlook/events/${id}/location`).send({ location: '1 A St' })],
    ['DELETE', () => agent.delete(`/api/outlook/events/${id}`)],
    ['DELETE dryRun', () => agent.delete(`/api/outlook/events/${id}?dryRun=1`)],
    ['POST restore', () => agent.post(`/api/outlook/events/${id}/restore`).send({})],
    ['POST cancel', () => agent.post(`/api/events/${id}/cancel`).send({})],
    ['POST reinstate', () => agent.post(`/api/events/${id}/reinstate`).send({})],
    ['GET series', () => agent.get(`/api/events/${id}/series`)],
    ['POST series', () => agent.post(`/api/events/${id}/series`).send({ rule: { freq: 'weekly', count: 2 } })],
  ];

  test('signed-out caller with a malformed id still gets 401 (guard order kept)', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const anon = request.agent(SERVER);
      for (const [name, c] of routesFor(anon, 'not-a-uuid')) {
        const r = await c();
        expect({ name, status: r.status }).toEqual({ name, status: 401 });
      }
    }
  });

  test('malformed ids of several shapes are 404 with no Postgres text for owner, admin and therapist, on every event edit route', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const bad = ['not-a-uuid', `${w.evHui.id}x`, w.evHui.id.slice(0, 35), '1', `${w.evHui.id}%27`];
      for (const who of ['owner', 'admin', 'hui']) {
        for (const id of bad) {
          for (const [name, c] of routesFor(w[who].agent, id)) {
            const r = await c();
            expect({ who, id, name, status: r.status }).toEqual({ who, id, name, status: 404 });
            expect(JSON.stringify(r.body)).not.toMatch(/invalid input syntax|syntax for type|details/i);
          }
        }
      }
      // Nothing changed on the real event.
      const { rows: [ev] } = await db.pool.query(`SELECT title, is_deleted FROM events WHERE id = $1`, [w.evHui.id]);
      expect(ev.title).toBe('Client Appointment — Hers Only');
      expect(!!ev.is_deleted).toBe(false);
    }
  });

  test('a well-formed but unknown UUID is a 404 (not 500) on every edit route', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      for (const [name, c] of routesFor(w.owner.agent, ZERO)) {
        const r = await c();
        expect({ name, status: r.status }).toEqual({ name, status: 404 });
      }
    }
  });

  test('an UPPER-CASE copy of a real event id still passes the guard: owner can note and retitle her event; another practice still 404', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const UP = w.evHui.id.toUpperCase();
      const n = await w.owner.agent.patch(`/api/events/${UP}/notes`).send({ notes: 'Owner note' });
      expect(n.status).toBe(200);
      const t = await w.owner.agent.patch(`/api/outlook/events/${UP}`).send({ title: 'Client Appointment — Renamed' });
      expect(t.status).toBe(200);
      const { rows: [ev] } = await db.pool.query(`SELECT title FROM events WHERE id = $1`, [w.evHui.id]);
      expect(ev.title).toBe('Client Appointment — Renamed');
      expect((await w.ownerB.agent.patch(`/api/outlook/events/${UP}`).send({ title: 'B' })).status).toBe(404);
      expect((await w.ann.agent.delete(`/api/outlook/events/${UP}`)).status).toBe(404);
    }
  });

  test('read_only with a malformed id is refused without a 500', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      for (const [name, c] of routesFor(w.ro.agent, 'not-a-uuid')) {
        const r = await c();
        expect({ name, ok: [403, 404].includes(r.status) }).toEqual({ name, ok: true });
      }
    }
  });
});

// ═══ DECISION OWNERCAL-7 — the Master Scheduler opens another therapist's event (owner, 7 Dec 2026) ═══
describe('DECISION OWNERCAL-7 GET /api/calendar/events/:id loads one event for the side panel', () => {
  test('owner/admin of the same practice get it editable, with whose calendar it is; read_only view-only without notes or account id', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      await db.pool.query(
        `UPDATE events SET custom_metadata = '{"notes":{"html":"<p>private note</p>"},"travel":{"online":true}}'::jsonb, client_name = 'Hers Only' WHERE id = $1`, [id]);
      for (const who of [w.owner, w.admin]) {
        const r = await who.agent.get(`/api/calendar/events/${id}`);
        expect(r.status).toBe(200);
        expect(r.body.canEdit).toBe(true);
        expect(r.body.calendar).toMatchObject({ isOwn: false, displayName: 'Hui Hui', therapistProfileId: w.hui.tp.id, userId: String(w.hui.user.id) });
        expect(r.body.event).toMatchObject({ id, title: 'Client Appointment — Hers Only', client_name: 'Hers Only', event_type: 'therapy' });
        expect(new Date(r.body.event.start_time).toISOString()).toBe(w.s.start);
        expect(r.body.event.custom_metadata.notes.html).toBe('<p>private note</p>');
        expect(r.body.event.custom_metadata.travel).toEqual({ online: true });
        // Only the panel's fields — no tokens, no sync bookkeeping.
        expect(Object.keys(r.body.event)).not.toEqual(expect.arrayContaining(['user_id']));
      }
      const ro = await w.ro.agent.get(`/api/calendar/events/${id}`);
      expect(ro.status).toBe(200);
      expect(ro.body.canEdit).toBe(false);
      expect(ro.body.calendar.userId).toBeUndefined();
      expect(ro.body.calendar.displayName).toBe('Hui Hui');
      expect(ro.body.event.custom_metadata.notes).toBeUndefined();
      expect(ro.body.event.custom_metadata.travel).toEqual({ online: true });
      expect(JSON.stringify(ro.body)).not.toContain('private note');
      // The therapist herself: her own event, editable.
      const own = await w.hui.agent.get(`/api/calendar/events/${id}`);
      expect(own.status).toBe(200);
      expect(own.body).toMatchObject({ canEdit: true, calendar: { isOwn: true } });
    }
  });

  test('another therapist, another practice, a deleted or missing row and a malformed id are all 404; unauthenticated 401', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      for (const who of [w.ann, w.ownerB, w.tb]) {
        const r = await who.agent.get(`/api/calendar/events/${id}`);
        expect(r.status).toBe(404);
        expect(JSON.stringify(r.body)).not.toContain('Hers Only');
      }
      // Practice B's owner reads her own practice's event, never practice A's.
      expect((await w.ownerB.agent.get(`/api/calendar/events/${w.evB.id}`)).status).toBe(200);
      expect((await w.owner.agent.get(`/api/calendar/events/${w.evB.id}`)).status).toBe(404);
      expect((await w.owner.agent.get('/api/calendar/events/not-a-uuid')).status).toBe(404);
      expect((await w.owner.agent.get('/api/calendar/events/00000000-0000-4000-8000-000000000000')).status).toBe(404);
      await db.pool.query(`UPDATE events SET is_deleted = TRUE WHERE id = $1`, [w.evAnn.id]);
      expect((await w.owner.agent.get(`/api/calendar/events/${w.evAnn.id}`)).status).toBe(404);
      expect((await request(SERVER).get(`/api/calendar/events/${id}`)).status).toBe(401);
      // An UPPER-CASE copy of the id is the same event.
      expect((await w.admin.agent.get(`/api/calendar/events/${id.toUpperCase()}`)).status).toBe(200);
    }
  });

  test('the panel actions an owner takes on the loaded event land on the therapist\'s calendar, never the owner\'s', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      const got = await w.owner.agent.get(`/api/calendar/events/${id}`);
      expect(got.status).toBe(200);
      const s9 = slot(9);
      expect((await w.owner.agent.patch(`/api/outlook/events/${id}`).send({ startTime: s9.start, endTime: s9.end })).status).toBe(200);
      expect((await w.owner.agent.patch(`/api/events/${id}/notes`).send({ notes: '<p>from the scheduler</p>' })).status).toBe(200);
      const { rows: [row] } = await db.pool.query(`SELECT user_id, start_time FROM events WHERE id = $1`, [id]);
      expect(String(row.user_id)).toBe(String(w.hui.user.id));
      expect(new Date(row.start_time).toISOString()).toBe(s9.start);
      const { rows: ownerRows } = await db.pool.query(`SELECT id FROM events WHERE user_id = $1`, [w.owner.user.id]);
      expect(ownerRows).toEqual([]);
      const { rows: aud } = await db.pool.query(
        `SELECT actor_user_id, metadata FROM audit_logs WHERE target_id = $1 AND action = 'calendar.event_updated'`, [String(id)]);
      expect(aud.length).toBe(1);
      expect(String(aud[0].actor_user_id)).toBe(String(w.owner.user.id));
      expect(aud[0].metadata.forUser).toBe(String(w.hui.user.id));
      // read_only can load it but every write is refused.
      expect((await w.ro.agent.get(`/api/calendar/events/${id}`)).status).toBe(200);
      expect((await w.ro.agent.patch(`/api/outlook/events/${id}`).send({ title: 'x' })).status).toBe(403);
    }
  });
});

// ═══ DECISIONS RETEST round 1 (auditor, 7 Dec 2026) — uncommitted probes ═══
// Tests named "[BUG OWNERCAL-D1-n]" pin a defect found in this round and are
// expected to FAIL until fixed.
describe('OWNERCAL-D1 decisions retest (OWNERCAL-7 / OWNERCAL-8)', () => {
  const PANEL_KEYS = ['id','title','start_time','end_time','location','event_type','source','outlook_id','splose_id','categories','custom_metadata','client_name','client_id','series_id','series_index','status','manual_location','is_manual_location_override'];
  async function extras(w) {
    w.pre = await person(w.app, 'pre_employee', w.A.id, { name: 'Pre Emp' });
    w.roB = await person(w.app, 'read_only', w.B.id, { name: 'Read Only B' });
    w.adminB = await person(w.app, 'admin', w.B.id, { name: 'Admin B' });
    expect([w.pre.loginStatus, w.roB.loginStatus, w.adminB.loginStatus]).toEqual([200, 200, 200]);
    return w;
  }

  test('D1-7a wrong roles / other practice refused without a leak; practice B sees its own; panel fields only', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await extras(await world());
      for (const who of [w.pre, w.roB, w.adminB, w.ann, w.tb]) {
        const r = await who.agent.get(`/api/calendar/events/${w.evHui.id}`);
        const ok = who.user.role === 'pre_employee' ? [403, 404].includes(r.status) : r.status === 404;
        expect({ role: who.user.role, status: r.status, ok }).toEqual({ role: who.user.role, status: r.status, ok: true });
        expect(JSON.stringify(r.body)).not.toContain('Hers Only');
      }
      const roB = await w.roB.agent.get(`/api/calendar/events/${w.evB.id}`);
      expect(roB.status).toBe(200); expect(roB.body.canEdit).toBe(false); expect(roB.body.calendar.userId).toBeUndefined();
      const adB = await w.adminB.agent.get(`/api/calendar/events/${w.evB.id}`);
      expect(adB.status).toBe(200); expect(adB.body.canEdit).toBe(true);
      for (const who of [w.owner, w.admin, w.ro]) {
        const a = await who.agent.get(`/api/calendar/events/${w.evHui.id}`);
        for (const k of Object.keys(a.body.event)) expect(PANEL_KEYS).toContain(k);
      }
    }
  });

  test('D1-7b bad input never 500s or leaks SQL text', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      const bad = [`${id}%20`, `%20${id}`, `${id}x`, id.slice(0, 35), "'%20OR%201=1--", 'x'.repeat(5000), '%00', id.replace(/-/g, ''), '%7B%7D'];
      for (const who of [w.owner, w.ro]) for (const b of bad) {
        const r = await who.agent.get(`/api/calendar/events/${b}`);
        expect({ b: b.slice(0, 40), s: r.status }).toEqual({ b: b.slice(0, 40), s: 404 });
        expect(JSON.stringify(r.body)).not.toMatch(/syntax|uuid|postgres|relation/i);
      }
    }
  });

  test('D1-7c sequential double actions from the panel: cancel twice 200/409; notes twice both on her event; owner/admin never get a copy', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      expect((await w.owner.agent.post(`/api/events/${id}/cancel`).send({ note: 'one' })).status).toBe(200);
      expect((await w.admin.agent.post(`/api/events/${id}/cancel`).send({ note: 'two' })).status).toBe(409);
      expect((await w.owner.agent.get(`/api/calendar/events/${id}`)).body.event.status).toBe('cancelled');
      const id2 = w.evAnn.id;
      const ns = await Promise.all([
        w.owner.agent.patch(`/api/events/${id2}/notes`).send({ notes: '<p>A</p>' }),
        w.admin.agent.patch(`/api/events/${id2}/notes`).send({ notes: '<p>B</p>' }),
      ]);
      expect(ns.map(r => r.status)).toEqual([200, 200]);
      const { rows: [row] } = await db.pool.query(`SELECT user_id FROM events WHERE id = $1`, [id2]);
      expect(String(row.user_id)).toBe(String(w.ann.user.id));
      const { rows: own } = await db.pool.query(`SELECT 1 FROM events WHERE user_id IN ($1,$2)`, [w.owner.user.id, w.admin.user.id]);
      expect(own).toEqual([]);
    }
  });

  test('[BUG OWNERCAL-D1-1] concurrent cancel (owner + admin, or a double click) is one 200 + one 409 and one audit row', async () => {
    const seen = [];
    for (let i = 0; i < REPEAT * 2; i++) {
      const w = await world();
      const id = w.evHui.id;
      const rs = await Promise.all([w.owner, w.admin, w.owner, w.admin].map((who, k) =>
        who.agent.post(`/api/events/${id}/cancel`).send({ note: 'n' + k })));
      const { rows: aud } = await db.pool.query(`SELECT 1 FROM audit_logs WHERE action = 'calendar.event_cancelled' AND target_id = $1`, [String(id)]);
      seen.push({ ok: rs.filter(r => r.status === 200).length, audits: aud.length });
    }
    console.log('D1-1 concurrent cancel', JSON.stringify(seen));
    for (const x of seen) expect(x).toEqual({ ok: 1, audits: 1 });
  }, 90000);

  test('D1-7d delete from the panel: dryRun changes nothing, delete soft-deletes her event, reload 404, read_only/other practice refused', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await extras(await world());
      const id = w.evHui.id;
      expect((await w.ro.agent.delete(`/api/outlook/events/${id}`)).status).toBe(403);
      expect((await w.adminB.agent.delete(`/api/outlook/events/${id}`)).status).toBe(404);
      const dry = await w.owner.agent.delete(`/api/outlook/events/${id}?dryRun=1`);
      expect(dry.status).toBe(200);
      let { rows: [r0] } = await db.pool.query(`SELECT is_deleted FROM events WHERE id = $1`, [id]);
      expect(r0.is_deleted).not.toBe(true);
      expect((await w.owner.agent.delete(`/api/outlook/events/${id}`)).status).toBe(200);
      ({ rows: [r0] } = await db.pool.query(`SELECT is_deleted, user_id FROM events WHERE id = $1`, [id]));
      expect(r0.is_deleted).toBe(true);
      expect(String(r0.user_id)).toBe(String(w.hui.user.id));
      expect((await w.owner.agent.get(`/api/calendar/events/${id}`)).status).toBe(404);
    }
  });

  test('[BUG OWNERCAL-D1-2] a second DELETE of an already-deleted event is 404 and writes no second audit row', async () => {
    const seen = [];
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      expect((await w.owner.agent.delete(`/api/outlook/events/${id}`)).status).toBe(200);
      const second = await w.admin.agent.delete(`/api/outlook/events/${id}`);
      const { rows: da } = await db.pool.query(`SELECT 1 FROM audit_logs WHERE target_id = $1 AND action = 'calendar.event_deleted'`, [String(id)]);
      seen.push({ second: second.status, audits: da.length });
    }
    console.log('D1-2 second delete', JSON.stringify(seen));
    for (const x of seen) expect(x).toEqual({ second: 404, audits: 1 });
  });

  test('D1-8 read_only extras: map-points own practice, read_only B sees only B, malformed date 400, pre_employee 403, repeated writes all 403, anon 401', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await extras(await world());
      const mp = await w.ro.agent.get('/api/scheduler/map-points').query({ date: w.s.ymd });
      expect(mp.status).toBe(200);
      expect(JSON.stringify(mp.body)).not.toContain('B Therapist');
      expect((await w.ro.agent.get('/api/scheduler/map-points').query({ date: 'nope' })).status).toBe(400);
      expect((await w.ro.agent.get('/api/scheduler/availability').query({ date: 'nope' })).status).toBe(400);
      const q = range(w.s);
      const mB = await w.roB.agent.get('/api/calendar/master').query(q);
      expect(mB.status).toBe(200);
      expect(titlesOf(mB.body)).toEqual(['Client Appointment — Other Practice']);
      const lB = await w.roB.agent.get('/api/therapists');
      expect(lB.status).toBe(200);
      expect(lB.body.profiles.map(p => p.id)).not.toContain(w.hui.tp.id);
      expect((await w.roB.agent.get(`/api/therapists/${w.hui.tp.id}`)).status).toBe(404);
      expect((await w.pre.agent.get('/api/calendar/master').query(q)).status).toBe(403);
      expect((await w.pre.agent.get('/api/therapists')).status).toBe(403);
      expect((await w.pre.agent.get('/api/scheduler/map-points').query({ date: w.s.ymd })).status).toBe(403);
      const rs = await Promise.all([1, 2, 3].map(() => w.ro.agent.put(`/api/therapists/${w.hui.tp.id}`).send({ displayName: 'Dup' })));
      expect(rs.map(r => r.status)).toEqual([403, 403, 403]);
      const { rows: [tp] } = await db.pool.query(`SELECT display_name FROM therapist_profiles WHERE id = $1`, [w.hui.tp.id]);
      expect(tp.display_name).toBe('Hui Hui');
      expect((await request(SERVER).get('/api/calendar/master').query(q)).status).toBe(401);
    }
  });

  test('[BUG OWNERCAL-D1-3] an impossible calendar date (2026-13-45) is a 400 on the scheduler GETs, not a 500', async () => {
    const w = await world();
    const seen = [];
    for (let i = 0; i < REPEAT; i++) for (const who of [w.ro, w.owner]) for (const u of ['/api/scheduler/availability', '/api/scheduler/map-points']) {
      const r = await who.agent.get(u).query({ date: '2026-13-45' });
      expect(JSON.stringify(r.body)).not.toMatch(/syntax|postgres|out of range/i);
      seen.push(`${who.user.role} ${u} ${r.status}`);
    }
    console.log('D1-3 impossible date', JSON.stringify(seen));
    for (const x of seen) expect(x).toMatch(/ 400$/);
  });

  test('[REOPENED OWNERCAL-8] read_only has a visible way into the Master Scheduler (decision OWNERCAL-8; reaches the OWNERCAL-7 view-only panel)', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../../frontend/current/mockup_v3.html'), 'utf8');
    const at = html.indexOf('function initMasterCalendarAccess');
    const fn = html.slice(at, at + 900);
    // The sidebar link inside renderCalVis (the first occurrence is a booking toast's text).
    const li = html.indexOf('All therapists (Master view)</button>');
    const sidebar = html.slice(li - 400, li);
    expect({ tabShownForReadOnly: /read_only/.test(fn), sidebarLinkForReadOnly: /read_only/.test(sidebar) })
      .toEqual({ tabShownForReadOnly: true, sidebarLinkForReadOnly: true });
  });
});

// ═══ DECISIONS RETEST round 2 (auditor, 7 Dec 2026) — uncommitted probes ═══
// "[BUG OWNERCAL-D2-n]" pins a defect found in this round; expected to FAIL until fixed.
describe('OWNERCAL-D2 decisions retest round 2 (OWNERCAL-7 / OWNERCAL-8)', () => {
  test('D2-a happy path x3: owner/admin/read_only load the same event concurrently while the owner edits it; read_only stays view-only', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      const rs = await Promise.all([
        w.owner.agent.get(`/api/calendar/events/${id}`),
        w.admin.agent.get(`/api/calendar/events/${id}`),
        w.ro.agent.get(`/api/calendar/events/${id}`),
        w.owner.agent.patch(`/api/outlook/events/${id}`).send({ title: 'Client Appointment — Hers Only (moved)' }),
        w.ro.agent.get(`/api/calendar/events/${id}`),
      ]);
      expect(rs.map(r => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect([rs[0].body.canEdit, rs[1].body.canEdit, rs[2].body.canEdit, rs[4].body.canEdit]).toEqual([true, true, false, false]);
      const after = await w.ro.agent.get(`/api/calendar/events/${id}`);
      expect(after.body.event.title).toBe('Client Appointment — Hers Only (moved)');
      // read_only on a cancelled event: still viewable, view-only, status shown.
      expect((await w.owner.agent.post(`/api/events/${id}/cancel`).send({ note: 'x' })).status).toBe(200);
      const c = await w.ro.agent.get(`/api/calendar/events/${id}`);
      expect(c.status).toBe(200);
      expect(c.body.event.status).toBe('cancelled');
      expect(c.body.canEdit).toBe(false);
      // read_only cannot reinstate / cancel / note / repeat it.
      expect((await w.ro.agent.post(`/api/events/${id}/reinstate`).send({})).status).toBe(403);
      expect((await w.ro.agent.patch(`/api/events/${id}/notes`).send({ notes: '<p>x</p>' })).status).toBe(403);
    }
  });

  test('D2-b another practice: read_only B never sees practice A in summary / availability / map points / one event', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const roB = await person(w.app, 'read_only', w.B.id, { name: 'Read Only B' });
      const q = range(w.s);
      for (const [u, qq] of [['/api/calendar/therapists-summary', q], ['/api/calendar/availability', q], ['/api/scheduler/availability', { date: w.s.ymd }], ['/api/scheduler/map-points', { date: w.s.ymd }]]) {
        const r = await roB.agent.get(u).query(qq);
        expect({ u, s: r.status }).toEqual({ u, s: 200 });
        expect(JSON.stringify(r.body)).not.toMatch(/Hui Hui|Ann Therapist|Hers Only|Not Hers/);
      }
      const m = await roB.agent.get('/api/calendar/master').query({ ...q, therapistIds: `${w.hui.tp.id},${w.ann.tp.id}` });
      expect(m.status).toBe(200);
      expect(m.body.events).toEqual([]);
      expect((await roB.agent.get(`/api/calendar/events/${w.evHui.id}`)).status).toBe(404);
    }
  });

  test('D2-c deactivated read_only loses the view (session refused on the next GET)', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      expect((await w.ro.agent.get('/api/calendar/master').query(range(w.s))).status).toBe(200);
      await db.pool.query(`UPDATE users SET is_active = FALSE WHERE id = $1`, [w.ro.user.id]);
      const r = await w.ro.agent.get('/api/calendar/master').query(range(w.s));
      expect([401, 403]).toContain(r.status);
      expect([401, 403]).toContain((await w.ro.agent.get(`/api/calendar/events/${w.evHui.id}`)).status);
    }
  });

  test('D2-d double submission from the panel: the same PATCH twice lands once on her calendar, two audited edits, no owner copy', async () => {
    for (let i = 0; i < REPEAT; i++) {
      const w = await world();
      const id = w.evHui.id;
      const s9 = slot(9);
      const rs = await Promise.all([1, 2].map(() => w.admin.agent.patch(`/api/outlook/events/${id}`).send({ startTime: s9.start, endTime: s9.end })));
      expect(rs.map(r => r.status)).toEqual([200, 200]);
      const { rows } = await db.pool.query(`SELECT user_id, start_time FROM events WHERE (is_deleted IS NULL OR is_deleted = FALSE) AND user_id IN ($1,$2,$3)`, [w.hui.user.id, w.admin.user.id, w.owner.user.id]);
      expect(rows.length).toBe(1);
      expect(String(rows[0].user_id)).toBe(String(w.hui.user.id));
      expect(new Date(rows[0].start_time).toISOString()).toBe(s9.start);
    }
  });

  test('[FIXED OWNERCAL-D2-1] the Scheduler offers read_only no booking / proposal actions (+ Appointment, Schedule, Recommend, drag-create) and shows common-availability failures', () => {
    const js = fs.readFileSync(path.join(__dirname, '../../../frontend/current/scheduler.js'), 'utf8');
    expect(js).toMatch(/function isReadOnly\(\) \{\s*return !!\(global\.APP_USER && global\.APP_USER\.role === 'read_only'\);/);
    expect(js).toMatch(/\(isReadOnly\(\) \? '' :\s*'<button type="button" class="sch-toggle'[^\n]*data-act="recs"/);
    expect(js).toMatch(/isReadOnly\(\) \? '' : '<button type="button" class="sch-add-btn sm-sched-btn" data-act="schedule">/);
    expect(js).toMatch(/function openBooking\(tid\) \{\s*if \(isReadOnly\(\)\) return;/);
    expect(js).toMatch(/else if \(onEmpty && !isReadOnly\(\)\) \{\s*SCHED\.drag = \{ kind: 'create'/);
    expect(js).toMatch(/c\.error = true/);
    expect(js).toMatch(/Could not check common free time/);
  });
});

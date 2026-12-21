'use strict';

/**
 * A contractor sees and books only her own Splose caseload
 * (spec 3 Dec 2026: C1–C4, B1, B2). Splose is mocked; the portal side is real.
 *
 * Caseload = open Splose cases whose practitionerId is the therapist's linked
 * practitioner (therapist_profiles.splose_practitioner_id).
 */

const PATIENTS = [
  { id: 101, fullName: 'Hers Only', firstname: 'Hers', lastname: 'Only' },
  { id: 202, fullName: 'Shared Client', firstname: 'Shared', lastname: 'Client' },
  { id: 303, fullName: 'Not Hers', firstname: 'Not', lastname: 'Hers' },
];
const CASES = [
  { patientId: 101, practitionerId: 'HUI', isOpen: true },
  { patientId: 202, practitionerId: 'HUI', isOpen: true },
  { patientId: 202, practitionerId: 'ANN', isOpen: true },
  { patientId: 303, practitionerId: 'ANN', isOpen: true },
  { patientId: 303, practitionerId: 'HUI', isOpen: false }, // closed case: not hers any more
];
jest.mock('../../splose-api', () => ({
  getPatients: jest.fn(async () => PATIENTS),
  fetchAllCases: jest.fn(async () => CASES),
  peekPatient: jest.fn((id) => PATIENTS.find(p => String(p.id) === String(id)) || null),
  getPatient: jest.fn(async (id) => PATIENTS.find(p => String(p.id) === String(id)) || null),
  createAppointment: jest.fn(async (b) => ({ id: 'appt-1', ...b })),
  getAppointments: jest.fn(async () => []),
}));
jest.mock('../../outlook-oauth', () => ({ MICROSOFT_OAUTH_CONFIG: { scopes: [] }, getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(), refreshAccessToken: jest.fn() }));

const fs = require('fs');
const path = require('path');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool, listen, closeServers } = require('./helpers');

const PASSWORD = 'CaseloadPass1';
function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../mobile-routes'));
  app.use('/', require('../../fca-routes'));
  app.use('/', require('../../letter-routes'));
  app.use('/', require('../../templates-routes'));
  app.use('/', require('../../whodas-routes'));
  app.use('/', require('../../assessments-routes'));
  app.use('/', require('../../routes'));
  return app;
}
async function login(app, role, orgId, practitionerId) {
  const u = await seedUser({ password_hash: await bcrypt.hash(PASSWORD, 4), role, organisation_id: orgId });
  if (practitionerId) {
    await db.pool.query(`INSERT INTO therapist_profiles (organisation_id, user_id, display_name, splose_practitioner_id) VALUES ($1,$2,'T',$3)`, [orgId, u.id, practitionerId]);
  }
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: u.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user: u };
}
const ids = list => list.map(c => String(c.id)).sort();

let app, org, hui, owner;
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  app = await listen(buildApp());
  org = await seedOrganisation();
  hui = await login(app, 'therapist', org.id, 'HUI');
  owner = await login(app, 'owner', org.id, 'ANN');
});
afterEach(closeServers);
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

describe('clients', () => {
  test('C1 — her client lists hold only her open-case clients (booking picker, case notes, FCA, letters)', async () => {
    expect(ids((await hui.agent.get('/api/splose/my-patients').query({ practitionerId: 'HUI' })).body.data)).toEqual(['101', '202']);
    expect(ids((await hui.agent.get('/api/mobile/clients')).body.clients)).toEqual(['101', '202']);
    const fca = await hui.agent.get('/api/fca/clients');
    expect(fca.status).toBe(200);
    expect(ids(fca.body.clients)).toEqual(['101', '202']);
    expect(ids((await hui.agent.get('/api/letters/clients')).body.clients)).toEqual(['101', '202']);
  });

  test('C2 — another therapist\'s client by direct URL or id is refused and returns no client data', async () => {
    for (const r of [
      await hui.agent.get('/api/fca/clients/303/profile'),
      await hui.agent.put('/api/fca/clients/303/profile').send({ preferredName: 'x' }),
      await hui.agent.post('/api/fca/drafts').send({ clientId: '303' }),
      await hui.agent.get('/api/letters/clients/303/contacts'),
      await hui.agent.post('/api/letters/drafts').send({ clientId: '303' }),
    ]) {
      expect(r.status).toBe(403);
      expect(JSON.stringify(r.body)).not.toMatch(/Not Hers|303/);
    }
    expect((await hui.agent.get('/api/mobile/clients/303/address')).status).toBe(404);
    // Her own client still opens.
    expect((await hui.agent.get('/api/fca/clients/101/profile')).status).toBe(200);
  });

  test('C2 — the same holds in Templates, WHODAS and Assessments', async () => {
    const prev = process.env.ENABLE_WHODAS_ASSESSMENT;
    process.env.ENABLE_WHODAS_ASSESSMENT = 'true';
    try {
      const tpl = await hui.agent.get('/api/templates/clients');
      expect(tpl.status).toBe(200);
      expect(ids(tpl.body.clients)).toEqual(['101', '202']);
      for (const r of [
        await hui.agent.post('/api/templates/documents').send({ clientId: '303', templateKey: 'x' }),
        await hui.agent.get('/api/whodas/clients/303/assessments'),
        await hui.agent.post('/api/whodas/assessments').send({ clientId: '303', administrationMethod: 'interview' }),
        await hui.agent.get('/api/assessments/clients/303/records'),
      ]) {
        expect(r.status).toBe(403);
        expect(r.body.code).toBe('client_not_in_caseload');
      }
      expect((await hui.agent.get('/api/whodas/clients/101/assessments')).status).toBe(200);
      expect((await owner.agent.get('/api/whodas/clients/303/assessments')).status).toBe(200);
    } finally {
      if (prev === undefined) delete process.env.ENABLE_WHODAS_ASSESSMENT; else process.env.ENABLE_WHODAS_ASSESSMENT = prev;
    }
  });

  test('C3 — a client on two therapists\' caseloads appears in both', async () => {
    const ann = await login(app, 'therapist', org.id, 'ANN');
    expect(ids((await ann.agent.get('/api/mobile/clients')).body.clients)).toEqual(['202', '303']);
    expect(ids((await hui.agent.get('/api/mobile/clients')).body.clients)).toContain('202');
    // The owner keeps the whole practice.
    expect(ids((await owner.agent.get('/api/mobile/clients')).body.clients)).toEqual(['101', '202', '303']);
  });

  test('C4 — the portal reads only the case assignment from Splose: no notes or clinical content', () => {
    // What her client scoping asks Splose for: the /cases list (practitionerId + patientId) and the patient directory.
    const caseload = fs.readFileSync(path.join(__dirname, '../../splose-caseload.js'), 'utf8');
    const calls = [...caseload.matchAll(/sploseApi\.(\w+)/g)].map(m => m[1]);
    expect([...new Set(calls)].sort()).toEqual(['fetchAllCases', 'getPatient', 'getPatients', 'peekPatient']);
    // The Splose client exposes no case-note or clinical-content reader at all.
    const exported = Object.keys(jest.requireActual('../../splose-api'));
    expect(exported.filter(n => /note|clinical|progress|treatment|document/i.test(n))).toEqual([]);
  });
});

describe('booking', () => {
  const slot = { title: 'Session', startTime: '2026-11-03T01:00:00.000Z', endTime: '2026-11-03T02:00:00.000Z', location: '1 Test St, Perth WA' };

  test('B1 — she books under her own client: saved against that client and her calendar', async () => {
    const res = await hui.agent.post('/api/outlook/events').send({ ...slot, booking: { kind: 'therapy', clientId: '101', clientName: 'Hers Only' }, splose: { patientId: 101, patientName: 'Hers Only' } });
    expect(res.status).toBe(201);
    const { rows: [row] } = await db.pool.query(`SELECT user_id, client_id FROM events WHERE id = $1`, [res.body.dbId]);
    expect(row).toEqual({ user_id: hui.user.id, client_id: '101' });
  });

  test('B2 — booking under a client not on her caseload is refused, by booking client or Splose patient', async () => {
    const before = (await db.pool.query(`SELECT COUNT(*)::int AS n FROM events`)).rows[0].n;
    for (const body of [
      { ...slot, booking: { kind: 'therapy', clientId: '303', clientName: 'Not Hers' } },
      { ...slot, splose: { patientId: 303, patientName: 'Not Hers' } },
      { ...slot, booking: { kind: 'case-noting', clients: [{ clientId: '101' }, { clientId: '303' }] } },
    ]) {
      const res = await hui.agent.post('/api/outlook/events').send(body);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('client_not_in_caseload');
    }
    expect((await db.pool.query(`SELECT COUNT(*)::int AS n FROM events`)).rows[0].n).toBe(before);
    const splose = await hui.agent.post('/api/splose/appointments').send({ start: 's', end: 'e', serviceId: 1, locationId: 1, practitionerId: 'HUI', patientId: 303, caseId: 9 });
    expect(splose.status).toBe(403);
    expect(require('../../splose-api').createAppointment).not.toHaveBeenCalled();
  });

  test('the owner still books any client', async () => {
    const res = await owner.agent.post('/api/outlook/events').send({ ...slot, booking: { kind: 'therapy', clientId: '303', clientName: 'Not Hers' } });
    expect(res.status).toBe(201);
  });

  test('a therapist with no Splose link cannot book a client (fail closed)', async () => {
    const unlinked = await login(app, 'therapist', org.id, null);
    const res = await unlinked.agent.post('/api/outlook/events').send({ ...slot, booking: { kind: 'therapy', clientId: '101' } });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('practitioner_mapping_required');
  });
});

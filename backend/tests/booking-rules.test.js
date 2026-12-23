'use strict';

/**
 * Booking rules (4 Oct 2026): the client rule per booking type is enforced by
 * the server as well as the panel, one click makes one booking, and a dragged
 * travel leg's time is stored without touching its where-from/where-to.
 */

let mockUser = null;
jest.mock('../database', () => ({
  pool: { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }) },
  logAuditEvent: jest.fn().mockResolvedValue(null),
  getUser: jest.fn(),
  upsertOutlookEvent: jest.fn(),
  createEvent: jest.fn(),
  updateEventOutlookId: jest.fn(),
  updateEventWriteError: jest.fn(),
}));
jest.mock('../outlook-oauth', () => ({ createOutlookEvent: jest.fn() }));
// A therapist books only clients on her own Splose caseload (3 Dec 2026):
// practitioner P1 holds an open case for client 501 and nothing else.
jest.mock('../splose-api', () => ({ fetchAllCases: async () => [{ patientId: 501, practitionerId: 'P1', isOpen: true }] }));
jest.mock('../permissions', () => {
  const actual = jest.requireActual('../permissions');
  return {
    ...actual,
    requireAuth: (req, res, next) => {
      if (!mockUser) return res.status(401).json({ error: 'Not authenticated' });
      req.user = mockUser; req.session = { userId: mockUser.id }; next();
    },
  };
});

const request = require('supertest');
const express = require('express');
const db = require('../database');
const outlook = require('../outlook-oauth');
const rules = require('../booking-rules');

const ME = 'aaaaaaaa-1111-4111-8111-111111111111';
const as = (role) => { mockUser = { id: ME, role, organisation_id: null, tp_splose_practitioner_id: role === 'therapist' ? 'P1' : null }; };
function app() {
  const a = express();
  a.use(express.json());
  a.use('/', require('../routes'));
  return a;
}
// The Outlook copy follows the answer (routes.js queueOutlookMirror).
const outlookCopies = () => require('../routes').waitForOutlookMirrors();
const SLOT = { startTime: '2026-10-05T10:00:00+08:00', endTime: '2026-10-05T11:00:00+08:00' };

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = null;
  db.pool.query.mockResolvedValue({ rows: [], rowCount: 0 });
  db.getUser.mockResolvedValue({ id: ME, access_token: 'tok', token_expires_at: new Date(Date.now() + 3600e3) });
  let n = 0;
  outlook.createOutlookEvent.mockImplementation(async () => ({ outlookId: 'out-' + (++n) }));
  db.upsertOutlookEvent.mockImplementation(async (u, e) => ({ id: 'row-' + e.outlookId }));
  // Local-first: the portal row is written before any Outlook mirror.
  let m = 0;
  // The background Outlook copy reads the saved row back, so the fake database
  // must hold what createEvent was given.
  const saved = {};
  db.createEvent.mockImplementation(async (u, e) => {
    const id = 'row-' + (++m);
    saved[id] = { id, title: e.title, start_time: new Date(e.startTime), end_time: new Date(e.endTime),
      location: e.location, outlook_id: null, is_deleted: false, status: '' };
    return { id };
  });
  db.pool.query.mockImplementation(async (sql, params) => {
    const row = /SELECT[\s\S]*outlook_id[\s\S]*FROM events WHERE id = \$1/.test(sql) && saved[params && params[0]];
    return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
  });
});

describe('validateBooking — Early Intervention Under 9 switch (2 Dec 2026)', () => {
  test('a direct service with the switch on is its -ei kind, flagged', () => {
    const r = rules.validateBooking({ booking: { kind: 'therapy', clientId: '501', earlyIntervention: true } });
    expect(r.booking).toMatchObject({ kind: 'therapy-ei', group: 'direct', earlyIntervention: true });
    expect(rules.validateBooking({ booking: { kind: 'telehealth-ei', clientId: '501' } }).booking.earlyIntervention).toBe(true);
  });
  test('reports and non-face-to-face keep their kind and carry the flag', () => {
    expect(rules.validateBooking({ booking: { kind: 'progress-report', clientId: '501', earlyIntervention: true } }).booking)
      .toMatchObject({ kind: 'progress-report', group: 'report', earlyIntervention: true });
    expect(rules.validateBooking({ booking: { kind: 'case-noting', clients: [{ clientId: '7' }], earlyIntervention: true } }).booking)
      .toMatchObject({ kind: 'case-noting', group: 'nf2f', earlyIntervention: true });
  });
  test('never on travel or non-billable, never without the switch, never a truthy non-boolean', () => {
    expect(rules.validateBooking({ booking: { kind: 'lunch', earlyIntervention: true } }).booking.earlyIntervention).toBeUndefined();
    expect(rules.validateBooking({ booking: { kind: 'therapy', clientId: '501' } }).booking).toMatchObject({ kind: 'therapy' });
    expect(rules.validateBooking({ booking: { kind: 'therapy', clientId: '501' } }).booking.earlyIntervention).toBeUndefined();
    expect(rules.validateBooking({ booking: { kind: 'therapy', clientId: '501', earlyIntervention: 'yes' } }).booking.kind).toBe('therapy');
  });
  test('still enforces the client rule', () => {
    expect(rules.validateBooking({ booking: { kind: 'therapy', earlyIntervention: true } }).ok).toBe(false);
  });
});

describe('validateBooking — the client rule per group', () => {
  test('direct services and reports need a client', () => {
    for (const kind of ['therapy', 'therapy-ei', 'telehealth', 'mdt', 'mdu', 'fca', 'support-letter']) {
      const r = rules.validateBooking({ booking: { kind } });
      expect(r.ok).toBe(false);
    }
    expect(rules.validateBooking({ booking: { kind: 'fca', clientId: '501', clientName: 'Bo B' } }))
      .toEqual({ ok: true, booking: { kind: 'fca', group: 'report', clientId: '501', clientName: 'Bo B' } });
    // A direct service's client may ride in the Splose payload.
    expect(rules.validateBooking({ booking: { kind: 'therapy' }, splose: { patientId: 501 } }).booking.clientId).toBe('501');
  });

  test('non-face-to-face: with or without a client', () => {
    for (const kind of ['case-noting', 'resource-prep', 'emails', 'phone-calls']) {
      expect(rules.validateBooking({ booking: { kind } })).toEqual({ ok: true, booking: { kind, group: 'nf2f', clientId: null, clientName: null } });
      expect(rules.validateBooking({ booking: { kind, clientId: 7, clientName: 'Al' } }).booking).toMatchObject({ group: 'nf2f', clientId: '7', clientName: 'Al' });
    }
  });

  test('each kind maps to its own group — resource prep is not case noting', () => {
    expect(rules.bookingGroup('resource-prep')).toBe('nf2f');
    expect(rules.bookingGroup('case-noting')).toBe('nf2f');
    expect(rules.validateBooking({ booking: { kind: 'resource-prep' } }).booking.kind).toBe('resource-prep');
    expect(rules.bookingGroup('pd')).toBe('other');
    expect(rules.validateBooking({ booking: { kind: 'lunch', clientId: '9' } }).booking.clientId).toBeNull();
  });

  test('travel block: a start and an end are required, the client is optional', () => {
    expect(rules.bookingGroup('travel-block')).toBe('travel');
    expect(rules.validateBooking({ booking: { kind: 'travel-block' } }).ok).toBe(false);
    expect(rules.validateBooking({ booking: { kind: 'travel-block', route: { from: '1 A St, Willetton', to: ' ' } } }).ok).toBe(false);
    const r = rules.validateBooking({ booking: { kind: 'travel-block',
      route: { from: ' 1 A St,   Willetton ', to: '2 B Rd, Bull Creek', minutes: 17.4, distanceKm: 9.87, extra: 'x' } } });
    expect(r).toEqual({ ok: true, booking: { kind: 'travel-block', group: 'travel', clientId: null, clientName: null,
      route: { from: '1 A St, Willetton', to: '2 B Rd, Bull Creek', minutes: 17, distanceKm: 9.9 } } });
    const withClient = rules.validateBooking({ booking: { kind: 'travel-block', clientId: '501', clientName: 'Bo B',
      route: { from: 'A', to: 'B', minutes: -3, distanceKm: 'far' } } });
    expect(withClient.booking).toMatchObject({ clientId: '501', clientName: 'Bo B', route: { from: 'A', to: 'B' } });
    expect(withClient.booking.route).not.toHaveProperty('minutes');
    expect(withClient.booking.route).not.toHaveProperty('distanceKm');
  });

  test('flight and check-in: travel group, no client, the flight is required and cleaned', () => {
    expect(rules.bookingGroup('flight')).toBe('travel');
    expect(rules.bookingGroup('flight-checkin')).toBe('travel');
    expect(rules.validateBooking({ booking: { kind: 'flight' } }).ok).toBe(false);
    expect(rules.validateBooking({ booking: { kind: 'flight', flight: { number: 'QF643' } } }).ok).toBe(false);
    expect(rules.validateBooking({ booking: { kind: 'flight', flight: { number: 'QF/643', depUtc: '2026-11-20T01:35:00Z' } } }).ok).toBe(false);
    const r = rules.validateBooking({ booking: { kind: 'flight', clientId: '501', clientName: 'Bo B', flight: {
      number: 'qf 643', depUtc: '2026-11-20T01:35:00Z', arrUtc: '2026-11-20T05:45:00Z', revisedDepUtc: '2026-11-20T02:00:00Z',
      airline: 'Qantas', status: 'Expected', from: { iata: 'per', name: 'Perth' }, to: { iata: 'SYDX', name: 'Sydney' },
      terminal: '3', gate: 'x'.repeat(50), source: 'lookup', date: '2026-11-20', bufferMin: 90, afterLandingMin: 0,
      blob: { raw: 'anything' }, notes: 'free text' } } });
    expect(r).toEqual({ ok: true, booking: { kind: 'flight', group: 'travel', clientId: null, clientName: null, flight: {
      number: 'QF643', depUtc: '2026-11-20T01:35:00.000Z', arrUtc: '2026-11-20T05:45:00.000Z', revisedDepUtc: '2026-11-20T02:00:00.000Z',
      airline: 'Qantas', status: 'Expected', from: { iata: 'PER', name: 'Perth' }, to: { iata: null, name: 'Sydney' },
      terminal: '3', gate: 'x'.repeat(20), source: 'lookup', date: '2026-11-20', bufferMin: 90, afterLandingMin: 0 } } });
    const odd = rules.cleanFlight({ number: 'VA1', depUtc: '2026-11-20T05:00:00Z', arrUtc: '2026-11-20T04:00:00Z', bufferMin: 9999, source: 'scraped', date: '20/11/2026' });
    expect(odd).toEqual({ number: 'VA1', depUtc: '2026-11-20T05:00:00.000Z' });
    expect(rules.validateBooking({ booking: { kind: 'flight-checkin', flight: { number: 'VA1', depUtc: '2026-11-20T05:00:00Z' } } }).booking.kind).toBe('flight-checkin');
  });

  test('unknown kinds and bad client ids are refused; legacy callers pass', () => {
    expect(rules.validateBooking({ booking: { kind: 'provider-travel' } }).ok).toBe(false);
    expect(rules.validateBooking({ booking: { kind: 'emails', clientId: 'x; DROP' } }).ok).toBe(false);
    expect(rules.validateBooking({ title: 'Outlook-only' })).toEqual({ ok: true, booking: null });
  });
});

describe('idempotency store', () => {
  test('a repeat waits for and gets the first answer; a failure frees the key', async () => {
    const s = rules.createIdempotencyStore();
    const a = s.claim('u:1');
    expect(a.fresh).toBe(true);
    const b = s.claim('u:1');
    expect(b.fresh).toBe(false);
    a.settle(201, { dbId: 'row-1' });
    expect(await b.wait).toEqual({ status: 201, body: { dbId: 'row-1' } });
    const c = s.claim('u:2'); c.settle(500, { error: 'x' });
    expect(s.claim('u:2').fresh).toBe(true);
  });

  test('entries expire', () => {
    const s = rules.createIdempotencyStore({ ttlMs: 1000 });
    s.claim('k', 0).settle(201, {});
    expect(s.claim('k', 500).fresh).toBe(false);
    expect(s.claim('k', 2000).fresh).toBe(true);
  });
});

describe('POST /api/outlook/events', () => {
  test('a report without a client is refused before anything is written', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Support Letter', ...SLOT, booking: { kind: 'support-letter' } });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/client/i);
    expect(outlook.createOutlookEvent).not.toHaveBeenCalled();
  });

  test('a travel block without its route is refused before anything is written', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Travel', ...SLOT, categories: ['Travel'], booking: { kind: 'travel-block' } });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/start and an end/i);
    expect(db.createEvent).not.toHaveBeenCalled();
  });

  test('a read-only account cannot book a travel block', async () => {
    as('read_only');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Travel', ...SLOT, categories: ['Travel'],
      booking: { kind: 'travel-block', route: { from: 'A', to: 'B' } } });
    expect(r.status).toBe(403);
    expect(db.createEvent).not.toHaveBeenCalled();
  });

  test('a travel block is saved as travel with its route, and no Splose link', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Travel: A → B', ...SLOT, location: 'B', categories: ['Travel'],
      booking: { kind: 'travel-block', clientId: '501', clientName: 'Bo B', route: { from: 'A', to: 'B', minutes: 20, distanceKm: 12 } } });
    expect(r.status).toBe(201);
    expect(db.createEvent.mock.calls[0][1].eventType).toBe('travel');
    const store = db.pool.query.mock.calls.find(([t]) => /jsonb_build_object\('booking'/.test(t));
    expect(JSON.parse(store[1][1])).toEqual({ kind: 'travel-block', group: 'travel', clientId: '501', clientName: 'Bo B',
      route: { from: 'A', to: 'B', minutes: 20, distanceKm: 12 } });
    expect(db.pool.query.mock.calls.some(([t]) => /SET client_id/.test(t))).toBe(false);
  });

  test('a flight is saved as travel with its cleaned flight details', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Flight QF643 PER→SYD', ...SLOT, location: 'Perth Airport', categories: ['Travel'],
      booking: { kind: 'flight', flight: { number: 'QF643', depUtc: '2026-11-20T01:35:00Z', arrUtc: '2026-11-20T05:45:00Z', junk: 1 } } });
    expect(r.status).toBe(201);
    expect(db.createEvent.mock.calls[0][1].eventType).toBe('travel');
    const store = db.pool.query.mock.calls.find(([t]) => /jsonb_build_object\('booking'/.test(t));
    expect(JSON.parse(store[1][1])).toEqual({ kind: 'flight', group: 'travel', clientId: null, clientName: null,
      flight: { number: 'QF643', depUtc: '2026-11-20T01:35:00.000Z', arrUtc: '2026-11-20T05:45:00.000Z' } });
  });

  test('a flight without its details is refused before anything is written', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Flight', ...SLOT, categories: ['Travel'], booking: { kind: 'flight' } });
    expect(r.status).toBe(400);
    expect(db.createEvent).not.toHaveBeenCalled();
  });

  test('a direct service without a client is refused', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Therapy', ...SLOT, booking: { kind: 'therapy' } });
    expect(r.status).toBe(400);
    expect(outlook.createOutlookEvent).not.toHaveBeenCalled();
  });

  test('Resource Preparation without a client: one event, its type stored, no Splose link', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Resource Preparation', ...SLOT, categories: ['Report Writing'], booking: { kind: 'resource-prep' } });
    expect(r.status).toBe(201);
    await outlookCopies();
    expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
    const store = db.pool.query.mock.calls.find(([t]) => /jsonb_build_object\('booking'/.test(t));
    expect(JSON.parse(store[1][1])).toEqual({ kind: 'resource-prep', group: 'nf2f', clientId: null, clientName: null });
    expect(db.pool.query.mock.calls.some(([t]) => /SET client_id/.test(t))).toBe(false);
  });

  test('Case Noting linked to a client keeps the client on the booking, not in client_id', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Case Noting — Bo B', ...SLOT, booking: { kind: 'case-noting', clientId: '501', clientName: 'Bo B' } });
    expect(r.status).toBe(201);
    const store = db.pool.query.mock.calls.find(([t]) => /jsonb_build_object\('booking'/.test(t));
    expect(JSON.parse(store[1][1])).toMatchObject({ kind: 'case-noting', clientId: '501' });
    expect(db.pool.query.mock.calls.some(([t]) => /SET client_id/.test(t))).toBe(false);
  });

  test('an event without an address is created (location optional)', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Telehealth', ...SLOT, booking: { kind: 'telehealth', clientId: '501' } });
    expect(r.status).toBe(201);
    await outlookCopies();
    expect(outlook.createOutlookEvent.mock.calls[0][1].location).toBe('');
  });

  test('a therapist cannot book a client outside her Splose caseload; nothing is written (3 Dec 2026)', async () => {
    as('therapist');
    const r = await request(app()).post('/api/outlook/events').send({ title: 'Therapy', ...SLOT, booking: { kind: 'therapy', clientId: '777' } });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('client_not_in_caseload');
    expect(db.createEvent).not.toHaveBeenCalled();
  });

  test('a double click (same requestId) makes one booking and answers both', async () => {
    as('therapist');
    const a = app();
    const body = { title: 'Emails', ...SLOT, booking: { kind: 'emails' }, requestId: 'req-aaaaaaaa-0001' };
    const [r1, r2] = await Promise.all([request(a).post('/api/outlook/events').send(body), request(a).post('/api/outlook/events').send(body)]);
    await outlookCopies();
    expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(1);
    expect([r1.status, r2.status]).toEqual([201, 201]);
    expect(r1.body.dbId).toBe(r2.body.dbId);
    expect([r1.body.duplicate, r2.body.duplicate].filter(Boolean)).toHaveLength(1);
    // A new click is a new booking.
    await request(a).post('/api/outlook/events').send({ ...body, requestId: 'req-aaaaaaaa-0002' });
    expect(outlook.createOutlookEvent).toHaveBeenCalledTimes(2);
  });

  test('a failed attempt can be retried with the same requestId', async () => {
    as('therapist');
    const a = app();
    // Local-first: an Outlook failure still saves the booking; only a failed
    // portal save is a failed attempt.
    db.createEvent.mockRejectedValueOnce(new Error('db down'));
    const body = { title: 'Phone Calls', ...SLOT, booking: { kind: 'phone-calls' }, requestId: 'req-bbbbbbbb-0001' };
    expect((await request(a).post('/api/outlook/events').send(body)).status).toBe(500);
    expect((await request(a).post('/api/outlook/events').send(body)).status).toBe(201);
  });

  test('unauthenticated callers are refused', async () => {
    expect((await request(app()).post('/api/outlook/events').send({ title: 'x', ...SLOT })).status).toBe(401);
  });
});

describe('PATCH /api/events/:dbId/travel — a moved leg', () => {
  test('an offset alone changes only the offset', async () => {
    as('therapist');
    db.pool.query.mockResolvedValue({ rows: [{ id: 'e1a00000-0000-4000-8000-0000000000e1', custom_metadata: { travel: { after: { kind: 'base', id: 'home-1' }, afterOffsetMin: 30 } } }] });
    const r = await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ afterOffsetMin: 30 });
    expect(r.status).toBe(200);
    const [sql, params] = db.pool.query.mock.calls.find(([t]) => /UPDATE events/.test(t));
    expect(sql).toMatch(/- \$4::text\[\]/);
    expect(JSON.parse(params[2])).toEqual({ afterOffsetMin: 30 });
    expect(params[3]).toEqual(['afterOffsetMin']);          // before/after answers untouched
    expect(params[1]).toBe(ME);                              // the caller's own row
  });

  test('null clears it; nonsense is refused; read-only accounts cannot move travel', async () => {
    as('therapist');
    db.pool.query.mockResolvedValue({ rows: [{ id: 'e1a00000-0000-4000-8000-0000000000e1', custom_metadata: {} }] });
    await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ beforeOffsetMin: null });
    const [, params] = db.pool.query.mock.calls.find(([t]) => /UPDATE events/.test(t));
    expect(JSON.parse(params[2])).toEqual({});
    expect(params[3]).toEqual(['beforeOffsetMin']);
    for (const v of [1.5, 'soon', 13 * 60]) {
      expect((await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ afterOffsetMin: v })).status).toBe(400);
    }
    as('read_only');
    expect((await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ afterOffsetMin: 30 })).status).toBe(403);
  });

  test('the gap choice (direct / home / automatic) is stored on its own; nonsense and read-only are refused', async () => {
    as('therapist');
    db.pool.query.mockResolvedValue({ rows: [{ id: 'e1a00000-0000-4000-8000-0000000000e1', custom_metadata: {} }] });
    await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ next: 'home', afterOffsetMin: null });
    let [, params] = db.pool.query.mock.calls.find(([t]) => /UPDATE events/.test(t));
    expect(JSON.parse(params[2])).toEqual({ next: 'home' });
    expect(params[3]).toEqual(['afterOffsetMin', 'next']);
    db.pool.query.mockClear();
    await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ next: null });
    [, params] = db.pool.query.mock.calls.find(([t]) => /UPDATE events/.test(t));
    expect([JSON.parse(params[2]), params[3]]).toEqual([{}, ['next']]);
    expect((await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ next: 'teleport' })).status).toBe(400);
    as('read_only');
    expect((await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ next: 'home' })).status).toBe(403);
  });

  test('the existing before/after body still replaces both answers', async () => {
    as('therapist');
    db.pool.query.mockResolvedValue({ rows: [{ id: 'e1a00000-0000-4000-8000-0000000000e1', custom_metadata: {} }] });
    await request(app()).patch('/api/events/e1a00000-0000-4000-8000-0000000000e1/travel').send({ before: null, after: { kind: 'base', id: 'home-1' } });
    const [, params] = db.pool.query.mock.calls.find(([t]) => /UPDATE events/.test(t));
    expect(params[3]).toEqual(['before', 'after']);
    expect(JSON.parse(params[2])).toEqual({ after: { kind: 'base', id: 'home-1' } });
  });
});

describe('non-face-to-face: several clients, or none (11 Oct 2026)', () => {
  test('case management is non-face-to-face; Custom is non-billable', () => {
    expect(rules.bookingGroup('case-management')).toBe('nf2f');
    expect(rules.bookingGroup('custom')).toBe('other');
    expect(rules.validateBooking({ booking: { kind: 'custom', clientId: 4 } }).booking.clientId).toBeNull();
  });
  test('a list of clients is kept, cleaned and de-duplicated; the first is the clientId', () => {
    const r = rules.validateBooking({ booking: { kind: 'case-management', clients: [
      { clientId: 7, clientName: 'Al' }, { clientId: '8', clientName: 'Bo' }, { clientId: 7, clientName: 'Al again' }] } });
    expect(r.booking).toEqual({ kind: 'case-management', group: 'nf2f', clientId: '7', clientName: 'Al',
      clients: [{ clientId: '7', clientName: 'Al' }, { clientId: '8', clientName: 'Bo' }] });
  });
  test('no clients = not billable: no client list at all; a bad id or too many clients are refused', () => {
    expect(rules.validateBooking({ booking: { kind: 'emails', clients: [] } }).booking).toEqual({ kind: 'emails', group: 'nf2f', clientId: null, clientName: null });
    expect(rules.validateBooking({ booking: { kind: 'emails', clients: [{ clientId: 'x y' }] } })).toEqual({ ok: false, error: 'Invalid client' });
    const many = Array.from({ length: 21 }, (_, i) => ({ clientId: String(i + 1) }));
    expect(rules.validateBooking({ booking: { kind: 'emails', clients: many } }).ok).toBe(false);
  });
});

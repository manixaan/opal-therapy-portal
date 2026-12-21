'use strict';

/** PUT /api/travel/outlook-sync (+ /batch) — the guard and the error mapping. */

let mockUser = null;
jest.mock('../database', () => ({ pool: { query: jest.fn() }, getUser: jest.fn() }));
jest.mock('../outlook-oauth', () => ({}));
jest.mock('../travel-outlook-sync', () => ({ syncDay: jest.fn(), syncDays: jest.fn() }));
jest.mock('../permissions', () => {
  const actual = jest.requireActual('../permissions');
  return { ...actual, requireAuth: (req, res, next) => {
    if (!mockUser) return res.status(401).json({ error: 'Not authenticated' });
    req.user = mockUser; req.session = { userId: mockUser.id }; next();
  } };
});

const request = require('supertest');
const express = require('express');
const sync = require('../travel-outlook-sync');
const app = () => { const a = express(); a.use(express.json()); a.use('/', require('../travel-sync-routes')); return a; };
const as = (role) => { mockUser = { id: 'aaaaaaaa-1111-4111-8111-111111111111', role, organisation_id: null }; };
beforeEach(() => { jest.clearAllMocks(); mockUser = null; });

test('signed-out and read-only accounts cannot sync travel', async () => {
  expect((await request(app()).put('/api/travel/outlook-sync').send({})).status).toBe(401);
  as('read_only');
  expect((await request(app()).put('/api/travel/outlook-sync').send({})).status).toBe(403);
  expect(sync.syncDay).not.toHaveBeenCalled();
});

test('a therapist syncs their own day; the service answer is passed through', async () => {
  as('therapist');
  sync.syncDay.mockResolvedValue({ status: 200, body: { ok: true, created: 1, updated: 0, removed: 0 } });
  const r = await request(app()).put('/api/travel/outlook-sync').send({ date: '2030-03-04', legs: [], seenEventIds: [] });
  expect([r.status, r.body.created]).toEqual([200, 1]);
  expect(sync.syncDay.mock.calls[0][1]).toBe(mockUser.id);           // always the caller, never a body field
});

test('Outlook writes off → 403 feature_disabled; not connected → 409; anything else → a plain 500', async () => {
  as('therapist');
  sync.syncDay.mockRejectedValueOnce(Object.assign(new Error('off'), { code: 'FEATURE_DISABLED' }));
  expect((await request(app()).put('/api/travel/outlook-sync').send({})).body.code).toBe('feature_disabled');
  sync.syncDay.mockRejectedValueOnce(new Error('Outlook not connected'));
  expect((await request(app()).put('/api/travel/outlook-sync').send({})).status).toBe(409);
  sync.syncDay.mockRejectedValueOnce(new Error('relation "x" does not exist'));
  const r = await request(app()).put('/api/travel/outlook-sync').send({});
  expect([r.status, r.body.error]).toEqual([500, 'Could not sync travel to Outlook']);   // no SQL leaked
});

// T-08: a week's ready days in one request.
describe('PUT /api/travel/outlook-sync/batch', () => {
  const put = (body) => request(app()).put('/api/travel/outlook-sync/batch').send(body);
  test('signed-out and read-only accounts cannot batch either', async () => {
    expect((await put({ days: [] })).status).toBe(401);
    as('read_only');
    expect((await put({ days: [] })).status).toBe(403);
    expect(sync.syncDays).not.toHaveBeenCalled();
  });
  test("each day's answer is passed through; the caller is always the session user", async () => {
    as('therapist');
    sync.syncDays.mockResolvedValue({ status: 200, results: [
      { date: '2030-03-04', status: 200, body: { ok: true, created: 1 } },
      { date: '2030-03-05', status: 409, body: { code: 'stale_view' } },
    ] });
    const r = await put({ days: [{ date: '2030-03-04' }, { date: '2030-03-05' }], userId: 'someone-else' });
    expect(r.status).toBe(200);
    expect(r.body.results.map((x) => [x.date, x.status])).toEqual([['2030-03-04', 200], ['2030-03-05', 409]]);
    expect(sync.syncDays.mock.calls[0][1]).toBe(mockUser.id);
  });
  test('a thrown day error is mapped like the single route — no internal detail', async () => {
    as('therapist');
    sync.syncDays.mockResolvedValue({ status: 200, results: [
      { date: '2030-03-04', error: Object.assign(new Error('off'), { code: 'FEATURE_DISABLED' }) },
    ] });
    expect((await put({ days: [{}] })).body.results[0]).toEqual({ date: '2030-03-04', status: 403, body: { error: 'Outlook write-back is turned off', code: 'feature_disabled' } });
    sync.syncDays.mockResolvedValue({ status: 200, results: [{ date: '2030-03-04', error: new Error('relation "x" does not exist') }] });
    expect((await put({ days: [{}] })).body.results[0]).toEqual({ date: '2030-03-04', status: 500, body: { error: 'Could not sync travel to Outlook' } });
  });
  test('a malformed batch answer is passed through as is', async () => {
    as('therapist');
    sync.syncDays.mockResolvedValue({ status: 400, body: { error: 'days must be a list of 1 to 7 days' } });
    expect((await put({})).status).toBe(400);
  });
});

describe('GET /api/travel/calendar-minutes — the frozen legs of past days (owner, 6 Dec 2026)', () => {
  const db = require('../database');
  test('signed-out and read-only accounts are refused; nothing is read', async () => {
    expect((await request(app()).get('/api/travel/calendar-minutes?from=2026-11-01&to=2026-11-07')).status).toBe(401);
    as('read_only');
    expect((await request(app()).get('/api/travel/calendar-minutes?from=2026-11-01&to=2026-11-07')).status).toBe(403);
    expect(db.pool.query).not.toHaveBeenCalled();
  });
  test('bad or too-wide ranges are a 400', async () => {
    as('therapist');
    for (const q of ['from=x&to=2026-11-07', 'from=2026-11-08&to=2026-11-07', 'from=2026-02-30&to=2026-03-02', 'from=2026-01-01&to=2026-03-01']) {
      expect((await request(app()).get('/api/travel/calendar-minutes?' + q)).status).toBe(400);
    }
    expect(db.pool.query).not.toHaveBeenCalled();
  });
  test("the caller's own past days only, grouped by date; errors say nothing internal", async () => {
    as('therapist');
    db.pool.query.mockResolvedValueOnce({ rows: [{ d: '2026-11-02', origin: 'A', destination: 'B', minutes: 22, source: 'calendar' }] });
    const r = await request(app()).get('/api/travel/calendar-minutes?from=2026-11-01&to=2026-11-07');
    expect(r.status).toBe(200);
    expect(r.body.days).toEqual({ '2026-11-02': [{ origin: 'A', destination: 'B', minutes: 22, source: 'calendar' }] });
    const [sql, params] = db.pool.query.mock.calls[0];
    expect(params[0]).toBe(mockUser.id);
    expect(sql).toMatch(/local_date < \$4::date/);
    db.pool.query.mockRejectedValueOnce(new Error('relation secret_table does not exist'));
    const e = await request(app()).get('/api/travel/calendar-minutes?from=2026-11-01&to=2026-11-07');
    expect(e.status).toBe(500);
    expect(JSON.stringify(e.body)).not.toMatch(/secret_table/);
  });
});

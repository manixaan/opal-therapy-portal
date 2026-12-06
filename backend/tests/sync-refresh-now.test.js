'use strict';

/**
 * POST /api/sync-settings/refresh-now — the header sync pill (6 Dec 2026).
 * One click drops the shared Splose copy (at most once per 30 s) and runs the
 * caller's own Outlook catch-up when Outlook → portal is not switched off.
 */

jest.mock('../database', () => ({
  pool: { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }) },
  getUser: jest.fn(),
  logAuditEvent: jest.fn().mockResolvedValue(null),
}));
jest.mock('../outlook-oauth', () => ({}));
jest.mock('../splose-api', () => ({ isConfigured: jest.fn(() => true), invalidateCache: jest.fn() }));
jest.mock('../sync-preferences', () => ({
  ...jest.requireActual('../sync-preferences'),
  effectiveOrNull: jest.fn(async () => ({})),
  allows: jest.fn(() => true),
}));

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const db = require('../database');
const splose = require('../splose-api');
const prefs = require('../sync-preferences');
const routes = require('../sync-settings-routes');

function buildApp(userId, runner) {
  const app = express();
  app.use(bodyParser.json());
  app.use((req, _res, next) => { req.session = userId ? { userId } : {}; next(); });
  if (runner) app.set('forceSyncRunner', runner);
  app.use('/', routes);
  return app;
}
const asRole = (role) => db.getUser.mockResolvedValue({ id: 'u1', role, is_active: true, account_status: 'active', organisation_id: 'o1' });

beforeEach(() => {
  jest.clearAllMocks();
  routes._resetBackfill();
  prefs.allows.mockReturnValue(true);
  splose.isConfigured.mockReturnValue(true);
});

test('no session → 401, nothing refreshed', async () => {
  const runner = jest.fn();
  const res = await request(buildApp(null, runner)).post('/api/sync-settings/refresh-now');
  expect(res.status).toBe(401);
  expect(splose.invalidateCache).not.toHaveBeenCalled();
  expect(runner).not.toHaveBeenCalled();
});

test.each(['read_only', 'pre_employee'])('%s → 403, nothing refreshed', async (role) => {
  asRole(role);
  const runner = jest.fn();
  const res = await request(buildApp('u1', runner)).post('/api/sync-settings/refresh-now');
  expect(res.status).toBe(403);
  expect(splose.invalidateCache).not.toHaveBeenCalled();
  expect(runner).not.toHaveBeenCalled();
});

test('drops the Splose copy and runs my own Outlook catch-up, audited with counts only', async () => {
  asRole('therapist');
  const runner = jest.fn(async () => ({ skipped: false, upserted: 3, removed: 1, errors: [] }));
  const res = await request(buildApp('u1', runner)).post('/api/sync-settings/refresh-now');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: true, splose: 'refreshed', outlook: { ran: true, upserted: 3, removed: 1, errors: 0 } });
  expect(splose.invalidateCache).toHaveBeenCalledWith();
  expect(runner).toHaveBeenCalledWith({ manual: true, userId: 'u1' });
  expect(db.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
    action: 'sync_settings.refreshed_now', metadata: { splose: 'refreshed', outlookRan: true, upserted: 3, removed: 1 } }));
});

test('a second click within 30 s does not hit Splose again', async () => {
  asRole('owner');
  const runner = jest.fn(async () => ({ upserted: 0, removed: 0 }));
  const app = buildApp('u1', runner);
  await request(app).post('/api/sync-settings/refresh-now');
  const res = await request(app).post('/api/sync-settings/refresh-now');
  expect(res.body.splose).toBe('recent');
  expect(splose.invalidateCache).toHaveBeenCalledTimes(1);
  expect(runner).toHaveBeenCalledTimes(2);
});

test('Outlook → portal switched off: Outlook is not read', async () => {
  asRole('therapist');
  prefs.allows.mockReturnValue(false);
  const runner = jest.fn();
  const res = await request(buildApp('u1', runner)).post('/api/sync-settings/refresh-now');
  expect(res.body.outlook).toEqual({ ran: false, reason: 'sync_off' });
  expect(runner).not.toHaveBeenCalled();
  expect(splose.invalidateCache).toHaveBeenCalled();
});

test('a sync already running and Splose not set up are reported, not errors', async () => {
  asRole('therapist');
  splose.isConfigured.mockReturnValue(false);
  const runner = jest.fn(async () => ({ skipped: true }));
  const res = await request(buildApp('u1', runner)).post('/api/sync-settings/refresh-now');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: true, splose: 'not_configured', outlook: { ran: false, reason: 'already_running' } });
  expect(splose.invalidateCache).not.toHaveBeenCalled();
});

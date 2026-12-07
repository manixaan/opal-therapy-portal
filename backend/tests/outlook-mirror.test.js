'use strict';

/**
 * OUTLOOK-ONLY MIRROR — propagation + flag-gating unit tests (2026-08-09)
 *
 * The calendar integration is Outlook-only: the app and Outlook mirror each
 * other two ways, and Splose serves patient/client data only. These tests pin:
 *
 *   1. App → Outlook update propagation (PATCH /api/outlook/events/:dbId):
 *      - local change is saved FIRST and persists when the Graph PATCH fails
 *        (graceful degradation: sync_log 'failed' + sync_status 'pending')
 *      - Graph success marks sync_status 'synced' and logs success
 *      - staged-rollout flag off ⇒ the portal edit is saved (local-first) and
 *        an Outlook-linked row is held sync_status 'pending' in that same
 *        write, so a later delta cannot snap it back; Outlook is not called
 *   1b. Routing address (PATCH /api/outlook/events/:dbId/location):
 *      - ownership is checked BEFORE the write; a non-owner gets 404, no write
 *   2. App → Outlook delete propagation (DELETE /api/outlook/events/:dbId):
 *      - Graph failure is non-fatal; the local soft-delete always happens
 *      - delete and restore use only the calendar owner's own token
 *   3. Splose calendar decoupling flag surface:
 *      - GET /api/splose/sync-status reports calendarSyncEnabled=false unless
 *        ENABLE_SPLOSE_CALENDAR_SYNC is exactly 'true' (fail-closed)
 *
 * Graph is mocked at the module boundary (established pattern — no network).
 */

jest.mock('../database', () => ({
  pool: { query: jest.fn() },
  getUser: jest.fn(),
  updateUserTokens: jest.fn().mockResolvedValue({}),
  updateEvent: jest.fn().mockResolvedValue({}),
  updateEventManualLocation: jest.fn().mockResolvedValue({}),
  updateEventOutlookId: jest.fn().mockResolvedValue({}),
  updateEventWriteError: jest.fn().mockResolvedValue({}),
  upsertOutlookEvent: jest.fn().mockResolvedValue({}),
  softDeleteEventByOutlookId: jest.fn().mockResolvedValue(null),
  getDeltaState: jest.fn().mockResolvedValue(null),
  saveDeltaState: jest.fn().mockResolvedValue(null),
  getEvents: jest.fn().mockResolvedValue([]),
  createEvent: jest.fn(),
  logAuditEvent: jest.fn().mockResolvedValue(null),
  getTherapistProfile: jest.fn().mockResolvedValue(null),
}));

jest.mock('../outlook-oauth', () => ({
  getAuthorizationUrl: jest.fn(),
  getAccessToken: jest.fn(),
  getMicrosoftUser: jest.fn(),
  refreshAccessToken: jest.fn(),
  getOutlookCalendarEvents: jest.fn().mockResolvedValue([]),
  getOutlookCalendarDelta: jest.fn().mockResolvedValue({ changed: [], deleted: [], deltaToken: 't' }),
  createOutlookEvent: jest.fn(),
  updateOutlookEvent: jest.fn(),
  deleteOutlookEvent: jest.fn(),
}));

jest.mock('../splose-api', () => ({}));

const express    = require('express');
const bodyParser = require('body-parser');
const request    = require('supertest');

const db         = require('../database');
const outlookApi = require('../outlook-oauth');

const USER_ID = 'user-mirror-001';
const DB_ID   = '0e1d0b1a-0000-4000-8000-000000000001'; // events.id is a UUID (requireEventUuid)
const OL_ID   = 'AAMkMirror123==';

const ACTIVE_USER = {
  id: USER_ID, email: 'mirror@test.invalid', role: 'owner', is_active: true,
  access_token: 'valid-token', refresh_token: 'refresh-token',
  token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
};

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  // Authenticated session shim (requireAuth reads session.userId then db.getUser)
  app.use((req, res, next) => { req.session = { userId: USER_ID }; next(); });
  app.use('/', require('../routes'));
  return app;
}

/** pool.query router: SELECT of the event row returns outlookId (or null). */
function primePoolQuery({ outlookId } = {}) {
  db.pool.query.mockImplementation((sql) => {
    if (/SELECT outlook_id/.test(sql)) {
      return Promise.resolve({ rows: [{ outlook_id: outlookId, title: 'Client Appointment — Test Patient' }], rowCount: 1 });
    }
    if (/SET is_deleted = TRUE[\s\S]*RETURNING id/.test(sql)) return Promise.resolve({ rows: [{ id: DB_ID }], rowCount: 1 }); // guarded soft-delete (OWNERCAL-D1-2)
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  db.getUser.mockResolvedValue({ ...ACTIVE_USER });
  db.updateEvent.mockResolvedValue({});
  db.pool.query.mockResolvedValue({ rows: [], rowCount: 0 });
  delete process.env.ENABLE_OUTLOOK_WRITE;
  delete process.env.ENABLE_SPLOSE_CALENDAR_SYNC;
});

afterAll(() => {
  delete process.env.ENABLE_OUTLOOK_WRITE;
  delete process.env.ENABLE_SPLOSE_CALENDAR_SYNC;
});

// ─────────────────────────────────────────────────────────────────────────────
//  1. App → Outlook UPDATE propagation
// ─────────────────────────────────────────────────────────────────────────────

describe('PATCH /api/outlook/events/:dbId — app → Outlook update propagation', () => {
  const patchBody = { title: 'Client Appointment — Test Patient', startTime: '2026-08-10T09:00:00+08:00', endTime: '2026-08-10T10:00:00+08:00', location: '12 Example St, Willetton' };

  test('success: local row saved first, Graph PATCH sent, sync marked synced', async () => {
    primePoolQuery({ outlookId: OL_ID });
    outlookApi.updateOutlookEvent.mockResolvedValueOnce({ outlookId: OL_ID, updated: true });

    const res = await request(buildApp()).patch(`/api/outlook/events/${DB_ID}`).send(patchBody);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, outlookId: OL_ID, savedToDb: true, savedToOutlook: true });

    // Local persistence happens BEFORE the Graph call
    const localOrder = db.updateEvent.mock.invocationCallOrder[0];
    const graphOrder = outlookApi.updateOutlookEvent.mock.invocationCallOrder[0];
    expect(localOrder).toBeLessThan(graphOrder);

    // Propagation payload carries exactly the edited fields
    expect(outlookApi.updateOutlookEvent).toHaveBeenCalledWith('valid-token', OL_ID, {
      title: patchBody.title, startTime: patchBody.startTime, endTime: patchBody.endTime, location: patchBody.location,
    });

    // First local write persists the field changes; a follow-up marks synced
    expect(db.updateEvent).toHaveBeenCalledWith(DB_ID, expect.objectContaining({ title: patchBody.title, lastModifiedBy: 'app' }));
    expect(db.updateEvent).toHaveBeenCalledWith(DB_ID, { syncStatus: 'synced' });

    const syncLogCalls = db.pool.query.mock.calls.filter(([sql]) => /INSERT INTO sync_log/.test(sql));
    expect(syncLogCalls).toHaveLength(1);
    expect(syncLogCalls[0][0]).toContain("'success'");
  });

  test('Graph failure degrades gracefully: local change PERSISTS, 200 with savedToOutlook=false, failure logged', async () => {
    primePoolQuery({ outlookId: OL_ID });
    outlookApi.updateOutlookEvent.mockRejectedValueOnce(new Error('Graph 503'));

    const res = await request(buildApp()).patch(`/api/outlook/events/${DB_ID}`).send(patchBody);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, savedToDb: true, savedToOutlook: false });
    expect(res.body.syncError).toContain('Graph 503');

    // The local edit was saved and NOT rolled back
    expect(db.updateEvent).toHaveBeenCalledWith(DB_ID, expect.objectContaining({ title: patchBody.title, lastModifiedBy: 'app' }));
    // The row is flagged for reconciliation
    expect(db.updateEvent).toHaveBeenCalledWith(DB_ID, { syncStatus: 'pending' });

    const syncLogCalls = db.pool.query.mock.calls.filter(([sql]) => /INSERT INTO sync_log/.test(sql));
    expect(syncLogCalls).toHaveLength(1);
    expect(syncLogCalls[0][0]).toContain("'failed'");
    expect(syncLogCalls[0][1]).toEqual([DB_ID, 'Graph 503']);
  });

  // LOCAL-FIRST (29 Sep 2026): the portal calendar works without Outlook. With
  // write-back off, or on a portal-only row, the edit is saved and Outlook is
  // simply not touched.
  test('staged-rollout flag off: the portal edit is saved, Outlook is not called', async () => {
    process.env.ENABLE_OUTLOOK_WRITE = 'false';
    primePoolQuery({ outlookId: OL_ID });

    const res = await request(buildApp()).patch(`/api/outlook/events/${DB_ID}`).send(patchBody);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, savedToDb: true, savedToOutlook: false, outlookStatus: 'disabled' });
    expect(db.updateEvent).toHaveBeenCalledTimes(1);
    // 10 Oct 2026: the one local write also holds the Outlook-linked row as
    // 'pending' — a 'synced' row let the next delta put Outlook's old time back.
    expect(db.updateEvent).toHaveBeenCalledWith(DB_ID, expect.objectContaining({
      title: patchBody.title, startTime: patchBody.startTime, lastModifiedBy: 'app', syncStatus: 'pending',
    }));
    expect(outlookApi.updateOutlookEvent).not.toHaveBeenCalled();
  });

  // 1 Dec 2026 (100): an unlinked event is handed to the Outlook push sweep
  // (which creates it, never updates) — here the sweep cannot run, so 'queued'.
  test('row without an outlook_id (portal-only event) is edited locally, queued for the push sweep', async () => {
    primePoolQuery({ outlookId: null });

    const res = await request(buildApp()).patch(`/api/outlook/events/${DB_ID}`).send(patchBody);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, savedToDb: true, savedToOutlook: false, outlookStatus: 'queued' });
    expect(db.updateEvent).toHaveBeenCalledTimes(1);
    // Nothing to mirror, so nothing is left waiting for Outlook.
    expect(db.updateEvent.mock.calls[0][1].syncStatus).toBeUndefined();
    expect(outlookApi.updateOutlookEvent).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  1b. Routing address — ownership before the write (10 Oct 2026)
// ─────────────────────────────────────────────────────────────────────────────

describe('PATCH /api/outlook/events/:dbId/location — ownership before the write', () => {
  test("someone else's event: 404 and the address is NOT written", async () => {
    // The ownership SELECT (id + caller's user_id) finds nothing.
    db.pool.query.mockImplementation(() => Promise.resolve({ rows: [], rowCount: 0 }));

    const res = await request(buildApp())
      .patch(`/api/outlook/events/${DB_ID}/location`).send({ location: '1 Elsewhere Rd, Joondalup' });

    expect(res.status).toBe(404);
    const ownership = db.pool.query.mock.calls.find(([sql]) => /SELECT outlook_id FROM events WHERE id = \$1 AND user_id = \$2/.test(sql));
    expect(ownership[1]).toEqual([DB_ID, USER_ID]);
    expect(db.updateEventManualLocation).not.toHaveBeenCalled();
    expect(outlookApi.updateOutlookEvent).not.toHaveBeenCalled();
  });

  test('own event: ownership checked first, then the address saved and mirrored', async () => {
    primePoolQuery({ outlookId: OL_ID });

    const res = await request(buildApp())
      .patch(`/api/outlook/events/${DB_ID}/location`).send({ location: '12 Example St, Willetton' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, savedToDb: true, savedToOutlook: true });
    expect(db.updateEventManualLocation).toHaveBeenCalledWith(DB_ID, expect.objectContaining({ address: '12 Example St, Willetton' }));
    const selectIdx = db.pool.query.mock.calls.findIndex(([sql]) => /SELECT outlook_id/.test(sql));
    expect(db.pool.query.mock.invocationCallOrder[selectIdx])
      .toBeLessThan(db.updateEventManualLocation.mock.invocationCallOrder[0]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  2. App → Outlook DELETE propagation
// ─────────────────────────────────────────────────────────────────────────────

describe('DELETE /api/outlook/events/:dbId — app → Outlook delete propagation', () => {
  test('Graph delete success: Outlook deleted AND local row soft-deleted', async () => {
    primePoolQuery({ outlookId: OL_ID });
    outlookApi.deleteOutlookEvent.mockResolvedValueOnce({ deleted: true });

    const res = await request(buildApp()).delete(`/api/outlook/events/${DB_ID}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, deletedFromOutlook: true, outlookStatus: 'deleted' });
    expect(outlookApi.deleteOutlookEvent).toHaveBeenCalledWith('valid-token', OL_ID);

    const softDelete = db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = TRUE/.test(sql));
    expect(softDelete).toBeDefined();
    expect(softDelete[1]).toEqual([DB_ID, USER_ID]);
  });

  test('OWNERCAL-D1-2 an already-deleted event is 404: the lookup and the soft-delete skip tombstoned rows, no audit', async () => {
    primePoolQuery({ outlookId: OL_ID });
    // Lost race: the row was tombstoned between the lookup and the UPDATE.
    const base = db.pool.query.getMockImplementation();
    db.pool.query.mockImplementation((sql, params) => (/SET is_deleted = TRUE[\s\S]*RETURNING id/.test(sql)
      ? Promise.resolve({ rows: [], rowCount: 0 }) : base(sql, params)));

    const res = await request(buildApp()).delete(`/api/outlook/events/${DB_ID}`);

    expect(res.status).toBe(404);
    const lookup = db.pool.query.mock.calls.find(([sql]) => /SELECT outlook_id/.test(sql));
    expect(lookup[0]).toMatch(/is_deleted IS NULL OR is_deleted = FALSE/);
    const softDelete = db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = TRUE/.test(sql));
    expect(softDelete[0]).toMatch(/is_deleted IS NULL OR is_deleted = FALSE/);
    expect(db.logAuditEvent.mock.calls.filter(([a]) => a && a.action === 'calendar.event_deleted')).toHaveLength(0);
  });

  test('Graph delete failure is non-fatal: local soft-delete still happens', async () => {
    primePoolQuery({ outlookId: OL_ID });
    outlookApi.deleteOutlookEvent.mockRejectedValueOnce(new Error('ErrorItemNotFound'));

    const res = await request(buildApp()).delete(`/api/outlook/events/${DB_ID}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, deletedFromOutlook: false, outlookStatus: 'failed' });

    const softDelete = db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = TRUE/.test(sql));
    expect(softDelete).toBeDefined();
  });

  // 10 Oct 2026: no org-member fallback. Another person's token can only miss
  // (404) or act on their mailbox; the create path already refuses it.
  test("caller without an Outlook token: no other person's token is borrowed, local soft-delete still happens", async () => {
    primeOtherConnectedUser({ outlookId: OL_ID });

    const res = await request(buildApp()).delete(`/api/outlook/events/${DB_ID}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, deleted: 1, deletedFromOutlook: false, outlookStatus: 'not_connected' });
    expect(db.pool.query.mock.calls.find(([sql]) => /access_token IS NOT NULL/.test(sql))).toBeUndefined();
    expect(db.getUser).not.toHaveBeenCalledWith(OTHER_ID);
    expect(outlookApi.deleteOutlookEvent).not.toHaveBeenCalled();
    const softDelete = db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = TRUE/.test(sql));
    expect(softDelete[1]).toEqual([DB_ID, USER_ID]);
  });
});

const OTHER_ID = 'user-mirror-other-002';
/** The caller has no Outlook token; an older org member does (the old fallback's pick). */
function primeOtherConnectedUser({ outlookId = OL_ID, restoreRow = null } = {}) {
  db.getUser.mockImplementation(async (id) => (id === OTHER_ID
    ? { ...ACTIVE_USER, id: OTHER_ID, email: 'other@test.invalid', access_token: 'other-token' }
    : { ...ACTIVE_USER, access_token: null, refresh_token: null }));
  db.pool.query.mockImplementation((sql) => {
    if (/access_token IS NOT NULL/.test(sql)) return Promise.resolve({ rows: [{ id: OTHER_ID }], rowCount: 1 });
    if (restoreRow && /categories, is_deleted/.test(sql)) return Promise.resolve({ rows: [restoreRow], rowCount: 1 });
    if (!restoreRow && /SELECT outlook_id/.test(sql)) {
      return Promise.resolve({ rows: [{ outlook_id: outlookId, title: 'Client Appointment — Test Patient' }], rowCount: 1 });
    }
    if (/SET is_deleted = TRUE[\s\S]*RETURNING id/.test(sql)) return Promise.resolve({ rows: [{ id: DB_ID }], rowCount: 1 }); // guarded soft-delete (OWNERCAL-D1-2)
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
//  2b. DELETE cascade — travel blocks go with their event (2026-08-09)
// ─────────────────────────────────────────────────────────────────────────────

describe('DELETE /api/outlook/events/:dbId — travel-block cascade + dryRun', () => {
  const EV_START = '2026-08-10T02:00:00Z';
  const EV_END   = '2026-08-10T03:00:00Z';
  const TB_LINKED   = 'tb-linked-0001';
  const TB_ADJACENT = 'tb-adjacent-0002';
  const TB_OL_ID    = 'AAMkTravel456==';

  const CANDIDATES = [
    { id: TB_LINKED, title: '🚗 Travel: Base → Client', event_type: 'travel',
      outlook_id: TB_OL_ID, related_event_id: DB_ID,
      start_time: '2026-08-10T01:30:00Z', end_time: '2026-08-10T01:45:00Z' },
    { id: TB_ADJACENT, title: '🚗 Travel: Client → Next suburb', event_type: 'travel',
      outlook_id: null, related_event_id: null,
      start_time: EV_END, end_time: '2026-08-10T03:15:00Z' }, // starts at event end, other end free
    { id: 'tb-unrelated', title: '🚗 Travel: elsewhere', event_type: 'travel',
      outlook_id: null, related_event_id: null,
      start_time: '2026-08-10T07:00:00Z', end_time: '2026-08-10T07:20:00Z' },
  ];

  function primeCascade({ candidates = CANDIDATES, candidatesFail = false } = {}) {
    db.pool.query.mockImplementation((sql) => {
      if (/SELECT outlook_id/.test(sql)) {
        return Promise.resolve({ rows: [{
          outlook_id: OL_ID, title: 'Client Appointment — Test Patient',
          start_time: EV_START, end_time: EV_END,
        }], rowCount: 1 });
      }
      if (/cascade-candidates/.test(sql)) {
        if (candidatesFail) return Promise.reject(new Error('candidates query down'));
        return Promise.resolve({ rows: candidates, rowCount: candidates.length });
      }
      if (/SET is_deleted = TRUE[\s\S]*RETURNING id/.test(sql)) return Promise.resolve({ rows: [{ id: DB_ID }], rowCount: 1 }); // guarded soft-delete (OWNERCAL-D1-2)
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
  }

  test('dryRun=1 previews the cascade without deleting anything anywhere', async () => {
    primeCascade();

    const res = await request(buildApp()).delete(`/api/outlook/events/${DB_ID}?dryRun=1`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ok: true, dryRun: true, deleted: 0, travelBlocksDeleted: 2,
    });
    expect(res.body.travelBlockIds.sort()).toEqual([TB_ADJACENT, TB_LINKED].sort());
    expect(res.body.travelBlockIds).not.toContain('tb-unrelated');

    // NOTHING was deleted — no tombstones, no Graph calls
    expect(db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = TRUE/.test(sql))).toBeUndefined();
    expect(outlookApi.deleteOutlookEvent).not.toHaveBeenCalled();
  });

  test('real delete cascades: blocks soft-deleted locally + best-effort Graph delete each', async () => {
    primeCascade();
    outlookApi.deleteOutlookEvent.mockResolvedValue({ deleted: true });

    const res = await request(buildApp()).delete(`/api/outlook/events/${DB_ID}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, deleted: 1, travelBlocksDeleted: 2, deletedFromOutlook: true });
    expect(res.body.travelBlockTitles).toContain('🚗 Travel: Base → Client');

    // Graph: main event + the linked block (the adjacent block has no outlook_id)
    const graphIds = outlookApi.deleteOutlookEvent.mock.calls.map(([, id]) => id);
    expect(graphIds).toEqual(expect.arrayContaining([OL_ID, TB_OL_ID]));
    expect(graphIds).toHaveLength(2);

    // Local: main tombstone (user-scoped) + cascade tombstone via id = ANY
    const softDeletes = db.pool.query.mock.calls.filter(([sql]) => /SET is_deleted = TRUE/.test(sql));
    expect(softDeletes).toHaveLength(2);
    expect(softDeletes[0][1]).toEqual([DB_ID, USER_ID]);
    expect(softDeletes[1][0]).toMatch(/id = ANY/);
    expect(softDeletes[1][1][0].sort()).toEqual([TB_ADJACENT, TB_LINKED].sort());
    expect(softDeletes[1][1][1]).toBe(USER_ID);

    // Audited with the cascade size (identifiers only)
    expect(db.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'calendar.event_deleted',
      metadata: expect.objectContaining({ travelBlocksDeleted: 2 }),
    }));
  });

  test('cascade lookup failure is non-fatal: the event itself still deletes', async () => {
    primeCascade({ candidatesFail: true });
    outlookApi.deleteOutlookEvent.mockResolvedValueOnce({ deleted: true });

    const res = await request(buildApp()).delete(`/api/outlook/events/${DB_ID}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, deleted: 1, travelBlocksDeleted: 0 });

    const softDeletes = db.pool.query.mock.calls.filter(([sql]) => /SET is_deleted = TRUE/.test(sql));
    expect(softDeletes).toHaveLength(1); // main event only
    expect(softDeletes[0][1]).toEqual([DB_ID, USER_ID]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  2c. POST /api/outlook/events/:dbId/restore — Cmd+Z undo (2026-08-09)
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/outlook/events/:dbId/restore — soft-delete undo', () => {
  const TB_ID    = 'tb-restore-0001';
  const TB_OL_ID = 'AAMkTravelOld==';

  /** pool.query router for the restore flow. */
  function primeRestore({ found = true, isDeleted = true, eventOutlookId = null,
                          travelRows = [] } = {}) {
    db.pool.query.mockImplementation((sql) => {
      if (/categories, is_deleted/.test(sql)) {
        if (!found) return Promise.resolve({ rows: [], rowCount: 0 });
        return Promise.resolve({ rows: [{
          id: DB_ID, outlook_id: eventOutlookId, title: 'Client Appointment — Test Patient',
          start_time: '2026-08-10T02:00:00Z', end_time: '2026-08-10T03:00:00Z',
          location: '12 Example St, Willetton', categories: ['Client Appointments'],
          is_deleted: isDeleted,
        }], rowCount: 1 });
      }
      if (/restore-travel-validation/.test(sql)) {
        return Promise.resolve({ rows: travelRows, rowCount: travelRows.length });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
  }

  test('restores own deleted event: 200, un-tombstone is user-scoped, audited with counts', async () => {
    primeRestore(); // no outlook_id anywhere → purely local restore

    const res = await request(buildApp())
      .post(`/api/outlook/events/${DB_ID}/restore`).send({ travelBlockIds: [] });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ok: true, restored: 1, travelBlocksRestored: 0,
      outlookRecreated: 0, outlookPending: 0, outlookStatus: 'not_linked',
    });

    const unDelete = db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = FALSE/.test(sql));
    expect(unDelete).toBeDefined();
    expect(unDelete[1]).toEqual([[DB_ID], USER_ID]);

    // No Outlook involvement for rows that never had an outlook_id
    expect(outlookApi.createOutlookEvent).not.toHaveBeenCalled();

    expect(db.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'calendar.event_restored', targetId: DB_ID,
      metadata: expect.objectContaining({ travelBlocksRestored: 0 }),
    }));
  });

  test('travel ids are validated (own + travel + deleted): only checked-out ids are restored', async () => {
    primeRestore({ travelRows: [{
      id: TB_ID, outlook_id: null, title: '🚗 Travel: Base → Client',
      start_time: '2026-08-10T01:30:00Z', end_time: '2026-08-10T01:45:00Z',
      location: '', categories: ['Travel'],
    }] });

    const res = await request(buildApp())
      .post(`/api/outlook/events/${DB_ID}/restore`)
      .send({ travelBlockIds: [TB_ID, 'tb-not-mine-or-not-travel'] });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, travelBlocksRestored: 1 });
    expect(res.body.travelBlockIds).toEqual([TB_ID]);

    // The validation query carries every requested id, scoped to the caller
    const validation = db.pool.query.mock.calls.find(([sql]) => /restore-travel-validation/.test(sql));
    expect(validation).toBeDefined();
    expect(validation[1]).toEqual([[TB_ID, 'tb-not-mine-or-not-travel'], USER_ID]);

    // Only the event + the VALIDATED block are un-tombstoned
    const unDelete = db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = FALSE/.test(sql));
    expect(unDelete[1]).toEqual([[DB_ID, TB_ID], USER_ID]);
  });

  test('rows that HAD an outlook_id are re-created in Graph and store the NEW id', async () => {
    primeRestore({
      eventOutlookId: OL_ID,
      travelRows: [{
        id: TB_ID, outlook_id: TB_OL_ID, title: '🚗 Travel: Base → Client',
        start_time: '2026-08-10T01:30:00Z', end_time: '2026-08-10T01:45:00Z',
        location: '', categories: ['Travel'],
      }],
    });
    outlookApi.createOutlookEvent
      .mockResolvedValueOnce({ outlookId: 'AAMkNewMain==' })
      .mockResolvedValueOnce({ outlookId: 'AAMkNewTravel==' });

    const res = await request(buildApp())
      .post(`/api/outlook/events/${DB_ID}/restore`).send({ travelBlockIds: [TB_ID] });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, outlookRecreated: 2, outlookPending: 0, outlookStatus: 'synced' });
    expect(outlookApi.createOutlookEvent).toHaveBeenCalledTimes(2);

    // Linked through the release-and-link transaction (a delta twin imported
    // in the gap must not trip the unique index), then stamped as the app's.
    expect(db.updateEventOutlookId.mock.calls).toEqual([
      [DB_ID, 'AAMkNewMain=='],
      [TB_ID, 'AAMkNewTravel=='],
    ]);
    const stamps = db.pool.query.mock.calls.filter(([sql]) => /SET last_modified_by = 'app' WHERE id = \$1 AND user_id = \$2/.test(sql));
    expect(stamps.map(([, params]) => params)).toEqual([[DB_ID, USER_ID], [TB_ID, USER_ID]]);

    const syncLogs = db.pool.query.mock.calls.filter(([sql]) => /INSERT INTO sync_log/.test(sql));
    expect(syncLogs).toHaveLength(2);
    syncLogs.forEach(([sql]) => expect(sql).toContain("'success'"));
  });

  test('Graph re-create failure is LOCAL-FIRST: row stays restored, flagged pending, failure logged', async () => {
    primeRestore({ eventOutlookId: OL_ID });
    outlookApi.createOutlookEvent.mockRejectedValueOnce(new Error('Graph 503'));

    const res = await request(buildApp())
      .post(`/api/outlook/events/${DB_ID}/restore`).send({});

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, restored: 1, outlookRecreated: 0, outlookPending: 1 });

    // Restored locally regardless…
    expect(db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = FALSE/.test(sql))).toBeDefined();
    // …no new outlook_id stored, sync flagged for reconciliation, failure logged
    expect(db.pool.query.mock.calls.find(([sql]) => /SET outlook_id = \$1/.test(sql))).toBeUndefined();
    const pending = db.pool.query.mock.calls.find(([sql]) => /SET sync_status = 'pending'/.test(sql));
    expect(pending).toBeDefined();
    expect(pending[1]).toEqual([DB_ID, USER_ID]);
    const syncLogs = db.pool.query.mock.calls.filter(([sql]) => /INSERT INTO sync_log/.test(sql));
    expect(syncLogs).toHaveLength(1);
    expect(syncLogs[0][0]).toContain("'failed'");
    expect(syncLogs[0][1]).toEqual([DB_ID, 'Graph 503']);
    expect(res.body.outlookStatus).toBe('failed');
  });

  // 10 Oct 2026: never re-create in another person's mailbox — their delta
  // sync would import it as a duplicate appointment on their calendar.
  test("caller without an Outlook token: nothing is created with another person's token; rows stay pending", async () => {
    primeOtherConnectedUser({ restoreRow: {
      id: DB_ID, outlook_id: OL_ID, title: 'Client Appointment — Test Patient',
      start_time: '2026-08-10T02:00:00Z', end_time: '2026-08-10T03:00:00Z',
      location: '12 Example St, Willetton', categories: ['Client Appointments'], is_deleted: true,
    } });

    const res = await request(buildApp())
      .post(`/api/outlook/events/${DB_ID}/restore`).send({});

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, restored: 1, outlookRecreated: 0, outlookPending: 1, outlookStatus: 'not_connected' });
    expect(db.pool.query.mock.calls.find(([sql]) => /access_token IS NOT NULL/.test(sql))).toBeUndefined();
    expect(db.getUser).not.toHaveBeenCalledWith(OTHER_ID);
    expect(outlookApi.createOutlookEvent).not.toHaveBeenCalled();
    expect(db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = FALSE/.test(sql))).toBeDefined();
    const pending = db.pool.query.mock.calls.find(([sql]) => /SET sync_status = 'pending'/.test(sql));
    expect(pending[1]).toEqual([DB_ID, USER_ID]);
  });

  test("cross-user (or unknown) event: 404 and nothing is touched", async () => {
    primeRestore({ found: false });

    const res = await request(buildApp())
      .post(`/api/outlook/events/${DB_ID}/restore`).send({ travelBlockIds: [TB_ID] });

    expect(res.status).toBe(404);
    expect(db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = FALSE/.test(sql))).toBeUndefined();
    expect(db.logAuditEvent).not.toHaveBeenCalled();
  });

  test('event that is not deleted: 409 conflict, no writes', async () => {
    primeRestore({ isDeleted: false });

    const res = await request(buildApp())
      .post(`/api/outlook/events/${DB_ID}/restore`).send({});

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('not deleted');
    expect(db.pool.query.mock.calls.find(([sql]) => /SET is_deleted = FALSE/.test(sql))).toBeUndefined();
    expect(outlookApi.createOutlookEvent).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  2d. POST /api/outlook/travel-blocks — appointment linkage (migration 016)
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/outlook/travel-blocks — relatedEventId linkage', () => {
  const body = {
    start: '2026-08-10T00:45:00Z', end: '2026-08-10T01:00:00Z',
    fromLabel: 'Base', toLabel: 'Client', travelMin: 15,
  };

  beforeEach(() => {
    outlookApi.createOutlookEvent.mockResolvedValue({ outlookId: 'AAMkNewTravel==' });
    db.createEvent.mockResolvedValue({ id: 'tb-new-0001' });
  });

  test('a valid relatedEventId (own event) is stamped onto the created block', async () => {
    db.pool.query.mockImplementation((sql) => {
      if (/SELECT id FROM events WHERE id = \$1 AND user_id = \$2/.test(sql)) {
        return Promise.resolve({ rows: [{ id: DB_ID }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    const res = await request(buildApp()).post('/api/outlook/travel-blocks')
      .send({ ...body, relatedEventId: DB_ID });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, dbId: 'tb-new-0001', relatedEventId: DB_ID });

    const stamp = db.pool.query.mock.calls.find(([sql]) => /related_event_id = \$2/.test(sql));
    expect(stamp).toBeDefined();
    expect(stamp[1]).toEqual(['tb-new-0001', DB_ID]);
  });

  test("a relatedEventId that isn't the caller's own event is dropped (NULL link)", async () => {
    // Validation SELECT finds nothing → linkage silently dropped
    const res = await request(buildApp()).post('/api/outlook/travel-blocks')
      .send({ ...body, relatedEventId: 'someone-elses-event' });

    expect(res.status).toBe(201);
    expect(res.body.relatedEventId).toBeNull();

    const stamp = db.pool.query.mock.calls.find(([sql]) => /related_event_id = \$2/.test(sql));
    expect(stamp).toBeDefined();
    expect(stamp[1]).toEqual(['tb-new-0001', null]);
  });

  test('omitting relatedEventId keeps the legacy shape (NULL link, no validation query)', async () => {
    const res = await request(buildApp()).post('/api/outlook/travel-blocks').send(body);

    expect(res.status).toBe(201);
    const validation = db.pool.query.mock.calls.find(([sql]) => /SELECT id FROM events WHERE id = \$1 AND user_id = \$2/.test(sql));
    expect(validation).toBeUndefined();
    const stamp = db.pool.query.mock.calls.find(([sql]) => /related_event_id = \$2/.test(sql));
    expect(stamp[1]).toEqual(['tb-new-0001', null]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  3. Splose calendar decoupling — flag surface
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/splose/sync-status — Splose calendar coupling flag (fail-closed)', () => {
  test('reports calendarSyncEnabled=false by default (Outlook-only mirror)', async () => {
    const res = await request(buildApp()).get('/api/splose/sync-status');
    expect(res.status).toBe(200);
    expect(res.body.calendarSyncEnabled).toBe(false);
  });

  test('only the exact string "true" re-enables the legacy coupling', async () => {
    process.env.ENABLE_SPLOSE_CALENDAR_SYNC = 'yes';
    let res = await request(buildApp()).get('/api/splose/sync-status');
    expect(res.body.calendarSyncEnabled).toBe(false);

    process.env.ENABLE_SPLOSE_CALENDAR_SYNC = 'true';
    res = await request(buildApp()).get('/api/splose/sync-status');
    expect(res.body.calendarSyncEnabled).toBe(true);
  });
});

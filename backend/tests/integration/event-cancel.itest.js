'use strict';

/**
 * Cancel vs Delete (29 Nov 2026) — POST /api/events/:dbId/cancel and
 * /reinstate against a real database. Pins: the session stays (not deleted)
 * with status 'cancelled' and its cancellation record, GET /api/events still
 * returns it, an Outlook echo of "Cancelled: …" never overwrites its title,
 * a second cancel is 409, reinstate puts it back, another person's event is
 * 404 and read-only is 403.
 */

jest.mock('../../splose-api', () => ({ getPatients: jest.fn(async () => []), fetchAllCases: jest.fn(async () => []) }));
jest.mock('../../outlook-oauth', () => ({ MICROSOFT_OAUTH_CONFIG: { scopes: [] }, getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(), refreshAccessToken: jest.fn(), updateOutlookEvent: jest.fn() }));

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const PASSWORD = 'EventCancelPass1';
beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../event-cancel-routes'));
  app.use('/', require('../../routes'));
  return app;
}
async function agentFor(app, role = 'therapist') {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}
// A week ahead: never short notice, so no charge unless asked.
const later = () => new Date(Date.now() + 7 * 86400000);
async function seedSession(userId, start = later()) {
  const ev = await db.createEvent(userId, { title: 'Jane Smith', startTime: start.toISOString(),
    endTime: new Date(start.getTime() + 3600000).toISOString(), eventType: 'therapy' });
  await db.pool.query(`UPDATE events SET client_id = '88' WHERE id = $1`, [ev.id]);
  return ev;
}

describe('cancel a session', () => {
  test('stays on the calendar as cancelled, with its record; reinstate puts it back', async () => {
    const app = buildApp();
    const { agent, user } = await agentFor(app);
    const ev = await seedSession(user.id);

    const r = await agent.post(`/api/events/${ev.id}/cancel`).send({ note: 'Unwell' });
    expect(r.status).toBe(200);
    expect(r.body.cancellation).toMatchObject({ shortNotice: false, charge: false, note: 'Unwell' });

    const { rows: [row] } = await db.pool.query(`SELECT status, is_deleted, custom_metadata FROM events WHERE id = $1`, [ev.id]);
    expect(row.status).toBe('cancelled');
    expect(row.is_deleted).toBeFalsy();
    expect(row.custom_metadata.cancellation.by).toBe(user.id);

    const list = await agent.get('/api/events');
    expect(list.body.events.find(e => e.id === ev.id).status).toBe('cancelled');

    expect((await agent.post(`/api/events/${ev.id}/cancel`).send({})).status).toBe(409);

    const back = await agent.post(`/api/events/${ev.id}/reinstate`).send({});
    expect(back.status).toBe(200);
    const { rows: [after] } = await db.pool.query(`SELECT status, custom_metadata FROM events WHERE id = $1`, [ev.id]);
    expect(after.status).toBe('confirmed');
    expect((after.custom_metadata || {}).cancellation).toBeUndefined();
    expect((await agent.post(`/api/events/${ev.id}/reinstate`).send({})).status).toBe(409);
  });

  test('short notice proposes a charge; the therapist can decline it', async () => {
    const app = buildApp();
    const { agent, user } = await agentFor(app);
    const soon = await seedSession(user.id, new Date(Date.now() + 5 * 3600000));
    const r = await agent.post(`/api/events/${soon.id}/cancel`).send({});
    expect(r.body.cancellation).toMatchObject({ shortNotice: true, charge: true });
    const other = await seedSession(user.id, new Date(Date.now() + 6 * 3600000));
    const d = await agent.post(`/api/events/${other.id}/cancel`).send({ charge: false });
    expect(d.body.cancellation.charge).toBe(false);
  });

  test('an Outlook echo of the "Cancelled:" title never overwrites the real one', async () => {
    const app = buildApp();
    const { agent, user } = await agentFor(app);
    const ev = await seedSession(user.id);
    await db.pool.query(`UPDATE events SET outlook_id = 'ol-1' WHERE id = $1`, [ev.id]);
    await agent.post(`/api/events/${ev.id}/cancel`).send({});
    await db.upsertOutlookEvent(user.id, { outlookId: 'ol-1', title: 'Cancelled: Jane Smith' });
    const { rows: [row] } = await db.pool.query(`SELECT title FROM events WHERE id = $1`, [ev.id]);
    expect(row.title).toBe('Jane Smith');
  });

  test("another person's session 404s; read-only is refused; travel cannot be cancelled", async () => {
    const app = buildApp();
    const { user: owner } = await agentFor(app);
    const ev = await seedSession(owner.id);
    const { agent: other } = await agentFor(app);
    expect((await other.post(`/api/events/${ev.id}/cancel`).send({})).status).toBe(404);
    expect((await other.post(`/api/events/not-a-uuid/cancel`).send({})).status).toBe(404);

    const { agent: ro, user: roUser } = await agentFor(app, 'read_only');
    const roEv = await seedSession(roUser.id);
    expect((await ro.post(`/api/events/${roEv.id}/cancel`).send({})).status).toBe(403);

    const { agent: me, user } = await agentFor(app);
    const t = await db.createEvent(user.id, { title: 'Travel', startTime: later().toISOString(),
      endTime: new Date(later().getTime() + 1800000).toISOString(), eventType: 'travel' });
    expect((await me.post(`/api/events/${t.id}/cancel`).send({})).status).toBe(409);

    const { rows: [row] } = await db.pool.query(`SELECT status FROM events WHERE id = $1`, [ev.id]);
    expect(row.status).not.toBe('cancelled');
  });
});

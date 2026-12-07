'use strict';

/**
 * Right-click › Categorise (7 Dec 2026). PATCH /api/events/:dbId/categories
 * saves an event's categories (they colour the calendar and the legend) and
 * never touches its booking type. Own events only, read-only refused, bad
 * bodies rejected. PATCH /api/settings keeps the categories a user made
 * (calendarCustomCategories), cleaned.
 */

jest.mock('../../splose-api', () => ({ getPatients: jest.fn(async () => []), fetchAllCases: jest.fn(async () => []) }));
jest.mock('../../outlook-oauth', () => ({ MICROSOFT_OAUTH_CONFIG: { scopes: [] }, getAuthorizationUrl: jest.fn(), getAccessToken: jest.fn(), getMicrosoftUser: jest.fn(), refreshAccessToken: jest.fn(), updateOutlookEvent: jest.fn() }));

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, closePool } = require('./helpers');

const PASSWORD = 'EventCatsPass1';
beforeEach(async () => { await truncateAll(); require('../../auth')._resetLoginRateLimit(); });
afterAll(async () => { require('../../auth')._resetLoginRateLimit(); await closePool(); });

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../app-routes'));
  app.use('/', require('../../routes'));
  return app;
}
async function agentFor(app, role = 'therapist') {
  const user = await seedUser({ password_hash: await bcrypt.hash(PASSWORD, 4), role });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return { agent, user };
}
const seedEvent = (userId) => db.createEvent(userId, { title: 'Client Appointment — Casey L', startTime: '2026-09-14T01:00:00Z', endTime: '2026-09-14T02:00:00Z', eventType: 'therapy' });

describe('PATCH /api/events/:dbId/categories', () => {
  test('saves the categories (trimmed, no repeats), returns them, and never changes the booking type', async () => {
    const app = buildApp();
    const { agent, user } = await agentFor(app);
    const ev = await seedEvent(user.id);
    const r = await agent.patch(`/api/events/${ev.id}/categories`).send({ categories: ['  Case   management ', 'case management', 'Report Writing'] });
    expect(r.status).toBe(200);
    expect(r.body.categories).toEqual(['Case management', 'Report Writing']);
    const { rows: [row] } = await db.pool.query(`SELECT categories, event_type FROM events WHERE id = $1`, [ev.id]);
    expect(row.categories).toEqual(['Case management', 'Report Writing']);
    expect(row.event_type).toBe('therapy');
    // Clear all categories.
    expect((await agent.patch(`/api/events/${ev.id}/categories`).send({ categories: [] })).body.categories).toEqual([]);
  });

  test('another person\'s event 404s; read-only refused; bad bodies and ids rejected; signed out 401', async () => {
    const app = buildApp();
    const { user: owner } = await agentFor(app);
    const ev = await seedEvent(owner.id);
    const { agent: other } = await agentFor(app);
    expect((await other.patch(`/api/events/${ev.id}/categories`).send({ categories: ['Admin'] })).status).toBe(404);
    const { agent: ro } = await agentFor(app, 'read_only');
    expect((await ro.patch(`/api/events/${ev.id}/categories`).send({ categories: ['Admin'] })).status).toBe(403);
    const { agent: mine, user: me } = await agentFor(app);
    const ev2 = await seedEvent(me.id);
    expect((await mine.patch(`/api/events/${ev2.id}/categories`).send({ categories: 'Admin' })).status).toBe(400);
    expect((await mine.patch(`/api/events/${ev2.id}/categories`).send({ categories: ['x'.repeat(61)] })).status).toBe(400);
    expect((await mine.patch(`/api/events/${ev2.id}/categories`).send({ categories: Array(11).fill('A') })).status).toBe(400);
    expect((await mine.patch(`/api/events/not-a-uuid/categories`).send({ categories: [] })).status).toBe(404);
    expect((await request(app).patch(`/api/events/${ev2.id}/categories`).send({ categories: [] })).status).toBe(401);
    const { rows: [row] } = await db.pool.query(`SELECT categories FROM events WHERE id = $1`, [ev.id]);
    expect(row.categories || []).toEqual([]);
  });
});

describe('PATCH /api/settings calendarCustomCategories', () => {
  test('kept cleaned: names trimmed, repeats and bad presets dropped; a non-list refused', async () => {
    const app = buildApp();
    const { agent } = await agentFor(app);
    let r = await agent.patch('/api/settings').send({ calendarCustomCategories: [
      { name: '  Supervision ', preset: 'preset4' }, { name: 'supervision', preset: 'preset5' },
      { name: 'Bad', preset: 'preset99' }, { name: '', preset: 'preset1' }, { name: 'x'.repeat(61), preset: 'preset1' },
    ] });
    expect(r.status).toBe(200);
    r = await agent.get('/api/settings');
    expect(r.body.settings.calendarCustomCategories).toEqual([{ name: 'Supervision', preset: 'preset4' }]);
    expect((await agent.patch('/api/settings').send({ calendarCustomCategories: { name: 'x' } })).status).toBe(400);
  });
});

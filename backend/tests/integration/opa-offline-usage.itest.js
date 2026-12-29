'use strict';

/**
 * Offline Opa use records — real routes, sessions, permissions and SQL.
 * Synthetic data only.
 */

const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, closePool, listen, closeServers } = require('./helpers');

const PASSWORD = 'OpaPass1';
const URL = '/api/opa/offline-usage';
const record = (o = {}) => ({ id: crypto.randomUUID(), usedAt: '2026-12-27T03:04:00.000Z', task: 'ask', outcome: 'answered', ...o });
const stored = async () => (await db.pool.query('SELECT * FROM opa_offline_usage ORDER BY used_at, id')).rows;
let app;

async function agentFor(role, organisation_id = null) {
  const user = await seedUser({ password_hash: await bcrypt.hash(PASSWORD, 4), role, organisation_id });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  return { agent, user };
}
const org = async (name) => (await db.pool.query('INSERT INTO organisations (name) VALUES ($1) RETURNING id', [name])).rows[0].id;

beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  delete process.env.OPA_OFFLINE_ENABLED;
  app = express();
  app.use(express.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../opa-routes'));
  app.use('/', require('../../opa-offline-routes'));
  // One server for the whole test: given the bare app, supertest closes its own
  // after each answer and can reset the simultaneous sends still under way.
  app = await listen(app);
});
afterEach(closeServers);
afterAll(closePool);

describe('who may do what', () => {
  test('signed out: every route is 401', async () => {
    expect((await request(app).post(URL).send({ records: [record()] })).status).toBe(401);
    for (const path of ['', '/practice', '/helper']) expect((await request(app).get(URL + path)).status).toBe(401);
    expect(await stored()).toHaveLength(0);
  });

  test('the existing read-only and pre-employee limits still apply', async () => {
    for (const role of ['read_only', 'pre_employee']) {
      const { agent } = await agentFor(role);
      expect((await agent.post(URL).send({ records: [record()] })).status).toBe(403);
    }
    expect(await stored()).toHaveLength(0);
  });

  test('the reporter is taken from the session and cannot be claimed', async () => {
    const o = await org('Synthetic A');
    const { agent, user } = await agentFor('therapist', o);
    expect((await agent.post(URL).send({ records: [record()] })).body).toEqual({ stored: true });
    const [row] = await stored();
    expect([row.reported_by_user_id, row.organisation_id]).toEqual([user.id, o]);
    const other = await seedUser();
    expect((await agent.post(URL).send({ records: [record({ reported_by_user_id: other.id })] })).status).toBe(400);
    expect((await agent.post(URL).send({ records: [record()], userId: other.id })).status).toBe(400);
  });

  test('people see their own; only audit-log readers see the practice, and only their own practice', async () => {
    const [a, b] = [await org('Synthetic A'), await org('Synthetic B')];
    const one = await agentFor('therapist', a);
    const two = await agentFor('therapist', a);
    const outside = await agentFor('therapist', b);
    const mine = record(); const theirs = record(); const elsewhere = record();
    await one.agent.post(URL).send({ records: [mine] });
    await two.agent.post(URL).send({ records: [theirs] });
    await outside.agent.post(URL).send({ records: [elsewhere] });

    expect((await one.agent.get(URL)).body.records.map((r) => r.id)).toEqual([mine.id]);
    expect((await one.agent.get(`${URL}/practice`)).status).toBe(403);
    expect((await (await agentFor('admin', a)).agent.get(`${URL}/practice`)).status).toBe(403);
    const seen = (await (await agentFor('owner', a)).agent.get(`${URL}/practice`)).body.records;
    expect(seen.map((r) => r.id).sort()).toEqual([mine.id, theirs.id].sort());
    expect((await (await agentFor('owner')).agent.get(`${URL}/practice`)).body.records).toEqual([]);
  });
});

describe('nothing but metadata gets in', () => {
  test.each([
    ['an extra field', { note: 'Zorro' }],
    ['words as the task', { task: 'Zorro put his shoes on' }],
    ['words as the outcome', { outcome: 'Zorro' }],
    ['an id that is not a UUID', { id: 'Zorro' }],
    ['a time with seconds', { usedAt: '2026-12-27T03:04:05.000Z' }],
    ['a date that does not exist', { usedAt: '2026-02-31T03:04:00.000Z' }],
    ['an object as a value', { task: { toString: 'ask' } }],
    ['a missing field', { outcome: undefined }],
  ])('refuses %s, and the whole batch with it', async (_name, change) => {
    const { agent } = await agentFor('therapist');
    const log = jest.spyOn(console, 'log'); const err = jest.spyOn(console, 'error');
    const res = await agent.post(URL).send({ records: [record(), record(change)] });
    const printed = JSON.stringify([log.mock.calls, err.mock.calls]);
    log.mockRestore(); err.mockRestore();
    expect(res.status).toBe(400);
    expect(res.text + printed).not.toMatch(/Zorro/);
    expect(await stored()).toHaveLength(0);
  });

  test('refuses an empty, oversized or misshapen batch', async () => {
    const { agent } = await agentFor('therapist');
    for (const body of [{}, { records: [] }, { records: 'x' }, { records: [null] }, { records: Array.from({ length: 51 }, () => record()) }]) {
      expect((await agent.post(URL).send(body)).status).toBe(400);
    }
    expect((await agent.post(URL).send({ records: Array.from({ length: 50 }, () => record()) })).status).toBe(200);
  });

  test('the table has no column that could hold free text', async () => {
    const { rows } = await db.pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'opa_offline_usage'");
    expect(rows.map((r) => r.column_name).sort()).toEqual(['id', 'organisation_id', 'outcome', 'received_at', 'reported_by_user_id', 'task', 'used_at']);
    await expect(db.pool.query("INSERT INTO opa_offline_usage (id, used_at, task, outcome) VALUES (gen_random_uuid(), NOW(), 'Zorro', 'answered')")).rejects.toThrow(/check constraint/);
  });
});

describe('sent again', () => {
  test('repeats, overlaps and simultaneous sends store each record once', async () => {
    const { agent } = await agentFor('therapist');
    const [a, b, c] = [record(), record(), record()];
    const all = await Promise.all([[a, b], [a, b], [b, c], [c, a, a], [b, a]].map((records) => agent.post(URL).send({ records })));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect((await stored()).map((r) => r.id).sort()).toEqual([a.id, b.id, c.id].sort());
  });

  test('a repeat from another account neither copies, changes nor reveals the first', async () => {
    const one = await agentFor('therapist'); const two = await agentFor('therapist');
    const r = record();
    await one.agent.post(URL).send({ records: [r] });
    const again = await two.agent.post(URL).send({ records: [{ ...r, task: 'case_note' }] });
    expect(again.body).toEqual({ stored: true });
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect([rows[0].reported_by_user_id, rows[0].task]).toEqual([one.user.id, 'ask']);
    expect((await two.agent.get(URL)).body.records).toEqual([]);
  });

  test('a database failure is a 500, stores nothing, and a retry succeeds', async () => {
    const { agent } = await agentFor('therapist');
    const records = [record(), record()];
    const real = db.pool.query.bind(db.pool);
    const spy = jest.spyOn(db.pool, 'query').mockImplementation((sql, ...rest) => (/INSERT INTO opa_offline_usage/.test(sql)
      ? Promise.reject(Object.assign(new Error('synthetic'), { code: '08006' })) : real(sql, ...rest)));
    const res = await agent.post(URL).send({ records });
    spy.mockRestore();
    expect([res.status, res.body]).toEqual([500, { error: 'Internal error' }]);
    expect(await stored()).toHaveLength(0);
    expect((await agent.post(URL).send({ records })).status).toBe(200);
    expect(await stored()).toHaveLength(2);
  });
});

test('signed out, then another account: stored once, under whoever sent it', async () => {
  const one = await agentFor('therapist'); const two = await agentFor('therapist');
  const r = record();
  await one.agent.post('/api/auth/logout');
  expect((await one.agent.post(URL).send({ records: [r] })).status).toBe(401);
  expect(await stored()).toHaveLength(0);
  expect((await two.agent.post(URL).send({ records: [r] })).status).toBe(200);
  expect((await stored()).map((x) => x.reported_by_user_id)).toEqual([two.user.id]);
});

test('off by default, yet records already made are still accepted', async () => {
  const { agent } = await agentFor('therapist');
  expect((await request(app).get('/api/opa/offline-policy')).body.offlineAssist).toBe(false);
  expect((await agent.get(`${URL}/helper`)).body).toEqual({ port: 4317 });
  expect((await agent.post(URL).send({ records: [record()] })).status).toBe(200);
});

test('removing a user keeps the record', async () => {
  // Straight to SQL: signing in writes an audit row, which already blocks deletion.
  const user = await seedUser();
  await db.pool.query("INSERT INTO opa_offline_usage (id, used_at, task, outcome, reported_by_user_id) VALUES ($1, NOW(), 'ask', 'answered', $2)", [crypto.randomUUID(), user.id]);
  await db.pool.query('DELETE FROM users WHERE id = $1', [user.id]);
  expect((await stored())[0].reported_by_user_id).toBeNull();
});

'use strict';

/**
 * Two-step sign-in against real SQL. The point of most of these is that there
 * is no way round it: every route that makes a session is tried without a code.
 */

jest.mock('../../assist/entra-auth', () => ({
  ...jest.requireActual('../../assist/entra-auth'), isConfigured: () => true, validate: jest.fn(async (t) => ({ preferred_username: t })),
}));

const express = require('express');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const PgSessionStore = require('../../session-store');
const embed = require('../../outlook-embed');
const tf = require('../../two-factor');

const PASSWORD = 'Two-Steps-123';
const LOGIN = '/api/auth/login'; const BASE = '/api/auth/two-factor';
const Store = PgSessionStore.PgSessionStore || PgSessionStore;
let app; let org; let user;

function buildApp() {
  const a = express(); a.set('trust proxy', 1); a.use(express.json());
  const store = new Store(db.pool, 3600e3); const secret = process.env.SESSION_SECRET;
  const normal = session({ store, secret, resave: false, saveUninitialized: false, cookie: { sameSite: 'lax' } });
  a.use(embed.createSessionDispatcher({ session, normal, normalStore: store, embedStore: new Store(db.pool, 3600e3), secret, ttlMs: 3600e3 }));
  a.use(embed.embedGuards);
  a.use('/', require('../../auth')); a.use('/', require('../../two-factor-routes')); a.use('/', embed.createRouter({ frontendPath: __dirname, db }));
  a.use('/', require('../../app-routes'));
  a.get('/api/clients-stand-in', require('../../permissions').requireAuth, (req, res) => res.json({ ok: true }));
  return a;
}
const person = async (o = {}) => seedUser({ role: 'therapist', organisation_id: org.id, password_hash: await bcrypt.hash(PASSWORD, 4), ...o });
const login = (agent, who, extra = {}) => agent.post(LOGIN).send({ email: who.email, password: PASSWORD, ...extra });
/** A code never used before: each call moves on one step within the allowed window by rewinding the server's memory of the last. */
const fresh = async (secret, who) => { await db.pool.query('UPDATE user_two_factor SET last_step = 0 WHERE user_id = $1', [who.id]); return tf.codeAt(secret, Math.floor(Date.now() / 30000)); };
async function turnOn(who) {
  const agent = request.agent(app); expect((await login(agent, who)).status).toBe(200);
  const s = await agent.post(`${BASE}/setup`).send({ password: PASSWORD }); expect(s.status).toBe(200);
  const e = await agent.post(`${BASE}/enable`).send({ code: await fresh(s.body.secret, who) }); expect(e.status).toBe(200);
  return { agent, secret: s.body.secret, recovery: e.body.recoveryCodes, qr: s.body.qr };
}
const sessionsOf = async (who) => Number((await db.pool.query(`SELECT COUNT(*) FROM sessions WHERE sess->>'userId' = $1`, [who.id])).rows[0].count);

beforeAll(() => { app = buildApp(); });
beforeEach(async () => {
  await truncateAll(); await db.pool.query('DELETE FROM sessions'); require('../../auth')._resetLoginRateLimit();
  delete process.env.TWO_FACTOR_REQUIRED_ROLES; process.env.OPAL_OUTLOOK_TAB_ENABLED = 'true';
  org = await seedOrganisation(); user = await person();
});
afterAll(async () => { delete process.env.OPAL_OUTLOOK_TAB_ENABLED; await closePool(); });

test('codes match the published test values (RFC 6238)', () => {
  const secret = tf.base32(Buffer.from('12345678901234567890'));
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) expect(tf.codeAt(secret, Math.floor(t / 30))).toBe(code);
  const now = 1111111109e3; const step = Math.floor(now / 30000);
  expect([-2, -1, 0, 1, 2].map((d) => tf.stepOf(secret, tf.codeAt(secret, step + d), now) !== null)).toEqual([false, true, true, true, false]);
});

test('nobody who has not turned it on sees any difference', async () => {
  const r = await login(request(app), user);
  expect(r.status).toBe(200); expect(r.body.ok).toBe(true);
});

test('set-up needs the password and a working code; the secret is encrypted and never comes back', async () => {
  const agent = request.agent(app); await login(agent, user);
  expect((await agent.post(`${BASE}/setup`).send({ password: 'wrong' })).status).toBe(403);
  const s = await agent.post(`${BASE}/setup`).send({ password: PASSWORD });
  expect((await agent.post(`${BASE}/enable`).send({ code: '000000' })).body.code).toBe('two_factor_wrong');
  expect((await login(request(app), user)).status).toBe(200); // half set up is off
  const other = request.agent(app); await login(other, user);
  const e = await agent.post(`${BASE}/enable`).send({ code: await fresh(s.body.secret, user) });
  expect(e.body.recoveryCodes).toHaveLength(10);
  expect((await other.get('/api/auth/me')).status).toBe(401); // signed out elsewhere
  expect((await agent.get('/api/auth/me')).status).toBe(200);
  const { rows: [row] } = await db.pool.query('SELECT * FROM user_two_factor');
  expect(row.secret).toMatch(/^enc:/);
  expect(JSON.stringify(row)).not.toContain(e.body.recoveryCodes[0].replace(/-/g, ''));
  const status = await agent.get(BASE);
  expect(status.body).toMatchObject({ enabled: true, recoveryLeft: 10 });
  expect(JSON.stringify(status.body)).not.toContain(s.body.secret);
  expect((await agent.post(`${BASE}/setup`).send({ password: PASSWORD })).status).toBe(409); // cannot be replaced while on
});

test('the password alone makes no session; a right code does, once', async () => {
  const { secret } = await turnOn(user); const before = await sessionsOf(user);
  const no = await login(request(app), user);
  expect(no.status).toBe(403); expect(no.body.code).toBe('two_factor_required'); expect(no.headers['set-cookie']).toBeUndefined();
  for (const code of [null, 0, true, [], {}, ['1'], 'abc', '12345', '0000000']) {
    const r = await login(request(app), user, { code });
    expect([403, 429]).toContain(r.status); expect(r.headers['set-cookie']).toBeUndefined();
    require('../../auth')._resetLoginRateLimit();
  }
  expect(await sessionsOf(user)).toBe(before);
  require('../../auth')._resetLoginRateLimit(); await db.pool.query('UPDATE user_two_factor SET tries = 0');
  const code = await fresh(secret, user);
  expect((await login(request(app), user, { code: `${code.slice(0, 3)} ${code.slice(3)}` })).status).toBe(200);
  expect((await login(request(app), user, { code })).body.code).toBe('two_factor_wrong'); // used
});

test('a wrong password never says whether two-step is on', async () => {
  await turnOn(user); const plain = await person();
  const a = await request(app).post(LOGIN).send({ email: user.email, password: 'nope', code: '123456' });
  const b = await request(app).post(LOGIN).send({ email: plain.email, password: 'nope' });
  expect(a.body).toEqual(b.body);
});

test('five wrong codes lock it, even for the right one, and even all at once', async () => {
  const { secret } = await turnOn(user);
  const rs = await Promise.all(Array.from({ length: 8 }, () => login(request(app), user, { code: '000000' })));
  expect(rs.filter((r) => r.status === 403)).toHaveLength(5);
  expect(rs.filter((r) => r.status === 429)).toHaveLength(3);
  expect((await login(request(app), user, { code: await fresh(secret, user) })).body.code).toBe('two_factor_locked');
  await db.pool.query(`UPDATE user_two_factor SET tries_since = NOW() - INTERVAL '16 minutes'`); require('../../auth')._resetLoginRateLimit(); // the older per-address limit is separate
  expect((await login(request(app), user, { code: await fresh(secret, user) })).status).toBe(200);
});

test('one code used twice at the same moment gets in once', async () => {
  const { secret } = await turnOn(user); const code = await fresh(secret, user);
  const rs = await Promise.all([login(request(app), user, { code }), login(request(app), user, { code })]);
  expect(rs.map((r) => r.status).sort()).toEqual([200, 403]);
});

test('a recovery code works once', async () => {
  const { recovery } = await turnOn(user);
  expect((await login(request(app), user, { code: recovery[3].toUpperCase() })).status).toBe(200);
  expect((await login(request(app), user, { code: recovery[3] })).status).toBe(403);
  expect((await db.pool.query('SELECT cardinality(recovery) AS n FROM user_two_factor')).rows[0].n).toBe(9);
});

test('a remembered device skips the code for its owner only, until forgotten', async () => {
  const { secret } = await turnOn(user); const mate = await person(); const second = await turnOn(mate);
  const phone = request.agent(app);
  const r = await login(phone, user, { code: await fresh(secret, user), remember: true });
  const cookie = r.headers['set-cookie'].find((c) => c.startsWith('opal.device='));
  expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Lax/);
  expect((await login(phone, user)).status).toBe(200);
  expect((await phone.post(LOGIN).send({ email: user.email, password: 'nope' })).status).toBe(401); // never instead of the password
  expect((await login(phone, mate)).body.code).toBe('two_factor_required');
  expect((await login(request(app), user, { remember: true })).headers['set-cookie']).toBeUndefined();
  expect((await login(phone, user)).status).toBe(200);
  await phone.post('/api/auth/sign-out-all');
  expect((await login(phone, user)).body.code).toBe('two_factor_required');
  expect(second.recovery).toHaveLength(10);
});

test('changing or resetting the password does not turn it off, and forgets devices', async () => {
  const { agent } = await turnOn(user);
  const add = () => db.pool.query(`INSERT INTO two_factor_devices VALUES (md5(random()::text), $1, NOW(), NOW() + INTERVAL '1 day')`, [user.id]);
  const left = async () => (await db.pool.query('SELECT 1 FROM two_factor_devices')).rowCount;
  await add(); const NEW = 'Another-Pass-456';
  expect((await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: NEW, confirmPassword: NEW })).status).toBe(200);
  expect(await left()).toBe(0);
  await add(); await db.pool.query(`UPDATE users SET password_reset_token = 'tok', password_reset_expires_at = NOW() + INTERVAL '1 hour' WHERE id = $1`, [user.id]);
  expect((await request(app).post('/api/auth/reset-password').send({ token: 'tok', password: PASSWORD, confirmPassword: PASSWORD })).status).toBe(200);
  expect(await left()).toBe(0);
  expect((await login(request(app), user)).body.code).toBe('two_factor_required');
});

test('Outlook tab: the Microsoft sign-in alone is not enough either', async () => {
  const { secret } = await turnOn(user); const before = await sessionsOf(user);
  const tab = (body) => request(app).post(embed.EXCHANGE_PATH).set({ 'X-Forwarded-Proto': 'https', 'Sec-Fetch-Site': 'same-origin' }).send({ token: user.email, ...body });
  expect((await tab()).body.code).toBe('two_factor_required');
  expect(await sessionsOf(user)).toBe(before);
  const ok = await tab({ code: await fresh(secret, user), remember: true });
  expect(ok.status).toBe(200);
  expect(ok.headers['set-cookie'].find((c) => c.startsWith('opal.device='))).toMatch(/Secure; SameSite=None; Partitioned/);
});

test('it fails closed: on, but the secret is missing or unreadable', async () => {
  await turnOn(user);
  await db.pool.query(`UPDATE user_two_factor SET secret = 'enc:00:00:00'`);
  expect((await login(request(app), user, { code: '123456' })).body.code).toBe('two_factor_unavailable');
  await db.pool.query('DELETE FROM user_two_factor');
  expect((await login(request(app), user, { code: '123456' })).body.code).toBe('two_factor_unavailable');
});

test('turning it off, or making new recovery codes, needs the password and a code', async () => {
  const { agent, secret, recovery } = await turnOn(user);
  for (const path of ['/disable', '/recovery-codes']) {
    expect((await agent.post(BASE + path).send({ password: 'nope', code: await fresh(secret, user) })).status).toBe(403);
    expect((await agent.post(BASE + path).send({ password: PASSWORD })).status).toBe(403);
  }
  const again = await agent.post(`${BASE}/recovery-codes`).send({ password: PASSWORD, code: await fresh(secret, user) });
  expect(again.status).toBe(200);
  expect((await login(request(app), user, { code: recovery[0] })).status).toBe(403);
  expect((await agent.post(`${BASE}/disable`).send({ password: PASSWORD, code: again.body.recoveryCodes[0] })).status).toBe(200);
  expect((await login(request(app), user)).status).toBe(200);
});

test('owner reset: owners only, own practice only, with their password; it signs the person out', async () => {
  const { agent } = await turnOn(user); const owner = await person({ role: 'owner' });
  const o = request.agent(app); await login(o, owner);
  const reset = (a, id, password = PASSWORD) => a.post(`${BASE}/people/${id}/reset`).send({ password });
  const admin = await person({ role: 'admin' }); const ad = request.agent(app); await login(ad, admin);
  expect((await reset(ad, user.id)).status).toBe(403);
  expect((await ad.get(`${BASE}/people`)).status).toBe(403);
  const stranger = await person({ organisation_id: (await seedOrganisation()).id });
  expect((await reset(o, stranger.id)).status).toBe(404);
  expect((await reset(o, owner.id)).status).toBe(400);
  expect((await reset(o, 'x')).status).toBe(404);
  expect((await reset(o, user.id, 'nope')).status).toBe(403);
  expect((await o.get(`${BASE}/people`)).body.people.find((p) => p.id === user.id).enabled).toBe(true);
  expect((await reset(o, user.id)).status).toBe(200);
  expect((await agent.get('/api/auth/me')).status).toBe(401);
  expect((await login(request(app), user)).status).toBe(200);
  const { rows } = await db.pool.query(`SELECT actor_user_id FROM audit_logs WHERE action = 'two_factor.reset_by_owner' AND target_id = $1`, [user.id]);
  expect(rows).toEqual([{ actor_user_id: owner.id }]);
});

test('required for a role: only the set-up page is reachable until it is done, and it cannot be turned off', async () => {
  process.env.TWO_FACTOR_REQUIRED_ROLES = 'owner, therapist';
  const agent = request.agent(app); expect((await login(agent, user)).status).toBe(200);
  expect((await agent.get('/api/clients-stand-in')).body.code).toBe('two_factor_setup_required');
  expect((await agent.get('/api/clients-stand-in?x=/api/auth/two-factor')).status).toBe(403);
  expect((await agent.get(BASE)).body).toMatchObject({ enabled: false, required: true });
  const done = await turnOn(user);
  expect((await done.agent.get('/api/clients-stand-in')).status).toBe(200);
  expect((await done.agent.post(`${BASE}/disable`).send({ password: PASSWORD, code: await fresh(done.secret, user) })).status).toBe(403);
  const admin = await person({ role: 'admin' }); const a = request.agent(app); await login(a, admin);
  expect((await a.get('/api/clients-stand-in')).status).toBe(200);
});

test('the server-side last resort turns it off for one person', async () => {
  const main = require('../../scripts/two-factor-reset');
  await turnOn(user);
  await expect(main(user.email)).rejects.toThrow('--confirm');
  await expect(main('nobody@test.invalid', '--confirm')).rejects.toThrow('No account');
  await main(user.email.toUpperCase(), '--confirm');
  expect((await login(request(app), user)).status).toBe(200);
});

// ── From the independent review, 29 Dec 2026 ──────────────────────────────
test('an owner who has it on needs their own code to reset someone; one who has yet to set it up cannot', async () => {
  await turnOn(user); const owner = await person({ role: 'owner' }); const o = await turnOn(owner);
  const reset = (body) => o.agent.post(`${BASE}/people/${user.id}/reset`).send({ password: PASSWORD, ...body });
  expect((await reset({})).status).toBe(403);
  expect((await login(request(app), user)).body.code).toBe('two_factor_required');
  expect((await reset({ code: await fresh(o.secret, owner) })).status).toBe(200);
  process.env.TWO_FACTOR_REQUIRED_ROLES = 'owner';
  const late = await person({ role: 'owner' }); const l = request.agent(app); await login(l, late);
  expect((await l.get(`${BASE}/people`)).body.code).toBe('two_factor_setup_required');
  expect((await l.post(`${BASE}/people/${owner.id}/reset`).send({ password: PASSWORD })).status).toBe(403);
  expect((await l.get('/api/auth/me')).body.mustSetUpTwoFactor).toBe(true);
});

test('asking for the code does not use up the shared sign-in limit; wrong passwords still do', async () => {
  const { secret } = await turnOn(user); require('../../auth')._resetLoginRateLimit();
  for (let i = 0; i < 12; i += 1) expect((await login(request(app), user)).status).toBe(403);
  expect((await login(request(app), user, { code: await fresh(secret, user) })).status).toBe(200);
  const bad = []; for (let i = 0; i < 11; i += 1) bad.push((await request(app).post(LOGIN).send({ email: `x${i}@test.invalid`, password: 'nope' })).status);
  expect(bad.pop()).toBe(429);
});

test('a remembered device cannot renew itself with a made-up code', async () => {
  const { secret } = await turnOn(user); const phone = request.agent(app);
  await login(phone, user, { code: await fresh(secret, user), remember: true });
  const again = await login(phone, user, { code: 'junk', remember: true });
  expect(again.status).toBe(200);
  expect(again.headers['set-cookie'].some((c) => c.startsWith('opal.device='))).toBe(false);
});

test('a new phone: the old app works until the new one is confirmed, even when it is compulsory', async () => {
  process.env.TWO_FACTOR_REQUIRED_ROLES = 'therapist';
  const { agent, secret, recovery } = await turnOn(user);
  expect((await agent.post(`${BASE}/replace/confirm`).send({ code: '123456' })).body.code).toBe('two_factor_unavailable'); // nothing started
  expect((await agent.post(`${BASE}/replace`).send({ password: PASSWORD, code: '000000' })).status).toBe(403);
  const next = (await agent.post(`${BASE}/replace`).send({ password: PASSWORD, code: recovery[0] })).body.secret;
  expect((await login(request(app), user, { code: await fresh(secret, user) })).status).toBe(200);
  expect((await agent.post(`${BASE}/replace/confirm`).send({ code: await fresh(secret, user) })).status).toBe(403); // the old app
  expect((await agent.post(`${BASE}/replace/confirm`).send({ code: recovery[1] })).status).toBe(403);
  expect((await agent.post(`${BASE}/replace/confirm`).send({ code: await fresh(next, user) })).status).toBe(200);
  expect((await login(request(app), user, { code: await fresh(secret, user) })).status).toBe(403);
  expect((await login(request(app), user, { code: await fresh(next, user) })).status).toBe(200);
  expect((await login(request(app), user, { code: recovery[2] })).status).toBe(200);
});

test('the person is told by email', async () => {
  const mail = require('../../email'); const sent = jest.spyOn(mail, 'sendSecurityNotice').mockResolvedValue({ sent: true });
  await turnOn(user); await new Promise((r) => setImmediate(r));
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({ toEmail: user.email, message: 'Two-step sign-in was turned on for your account.' }));
  sent.mockRestore();
});

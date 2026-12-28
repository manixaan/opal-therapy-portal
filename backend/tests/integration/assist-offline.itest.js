'use strict';

/**
 * Offline copy of Assist chats (migration 132) — real routes, sessions and SQL.
 * Synthetic people only. No model, no Splose.
 */

jest.mock('../../splose-api', () => ({ isConfigured: () => false, getPatients: jest.fn(), getContacts: jest.fn(), getPractitioners: jest.fn() }));

const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const request = require('supertest');
const { db, truncateAll, seedUser, closePool } = require('./helpers');
const caseload = require('../../splose-caseload');
const directory = require('../../assist/identity-directory');
const provider = require('../../assist/assist-provider');

const BASE = '/api/assist-offline';
const CLIENT = 'splose:patient:1';
const person = (role, ref, name) => ({ role, ref, name, variants: directory.strictVariants(name) });
const people = (partial = false) => directory._setCacheForTests({ partial, missing: partial ? ['Splose clients'] : [], entries: [
  person('client', CLIENT, 'Aiden Blackwood-Tan'), person('staff', 'user:77', 'Priyanka Vellore'), person('staff', 'user:78', 'Tomasz Kowalczyk')] });
let app; let me;

const as = (u) => ({
  get: (p) => request(app).get(p).set('x-test-user', u.id),
  post: (p, b) => request(app).post(p).set('x-test-user', u.id).send(b),
  del: (p) => request(app).delete(p).set('x-test-user', u.id),
});
async function link(user) {
  const id = crypto.randomUUID(); const secret = crypto.randomBytes(32).toString('base64url');
  const r = await as(user).post(`${BASE}/devices`, { id, hash: crypto.createHash('sha256').update(secret).digest('hex'), label: 'Test Mac' });
  expect(r.status).toBe(200);
  return { id, call: (path, body = {}) => request(app).post(BASE + path).set('authorization', `Bearer ${id}.${secret}`).send(body) };
}
const turn = (o = {}) => ({ id: crypto.randomUUID(), chatId: crypto.randomUUID(), at: new Date(Date.now() - 60000).toISOString(), text: 'How do I word a goal?', answer: 'Keep it short.', reviewed: true, ...o });
async function chat(user, { ref = null, messages = [['user', 'Hello'], ['assistant', 'Hi']], minutesAgo = 10 } = {}) {
  const { rows } = await db.pool.query(`INSERT INTO assist_conversations (user_id, title, client_ref) VALUES ($1, 'A chat', $2) RETURNING id`, [user.id, ref]);
  for (const [role, content] of messages) await db.pool.query(`INSERT INTO assist_messages (conversation_id, role, content, created_at) VALUES ($1, $2, $3, NOW() - ($4 || ' minutes')::interval)`, [rows[0].id, role, content, String(minutesAgo)]);
  return rows[0].id;
}
const all = async (sql, p) => (await db.pool.query(sql, p)).rows;
const standing = async (id) => (await request(app).post(`${BASE}/standing`).send({ id })).body.standing;

beforeEach(async () => {
  await truncateAll();
  Object.assign(process.env, { OPA_OFFLINE_ENABLED: 'true', OPA_OFFLINE_CHATS_ENABLED: 'true', OPAL_ASSIST_ENABLED: 'true', AWS_REGION: 'ap-southeast-2', BEDROCK_MODEL_ID: 'au.anthropic.test-profile-synthetic' });
  people();
  jest.spyOn(caseload, 'listOwnClients').mockResolvedValue({ clients: [{ id: '1', fullName: 'Aiden Blackwood-Tan' }] });
  jest.spyOn(caseload, 'loadOwnClient').mockResolvedValue({ id: '1' });
  app = express();
  app.use(express.json());
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));
  app.use((req, res, next) => { if (req.headers['x-test-user']) req.session.userId = req.headers['x-test-user']; next(); });
  app.use('/', require('../../auth'));
  app.use('/', require('../../assist-routes'));
  app.use('/', require('../../assist-offline-routes'));
  me = await seedUser({ role: 'therapist' });
});
afterEach(() => { jest.restoreAllMocks(); provider._setProviderForTests(null); delete process.env.OPA_OFFLINE_ENABLED; delete process.env.OPA_OFFLINE_CHATS_ENABLED; });
afterAll(closePool);

describe('who gets in', () => {
  test('linking needs a signed-in account that may use Assist, and the switch on', async () => {
    const body = { id: crypto.randomUUID(), hash: 'a'.repeat(64) };
    expect((await request(app).post(`${BASE}/devices`).send(body)).status).toBe(401);
    for (const role of ['read_only', 'pre_employee']) expect((await as(await seedUser({ role })).post(`${BASE}/devices`, body)).status).toBe(403);
    process.env.OPA_OFFLINE_CHATS_ENABLED = 'false';
    expect((await as(me).post(`${BASE}/devices`, body)).status).toBe(403);
    expect(await all('SELECT 1 FROM assist_offline_devices')).toHaveLength(0);
  });

  test('a Mac without the right secret gets nothing; the secret itself is never stored', async () => {
    const mac = await link(me);
    for (const path of ['/copy', '/additions']) {
      expect((await request(app).post(BASE + path).send(turn())).status).toBe(401);
      expect((await request(app).post(BASE + path).set('authorization', `Bearer ${mac.id}.${'A'.repeat(43)}`).send(turn())).status).toBe(401);
    }
    // A signed-in browser is not a Mac, and a Mac is not a signed-in browser.
    expect((await as(me).post(`${BASE}/copy`, {})).status).toBe(401);
    expect((await mac.call('/devices', { id: crypto.randomUUID(), hash: 'b'.repeat(64) })).status).toBe(401);
    const [row] = await all('SELECT * FROM assist_offline_devices');
    expect(Object.keys(row).sort()).toEqual(['created_at', 'id', 'label', 'last_seen_at', 'organisation_id', 'revoked_at', 'token_hash', 'user_id']);
  });

  test('a Mac sees only its owner\'s chats, and cannot add to anyone else\'s', async () => {
    const other = await seedUser({ role: 'owner' });
    const theirs = await chat(other);
    const mine = await chat(me);
    const mac = await link(me);
    const copy = (await mac.call('/copy')).body;
    expect(copy.chats.map((c) => c.id)).toEqual([mine]);
    expect(copy.existing).toEqual([mine]);
    expect((await mac.call('/additions', turn({ chatId: theirs }))).body.result).toBe('saved');
    expect(await all('SELECT 1 FROM assist_messages WHERE conversation_id = $1', [theirs])).toHaveLength(2);
    expect((await as(other).get(`${BASE}/devices`)).body.devices).toEqual([]);
    expect((await as(other).del(`${BASE}/devices/${mac.id}`)).status).toBe(404);
  });

  test.each([
    ['unlinked', async (id) => { expect((await as(me).del(`${BASE}/devices/${id}`)).status).toBe(200); }],
    ['suspended', () => db.pool.query(`UPDATE users SET account_status = 'suspended' WHERE id = $1`, [me.id])],
    ['deactivated', () => db.pool.query('UPDATE users SET is_active = FALSE WHERE id = $1', [me.id])],
    ['made read-only', () => db.pool.query(`UPDATE users SET role = 'read_only' WHERE id = $1`, [me.id])],
    ['password changed', () => db.pool.query(`UPDATE users SET password_changed_at = NOW() + INTERVAL '1 second' WHERE id = $1`, [me.id])],
    ['signed out everywhere', () => as(me).post('/api/auth/sign-out-all', {})],
  ])('%s: told to delete its copy, and given nothing', async (_, act) => {
    const id0 = await chat(me);
    const mac = await link(me);
    expect((await mac.call('/copy')).body.chats).toHaveLength(1);
    await act(mac.id);
    expect(await standing(mac.id)).toBe('ended');
    expect((await mac.call('/copy')).body).toEqual({ service: 'opal-portal', standing: 'ended' });
    expect((await mac.call('/additions', turn({ chatId: id0 }))).body).toEqual({ service: 'opal-portal', standing: 'ended' });
    expect(await all('SELECT 1 FROM assist_messages')).toHaveLength(2);
  });

  test('switched off by the practice: paused, not deleted. A link never used lapses', async () => {
    const mac = await link(me);
    process.env.OPA_OFFLINE_CHATS_ENABLED = 'false';
    expect(await standing(mac.id)).toBe('paused');
    expect((await mac.call('/copy')).body).toEqual({ service: 'opal-portal', standing: 'paused' });
    process.env.OPA_OFFLINE_CHATS_ENABLED = 'true';
    expect(await standing(mac.id)).toBe('active');
    await db.pool.query(`UPDATE assist_offline_devices SET created_at = NOW() - INTERVAL '1 hour'`);
    expect(await standing(mac.id)).toBe('ended');
    expect(await standing(crypto.randomUUID())).toBe('ended');
  });
});

describe('the copy', () => {
  test('client chats only for clients the person may see today; existing ids listed so deleted chats go', async () => {
    const general = await chat(me); const client = await chat(me, { ref: CLIENT }); const moved = await chat(me, { ref: 'splose:patient:9' });
    const mac = await link(me);
    let copy = (await mac.call('/copy')).body;
    expect(copy.chats.map((c) => c.id).sort()).toEqual([general, client].sort());
    expect(copy.chats.find((c) => c.id === client)).toMatchObject({ client: 'Aiden Blackwood-Tan', names: { CLIENT_1: 'Aiden Blackwood-Tan' } });
    expect(copy.existing.sort()).toEqual([general, client, moved].sort());
    expect(copy.clientsUnavailable).toBe(false);
    caseload.listOwnClients.mockRejectedValue(new Error('down'));
    copy = (await mac.call('/copy')).body;
    expect(copy.chats.map((c) => c.id)).toEqual([general]);
    expect(copy.clientsUnavailable).toBe(true);
  });

  test('a clinician who has lost their practitioner link loses client chats, rather than keeping old ones', async () => {
    await chat(me, { ref: CLIENT }); const mac = await link(me);
    const no = new caseload.CaseloadError('practitioner_mapping_required', 403, 'x');
    caseload.listOwnClients.mockRejectedValue(no); caseload.loadOwnClient.mockRejectedValue(no);
    expect((await mac.call('/copy')).body).toMatchObject({ chats: [], clientsUnavailable: false });
    expect((await mac.call('/additions', turn({ clientRef: CLIENT }))).body.result).toBe('refused');
  });

  test('suspended and reinstated before the Mac connects: the link does not come back', async () => {
    const mac = await link(me); await mac.call('/copy');
    await db.pool.query(`UPDATE users SET account_status = 'suspended', is_active = FALSE WHERE id = $1`, [me.id]);
    await db.pool.query(`UPDATE users SET account_status = 'active', is_active = TRUE WHERE id = $1`, [me.id]);
    expect(await standing(mac.id)).toBe('ended');
    const other = await link(me); // an ordinary role change leaves it alone
    await db.pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [me.id]);
    expect(await standing(other.id)).toBe('active');
  });

  test('expired chats are left out', async () => {
    const id = await chat(me);
    await db.pool.query(`UPDATE assist_conversations SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
    expect((await (await link(me)).call('/copy')).body.chats).toEqual([]);
  });
});

describe('merging', () => {
  test('goes into the same chat at the time it was written, and the online AI then sees it in that order', async () => {
    const id = await chat(me, { minutesAgo: 30 });
    await db.pool.query(`INSERT INTO assist_messages (conversation_id, role, content) VALUES ($1, 'user', 'Later online'), ($1, 'assistant', 'Later reply')`, [id]);
    const mac = await link(me);
    const t = turn({ chatId: id, at: new Date(Date.now() - 10 * 60000).toISOString() });
    expect((await mac.call('/additions', t)).body.result).toBe('saved');
    const order = ['Hello', 'Hi', t.text, t.answer, 'Later online', 'Later reply'];
    const thread = (await as(me).get(`/api/assist/conversations/${id}`)).body;
    expect(thread.messages.map((m) => m.content)).toEqual(order);
    expect(thread.messages.map((m) => !!m.written_offline_at)).toEqual([false, false, true, true, false, false]);
    expect((await mac.call('/copy')).body.chats[0].messages.map((m) => m.text)).toEqual(order);
    let seen; provider._setProviderForTests(async ({ messages }) => { seen = messages; return { text: 'ok' }; });
    await as(me).post('/api/assist/chat', { message: 'Next', conversationId: id });
    expect(seen.map((m) => m.content)).toEqual([...order, 'Next']);
  });

  test('sending twice, even at once, or after the chat was deleted, adds it once', async () => {
    const mac = await link(me); const t = turn();
    const r = await Promise.all([1, 2, 3].map(() => mac.call('/additions', t)));
    expect(r.map((x) => x.body.result)).toEqual(['saved', 'saved', 'saved']);
    expect(await all('SELECT 1 FROM assist_messages')).toHaveLength(2);
    expect((await mac.call('/additions', t)).body).toMatchObject({ result: 'saved', repeat: true, chatId: expect.any(String) });
    await db.pool.query('DELETE FROM assist_conversations');
    expect((await mac.call('/additions', t)).body.result).toBe('saved');
    expect(await all('SELECT 1 FROM assist_conversations')).toHaveLength(0);
  });

  test('a chat begun offline becomes one chat; a chat deleted meanwhile is made again with its client', async () => {
    const mac = await link(me); const chatId = crypto.randomUUID();
    await mac.call('/additions', turn({ chatId })); await mac.call('/additions', turn({ chatId, text: 'Second' }));
    expect(await all('SELECT offline_id FROM assist_conversations')).toEqual([{ offline_id: chatId }]);
    const gone = await chat(me, { ref: CLIENT });
    await as(me).del(`/api/assist/conversations/${gone}`);
    expect((await mac.call('/additions', turn({ chatId: gone, clientRef: CLIENT }))).body.result).toBe('saved');
    expect(await all('SELECT client_ref FROM assist_conversations WHERE offline_id = $1', [gone])).toEqual([{ client_ref: CLIENT }]);
    caseload.loadOwnClient.mockResolvedValue(null);
    expect((await mac.call('/additions', turn({ clientRef: CLIENT }))).body.result).toBe('refused');
  });

  test('a wrong clock never puts it in the future', async () => {
    const mac = await link(me);
    await mac.call('/additions', turn({ at: '2099-01-01T00:00:00.000Z' }));
    expect((await all('SELECT 1 FROM assist_messages WHERE written_offline_at > NOW()'))).toHaveLength(0);
  });

  test('malformed additions are refused', async () => {
    const mac = await link(me);
    for (const o of [{ id: 'x' }, { chatId: 1 }, { at: 'never' }, { text: ' ' }, { text: 'a'.repeat(8001) }, { answer: '' }, { clientRef: 'x' }]) expect((await mac.call('/additions', turn(o))).status).toBe(400);
  });
});

describe('names', () => {
  test('known names are hidden before storing, put back for the owner, and never written to the database', async () => {
    const id = await chat(me, { ref: CLIENT, messages: [['user', 'Ask [STAFF_1] about [CLIENT_1]'], ['assistant', 'Done']] });
    const mac = await link(me);
    const r = (await mac.call('/additions', turn({ chatId: id, text: 'Aiden worked with Priyanka Vellore.', answer: 'Aiden and Priyanka Vellore did well.' }))).body;
    // STAFF_1 is already someone in this chat, perhaps someone else.
    expect(r).toMatchObject({ result: 'saved', names: { CLIENT_1: 'Aiden Blackwood-Tan', STAFF_101: 'Priyanka Vellore' } });
    const second = (await mac.call('/additions', turn({ chatId: id, text: 'Now Tomasz Kowalczyk joined Priyanka Vellore.', answer: 'Noted.' }))).body;
    expect(second.names).toEqual({ STAFF_101: 'Priyanka Vellore', STAFF_102: 'Tomasz Kowalczyk' });
    const thread = (await as(me).get(`/api/assist/conversations/${id}`)).body;
    expect(thread.messages.slice(2).map((m) => m.content)).toEqual(['[CLIENT_1] worked with [STAFF_101].', '[CLIENT_1] and [STAFF_101] did well.', 'Now [STAFF_102] joined [STAFF_101].', 'Noted.']);
    expect(thread.offlineNames).toEqual({ STAFF_101: 'Priyanka Vellore', STAFF_102: 'Tomasz Kowalczyk' });
    expect(thread.conversation).not.toHaveProperty('offline_tokens');
    const stored = JSON.stringify([await all('SELECT * FROM assist_conversations'), await all('SELECT * FROM assist_messages'), await all(`SELECT * FROM audit_logs WHERE action LIKE 'assist.offline%'`)]);
    expect(stored).not.toMatch(/Aiden|Blackwood|Priyanka|Vellore|Tomasz|Kowalczyk/);
  });

  test('a possible name waits for the person; hiding or keeping it is respected', async () => {
    const mac = await link(me);
    const t = turn({ text: 'Spoke with Bronwyn about the ramp.', answer: 'Bronwyn agreed.', reviewed: false });
    const asked = (await mac.call('/additions', t)).body;
    expect(asked.result).toBe('review');
    expect(asked.words.map((w) => w.word)).toEqual(['Bronwyn']);
    expect(await all('SELECT 1 FROM assist_messages')).toHaveLength(0);
    expect((await mac.call('/additions', { ...t, reviewed: true, confirmedNames: ['Bronwyn'] })).body).toMatchObject({ result: 'saved', names: { PERSON_101: 'Bronwyn' } });
    expect((await all('SELECT content FROM assist_messages ORDER BY id')).map((m) => m.content)).toEqual(['Spoke with [PERSON_101] about the ramp.', '[PERSON_101] agreed.']);
    // A second unknown person in the same chat is not given the first one's code.
    expect((await mac.call('/additions', turn({ chatId: t.chatId, text: 'Then Gwendolyn rang.', reviewed: true, confirmedNames: ['Gwendolyn'] }))).body.names).toEqual({ PERSON_102: 'Gwendolyn' });
  });

  test('a code typed in the text is never given to someone else; stray NULs are dropped', async () => {
    const mac = await link(me);
    expect((await mac.call('/additions', turn({ text: '[STAFF_101] met Priyanka Vellore.\u0000' }))).body).toMatchObject({ result: 'saved', names: { STAFF_102: 'Priyanka Vellore' } });
    expect((await all('SELECT content FROM assist_messages ORDER BY id'))[0].content).toBe('[STAFF_101] met [STAFF_102].');
  });

  test('nothing is stored unseen, even with nothing to ask; a name typed to hide must be found', async () => {
    const mac = await link(me);
    const t = turn({ text: 'Bronwyn said mornings are hard.', reviewed: false });
    // The checker does not notice a name that opens a sentence. The person can.
    expect((await mac.call('/additions', t)).body).toMatchObject({ result: 'review', words: [], preview: [t.text, t.answer] });
    expect((await mac.call('/additions', { ...t, reviewed: true, confirmedNames: ['Gwendolyn'] })).body).toMatchObject({ result: 'review', notFound: ['Gwendolyn'] });
    expect(await all('SELECT 1 FROM assist_messages')).toHaveLength(0);
    expect((await mac.call('/additions', { ...t, reviewed: true, confirmedNames: ['Bronwyn'] })).body.result).toBe('saved');
    expect((await all('SELECT content FROM assist_messages ORDER BY id'))[0].content).toBe('[PERSON_101] said mornings are hard.');
  });

  test('client list missing: always asks. Client name not known: waits, stores nothing', async () => {
    const mac = await link(me); const id = await chat(me, { ref: CLIENT });
    people(true);
    expect((await mac.call('/additions', turn({ reviewed: false }))).body).toMatchObject({ result: 'review', listMissing: true });
    directory._setCacheForTests({ entries: [], partial: true });
    expect((await mac.call('/additions', turn({ chatId: id }))).body.result).toBe('later');
    directory._setCacheForTests({ entries: [], partial: false });
    expect((await mac.call('/additions', turn({ chatId: id }))).body.result).toBe('refused'); // waiting would never help
    expect(await all('SELECT 1 FROM assist_messages')).toHaveLength(2);
  });
});

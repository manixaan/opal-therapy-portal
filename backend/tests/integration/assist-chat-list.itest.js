'use strict';

/**
 * Organising Opal Assist's chats (migration 136, assist/chat-list.js) against a
 * real database. The refusals are the point: whose chat, whose client, and
 * never a [CLIENT_1] that changes meaning. No model, no network, made-up names.
 */

jest.mock('../../splose-api', () => ({ isConfigured: () => false, getPatients: jest.fn(), getContacts: jest.fn(), getPractitioners: jest.fn() }));

const request = require('supertest');
const express = require('express');
const session = require('express-session');
const db = require('../../database');
const { truncateAll, seedUser, closePool } = require('./helpers');
const provider = require('../../assist/assist-provider');
const directory = require('../../assist/identity-directory');
const caseload = require('../../splose-caseload');
const routes = require('../../assist-routes');

const AIDEN = 'splose:patient:1'; const MIA = 'splose:patient:2'; const NOT_MINE = 'splose:patient:3';
const entry = (ref, name) => ({ role: 'client', ref, name, variants: directory.strictVariants(name) });
const PEOPLE = [entry(AIDEN, 'Aiden Blackwood-Tan'), entry(MIA, 'Mia Testwell'), entry(NOT_MINE, 'Oskar Fernleigh')];

const app = express();
app.use(express.json());
app.use(session({ secret: 'test', resave: false, saveUninitialized: false, cookie: { secure: false } }));
app.use((req, res, next) => { if (req.headers['x-test-user']) req.session.userId = req.headers['x-test-user']; next(); });
app.use('/', routes);

let me; let own;
beforeEach(async () => {
  await truncateAll();
  routes._resetRateLimitForTests();
  directory._setCacheForTests({ entries: PEOPLE, partial: false });
  own = jest.spyOn(caseload, 'loadOwnClient').mockImplementation(async (req, id) => (['1', '2'].includes(id) ? { id, fullName: 'x' } : null));
  me = await seedUser({ role: 'therapist' });
});
afterEach(() => { own.mockRestore(); provider._setProviderForTests(null); delete process.env.OPAL_ASSIST_ENABLED; });
afterAll(closePool);

async function chat({ user = me, client = null, title = 'A chat', says = ['A question.', 'An answer.'], offlineTokens = null } = {}) {
  const { rows } = await db.pool.query(
    `INSERT INTO assist_conversations (user_id, title, client_ref, offline_tokens, updated_at, expires_at) VALUES ($1, $2, $3, $4, NOW() - INTERVAL '3 days', NOW() + INTERVAL '27 days') RETURNING id`,
    [user.id, title, client, offlineTokens && JSON.stringify(offlineTokens)]);
  for (const [i, text] of says.entries()) await db.pool.query('INSERT INTO assist_messages (conversation_id, role, content) VALUES ($1, $2, $3)', [rows[0].id, i % 2 ? 'assistant' : 'user', text]);
  return rows[0].id;
}
const row = async (id) => (await db.pool.query('SELECT * FROM assist_conversations WHERE id = $1', [id])).rows[0];
const as = (method, path, user = me) => { const r = request(app)[method]('/api/assist/conversations/' + path); return user ? r.set('x-test-user', user.id) : r; };
const move = (id, clientRef, known, user) => as('post', id + '/move', user).send({ clientRef, known });
const rename = (id, body, user) => as('put', id + '/title', user).send(body);

test('signed out, read-only and somebody else are all refused, and nothing changes', async () => {
  const id = await chat();
  const other = await seedUser({ role: 'owner' }); const reader = await seedUser({ role: 'read_only' });
  for (const [who, status] of [[null, 401], [reader, 403], [other, 404]]) {
    expect((await as('patch', id, who).send({ pinned: true })).status).toBe(status);
    expect((await rename(id, { title: 'Mine now' }, who)).status).toBe(status);
    expect((await move(id, AIDEN, [], who)).status).toBe(status);
    expect((await as('delete', id, who)).status).toBe(status);
  }
  expect((await as('patch', 'not-an-id').send({ pinned: true })).status).toBe(404);
  expect(await row(id)).toEqual(expect.objectContaining({ title: 'A chat', client_ref: null, pinned_at: null }));
});

describe('pin', () => {
  test('pins and unpins without moving the chat or keeping it longer', async () => {
    const id = await chat(); const before = await row(id);
    expect((await as('patch', id).send({ pinned: true })).body).toEqual({ ok: true, pinned: true });
    const list = (await request(app).get('/api/assist/conversations').set('x-test-user', me.id)).body.conversations;
    expect(list[0].pinned_at).toBeTruthy();
    const pinned = await row(id);
    expect([pinned.updated_at, pinned.expires_at]).toEqual([before.updated_at, before.expires_at]);
    await db.pool.query(`UPDATE assist_conversations SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
    expect(await routes.purgeExpired()).toBe(1); // a pin is not an archive
  });
  test('unpin clears it; anything but true or false is a 400', async () => {
    const id = await chat();
    await as('patch', id).send({ pinned: true }); await as('patch', id).send({ pinned: false });
    expect((await row(id)).pinned_at).toBeNull();
    expect((await as('patch', id).send({ pinned: 'yes' })).status).toBe(400);
    expect((await as('patch', id).send({})).status).toBe(400);
  });
});

describe('rename', () => {
  test('a name typed in a title is a token before it is stored; the audit row holds no words', async () => {
    const id = await chat({ client: AIDEN, says: ['Hi [CLIENT_1].', 'Ok.'] }); const before = await row(id);
    const r = await rename(id, { title: 'Aiden  shower review' });
    expect(r.body).toEqual(expect.objectContaining({ status: 'ok', title: '[CLIENT_1] shower review' }));
    const after = await row(id);
    expect(after.title).toBe('[CLIENT_1] shower review');
    expect([after.updated_at, after.expires_at]).toEqual([before.updated_at, before.expires_at]);
    const audit = await db.pool.query(`SELECT * FROM audit_logs WHERE action = 'assist.conversation_renamed'`);
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows)).not.toMatch(/Aiden|shower/);
  });

  test('a browser that never saw the chat cannot hand its [CLIENT_1] to someone else', async () => {
    const id = await chat({ says: ['Rephrase this for [CLIENT_1].', 'Ok.'] });
    const r = await rename(id, { title: 'Mia: school visit', known: [] });
    expect(r.body.title).toBe('[CLIENT_101]: school visit');
    expect(r.body.names).toEqual({ CLIENT_101: 'Mia Testwell' });
    // Kept as a reference, so any browser can show the name again.
    expect((await row(id)).offline_tokens).toEqual([{ token: 'CLIENT_101', ref: MIA, role: 'client' }]);
    expect((await as('get', id)).body.offlineNames).toEqual({ CLIENT_101: 'Mia Testwell' });
  });

  test('a word that may be a name is asked about first, then hidden or kept as the person says', async () => {
    const id = await chat();
    const ask = await rename(id, { title: 'Call with Zebediah about school' });
    expect(ask.body.status).toBe('review');
    expect(ask.body.words.map((w) => w.word)).toEqual(['Zebediah']);
    expect((await row(id)).title).toBe('A chat');
    const hidden = await rename(id, { title: 'Call with Zebediah about school', confirmedNames: ['Zebediah'], reviewed: true });
    expect(hidden.body.title).toMatch(/^Call with \[PERSON_\d+\] about school$/);
    const kept = await rename(id, { title: 'Call with Zebediah about school', ignoredWords: ['Zebediah'], reviewed: true });
    expect(kept.body.title).toBe('Call with Zebediah about school');
  });

  test('empty, too long, or a client whose name cannot be checked: refused', async () => {
    const id = await chat({ client: AIDEN });
    expect((await rename(id, { title: '   ' })).status).toBe(400);
    expect((await rename(id, { title: 'x'.repeat(81) })).status).toBe(400);
    expect((await rename(id, { title: 'Fine', known: [{ token: 'CLIENT_1', ref: MIA, role: 'client' }] })).status).toBe(400);
    directory._setCacheForTests({ entries: PEOPLE.slice(1), partial: false });
    expect((await rename(id, { title: 'Aiden again' })).status).toBe(503);
    expect((await row(id)).title).toBe('A chat');
  });
});

describe('move', () => {
  const isAiden = [{ token: 'CLIENT_1', ref: AIDEN, role: 'client' }];

  test('a chat that names nobody goes to a client, to another, and back to General', async () => {
    const id = await chat(); const before = await row(id);
    for (const to of [AIDEN, MIA, null]) {
      expect((await move(id, to, to === MIA ? isAiden : [])).body).toEqual({ ok: true, clientRef: to });
      expect((await row(id)).client_ref).toBe(to);
    }
    expect((await row(id)).expires_at).toEqual(before.expires_at);
    const audit = await db.pool.query(`SELECT metadata FROM audit_logs WHERE action = 'assist.conversation_moved' ORDER BY created_at`);
    expect(audit.rows.map((r) => r.metadata)).toEqual([{ from: 'general', to: 'client' }, { from: 'client', to: 'client' }, { from: 'client', to: 'general' }]);
  });

  test('a client chat that mentions its client stays: not General, not another client', async () => {
    const inText = await chat({ client: AIDEN, says: ['A note.', '[CLIENT_1] was settled.'] });
    const inTitle = await chat({ client: AIDEN, title: '[CLIENT_1] note' });
    for (const id of [inText, inTitle]) for (const to of [null, MIA]) {
      const r = await move(id, to, isAiden);
      expect([r.status, r.body.code]).toEqual([409, 'named']);
      expect((await row(id)).client_ref).toBe(AIDEN);
    }
    const list = (await request(app).get('/api/assist/conversations').set('x-test-user', me.id)).body.conversations;
    expect(list.map((c) => c.names_client)).toEqual([true, true]);
  });

  test('a General chat about Aiden goes to Aiden only, and only when that is known', async () => {
    const id = await chat({ says: ['Rephrase for [CLIENT_1].', 'Ok.'] });
    expect((await move(id, MIA, isAiden)).body.code).toBe('other');
    expect((await move(id, AIDEN, [])).body.code).toBe('unknown');
    expect((await move(id, AIDEN, [{ token: 'CLIENT_1', name: 'Aiden Blackwood-Tan', role: 'person' }])).body.code).toBe('other');
    expect((await move(id, AIDEN, isAiden)).status).toBe(200);
  });

  test('the chat’s own references are believed over the browser', async () => {
    const id = await chat({ says: ['For [CLIENT_1].', 'Ok.'], offlineTokens: [{ token: 'CLIENT_1', ref: MIA, role: 'client' }] });
    expect((await move(id, AIDEN, isAiden)).body.code).toBe('other');
    const later = await chat({ offlineTokens: [{ token: 'CLIENT_101', ref: AIDEN, role: 'client' }] });
    expect((await move(later, AIDEN, [])).body.code).toBe('other'); // Aiden already has another token here
  });

  test('only the caller’s own clients, at either end; malformed or missing is a 400', async () => {
    const id = await chat();
    expect((await move(id, NOT_MINE, [])).status).toBe(404);
    expect((await move(id, 'Mia Testwell', [])).status).toBe(400);
    expect((await as('post', id + '/move').send({})).status).toBe(400);
    const former = await chat({ client: NOT_MINE });
    expect((await move(former, null, [])).status).toBe(404);
    expect((await row(former)).client_ref).toBe(NOT_MINE);
    own.mockRejectedValue(new caseload.CaseloadError('practitioner_mapping_required', 403, 'Not linked'));
    expect((await move(id, AIDEN, [])).status).toBe(403);
    own.mockRejectedValue(new Error('down'));
    expect((await move(id, AIDEN, [])).status).toBe(502);
    expect((await row(id)).client_ref).toBeNull();
  });

  test('a client whose name cannot be checked: 503, not moved', async () => {
    const id = await chat();
    directory._setCacheForTests({ entries: PEOPLE.slice(1), partial: false });
    expect((await move(id, AIDEN, [])).status).toBe(503);
    expect((await row(id)).client_ref).toBeNull();
  });

  test('a chat moved while its reply is being written: the reply never lands in the new folder', async () => {
    process.env.OPAL_ASSIST_ENABLED = 'true';
    process.env.AWS_REGION = process.env.AWS_REGION || 'ap-southeast-2';
    process.env.BEDROCK_MODEL_ID = process.env.BEDROCK_MODEL_ID || 'au.anthropic.test-profile-synthetic';
    const id = await chat({ client: AIDEN });
    provider._setProviderForTests(async () => { expect((await move(id, MIA, isAiden)).status).toBe(200); return { text: '[CLIENT_1] was settled.' }; });
    const r = await request(app).post('/api/assist/chat').set('x-test-user', me.id).send({ conversationId: id, message: 'Tidy this for [CLIENT_1].' });
    expect(r.body.conversationId).not.toBe(id);
    expect([(await row(id)).client_ref, (await row(r.body.conversationId)).client_ref]).toEqual([MIA, AIDEN]);
    const said = await db.pool.query('SELECT content FROM assist_messages WHERE conversation_id = $1', [id]);
    expect(JSON.stringify(said.rows)).not.toContain('CLIENT_1');
  });

  test('after a move the client is held as [CLIENT_1] by the server, and no name reaches the model', async () => {
    process.env.OPAL_ASSIST_ENABLED = 'true';
    process.env.AWS_REGION = process.env.AWS_REGION || 'ap-southeast-2';
    process.env.BEDROCK_MODEL_ID = process.env.BEDROCK_MODEL_ID || 'au.anthropic.test-profile-synthetic';
    let sent = '';
    provider._setProviderForTests(async ({ system, messages }) => { sent = JSON.stringify([system, messages]); return { text: 'Done.' }; });
    const id = await chat({ says: ['A note.', 'AB was settled.'] }); // initials: harmless in General, Aiden's own once filed
    await move(id, AIDEN, []);
    const refused = await request(app).post('/api/assist/chat').set('x-test-user', me.id).send({ conversationId: id, message: 'Aiden was tired.' });
    expect(refused.status).toBe(422);
    const wrong = await request(app).post('/api/assist/chat').set('x-test-user', me.id).send({ conversationId: id, message: 'Shorter.', known: [{ token: 'CLIENT_1', ref: MIA, role: 'client' }] });
    expect(wrong.status).toBe(400);
    const ok = await request(app).post('/api/assist/chat').set('x-test-user', me.id).send({ conversationId: id, message: 'Shorter for [CLIENT_1].' });
    expect(ok.body.status).toBe('ok');
    expect(sent).not.toMatch(/Aiden|Blackwood/);
  });
});

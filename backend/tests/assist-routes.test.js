'use strict';

/**
 * Opal Assist routes — the guard is the point: nothing with a name or contact
 * detail reaches the provider. In-process with supertest; database, Splose and
 * the provider are mocked. Synthetic names only.
 */

jest.mock('../database', () => ({
  pool:               { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }) },
  getUserByEmail:     jest.fn(),
  getUser:            jest.fn(),
  logAuditEvent:      jest.fn().mockResolvedValue(null),
  recordLogin:        jest.fn().mockResolvedValue(null),
  initializeDatabase: jest.fn().mockResolvedValue(null),
}));
jest.mock('../email', () => ({ sendVerificationEmail: jest.fn(), sendPasswordResetEmail: jest.fn() }));
jest.mock('../outlook-oauth', () => ({}));
jest.mock('../splose-api', () => ({ isConfigured: () => false, getPatients: jest.fn(), getContacts: jest.fn(), getPractitioners: jest.fn() }));

const request = require('supertest');
const bcrypt = require('bcryptjs');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const db = require('../database');
const directory = require('../assist/identity-directory');
const provider = require('../assist/assist-provider');
const routes = require('../assist-routes');

function buildApp() {
  const app = express();
  app.use(bodyParser.json());
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../auth'));
  app.use('/', routes);
  return app;
}

const PASS = 'ValidPass1';
let HASH;
const user = (over) => ({
  id: 'aaaaaaaa-1111-4111-8111-111111111111', email: 'sam@opal.test', name: 'Sam Okafor', display_name: null,
  role: 'therapist', organisation_id: null, is_active: true, account_status: 'active', email_verified: true, password_hash: HASH, permissions: null, ...over,
});
async function login(app, u) {
  db.getUserByEmail.mockResolvedValue(u); db.getUser.mockResolvedValue(u);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: u.email, password: PASS })).status).toBe(200);
  return agent;
}
const CONV = { id: '12345678-1234-4123-8123-123456789012', user_id: 'aaaaaaaa-1111-4111-8111-111111111111', surface: 'web' };

beforeAll(async () => { HASH = await bcrypt.hash(PASS, 4); });
beforeEach(() => {
  jest.clearAllMocks();
  require('../auth')._resetLoginRateLimit();
  routes._resetRateLimitForTests();
  process.env.OPAL_ASSIST_ENABLED = 'true';
  process.env.AWS_REGION = process.env.AWS_REGION || 'ap-southeast-2';
  process.env.BEDROCK_MODEL_ID = process.env.BEDROCK_MODEL_ID || 'au.anthropic.test-profile-synthetic';
  provider._setProviderForTests(async ({ messages, onText }) => {
    const last = messages[messages.length - 1].content;
    const reply = `Draft for [CLIENT_1]: ${last.length} chars received.`;
    if (onText) { onText(reply.slice(0, 10)); onText(reply.slice(10)); }
    return { text: reply };
  });
  directory._setCacheForTests({ entries: [{ role: 'client', ref: 'splose:patient:1', name: 'Aiden Blackwood-Tan', variants: directory.strictVariants('Aiden Blackwood-Tan') }], partial: false });
  db.pool.query.mockImplementation(async (sql) => {
    if (/INSERT INTO assist_conversations/.test(sql)) return { rows: [CONV], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});
afterEach(() => { provider._setProviderForTests(null); delete process.env.OPAL_ASSIST_ENABLED; });

test('read-only accounts are refused; no session is 401', async () => {
  const agent = await login(buildApp(), user({ role: 'read_only' }));
  expect((await agent.post('/api/assist/check').send({ text: 'hi' })).status).toBe(403);
  expect((await request(buildApp()).get('/api/assist/config')).status).toBe(401);
});

test('check hides known people and contact details without calling the provider', async () => {
  const spy = jest.fn(); provider._setProviderForTests(spy);
  const agent = await login(buildApp(), user());
  const r = await agent.post('/api/assist/check').send({ text: 'Aiden rang from 0412 345 678.' });
  expect(r.status).toBe(200);
  expect(r.body.text).toBe('[CLIENT_1] rang from [PHONE_1].');
  expect(r.body.hidden.map((h) => h.token)).toEqual(['CLIENT_1', 'PHONE_1']);
  expect(spy).not.toHaveBeenCalled();
});

describe('message length (raised 14 Nov 2026 from 12,000 characters)', () => {
  test('a 30,000-character message is accepted; one character more is refused before the model', async () => {
    expect(routes.MAX_MESSAGE_CHARS).toBe(30000);
    const spy = jest.fn(async () => ({ text: 'ok' })); provider._setProviderForTests(spy);
    const agent = await login(buildApp(), user());
    const config = await agent.get('/api/assist/config');
    expect(config.body.maxMessageChars).toBe(30000);
    expect(config.body.maxAttachmentChars).toBe(30000);
    const ok = await agent.post('/api/assist/chat').send({ message: 'word '.repeat(6000).trim() });
    expect(ok.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    const tooLong = await agent.post('/api/assist/chat').send({ message: 'x'.repeat(30001) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error).toBe('invalid_message');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test('history keeps the newest turns within its budget and starts on a user turn', () => {
    const turn = (role, n) => ({ role, content: 'x'.repeat(n) });
    const h = [turn('user', 10), turn('assistant', 10), turn('user', 200), turn('assistant', 50), turn('user', 30)];
    expect(routes._trimHistory(h, 1000)).toEqual(h);
    // 30 + 50 fit, the 200-char user turn would not → the orphaned assistant turn is dropped too
    expect(routes._trimHistory(h, 100)).toEqual([turn('user', 30)]);
    expect(routes._trimHistory(h, 285)).toEqual(h.slice(2));
  });
});

test('chat refuses a message that still carries a name — the provider is never called', async () => {
  const spy = jest.fn(); provider._setProviderForTests(spy);
  const agent = await login(buildApp(), user());
  const r = await agent.post('/api/assist/chat').send({ message: 'Write to Aiden about his plan.' });
  expect(r.status).toBe(422);
  expect(r.body.code).toBe('known_name_present');
  expect(spy).not.toHaveBeenCalled();
  const sel = await agent.post('/api/assist/chat').send({ message: 'Summarise this.', selection: 'Call me on 0412 345 678' });
  expect(sel.status).toBe(422);
  expect(sel.body.where).toBe('selection');
});

test('chat sends tokenised text, stores only tokenised text, and audits counts only', async () => {
  const agent = await login(buildApp(), user());
  const r = await agent.post('/api/assist/chat').send({ message: 'Write to [CLIENT_1] about the plan review.', hiddenCount: 1, surface: 'word' });
  expect(r.status).toBe(200);
  expect(r.body.status).toBe('ok');
  expect(r.body.conversationId).toBe(CONV.id);
  const inserts = db.pool.query.mock.calls.filter((c) => /INSERT INTO assist_messages/.test(c[0]));
  expect(inserts).toHaveLength(2);
  expect(inserts[0][1][1]).toBe('Write to [CLIENT_1] about the plan review.');
  const audit = db.logAuditEvent.mock.calls.map((c) => c[0]).find((a) => a.action === 'assist.chat');
  expect(audit.metadata).toEqual(expect.objectContaining({ surface: 'word', hiddenCount: 1, streamed: false }));
  expect(JSON.stringify(audit)).not.toContain('plan review');
});

test('the stream sends deltas then done; a guardrail refusal after deltas sends blocked', async () => {
  const agent = await login(buildApp(), user());
  const ok = await agent.post('/api/assist/chat/stream').send({ message: 'Hello [CLIENT_1]' });
  expect(ok.headers['content-type']).toMatch(/text\/event-stream/);
  expect(ok.text).toMatch(/event: delta/);
  expect(ok.text).toMatch(/event: done/);
  provider._setProviderForTests(async ({ onText }) => { onText('partial words '); throw new Error('content_blocked'); });
  const blocked = await agent.post('/api/assist/chat/stream').send({ message: 'Hello again' });
  expect(blocked.text).toMatch(/event: delta/);
  expect(blocked.text).toMatch(/event: blocked/);
  expect(blocked.text).not.toMatch(/event: done/);
});

test('switched off answers unavailable and never touches the provider', async () => {
  process.env.OPAL_ASSIST_ENABLED = 'false';
  const spy = jest.fn(); provider._setProviderForTests(spy);
  const agent = await login(buildApp(), user());
  const cfg = await agent.get('/api/assist/config');
  expect(cfg.body.enabled).toBe(false);
  const r = await agent.post('/api/assist/chat').send({ message: 'hi' });
  expect(r.body.status).toBe('unavailable');
  expect(spy).not.toHaveBeenCalled();
});

test('another user\'s conversation is not found', async () => {
  db.pool.query.mockResolvedValue({ rows: [], rowCount: 0 });
  const agent = await login(buildApp(), user());
  expect((await agent.get('/api/assist/conversations/' + CONV.id)).status).toBe(404);
  expect((await agent.delete('/api/assist/conversations/' + CONV.id)).status).toBe(404);
  expect((await agent.post('/api/assist/chat').send({ message: 'hi', conversationId: CONV.id })).status).toBe(404);
});

describe('document actions — a typed instruction becomes a list of fixed tools', () => {
  test('only the de-identified instruction reaches the model, and only offered tool ids come back', async () => {
    let seen = null;
    provider._setProviderForTests(async ({ system, messages }) => { seen = { system, messages }; return { text: 'Sure! {"actions": ["tidy", "toc", "delete_everything", "tidy"], "note": "ok"}' }; });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/actions').send({ surface: 'word', instruction: "Clean up Aiden's report and refresh the contents", document: 'SECRET BODY' });
    expect(r.status).toBe(200);
    expect(r.body.actions).toEqual(['tidy', 'toc']);
    expect(seen.messages).toEqual([{ role: 'user', content: "Clean up [CLIENT_1]'s report and refresh the contents" }]);
    expect(JSON.stringify(seen)).not.toMatch(/Aiden|SECRET BODY/);
    expect(seen.system).toContain('tidy:');
  });

  test('an unknown surface or empty instruction is refused; a reply that is not JSON yields no actions', async () => {
    provider._setProviderForTests(async () => ({ text: 'I would format the document.' }));
    const agent = await login(buildApp(), user());
    expect((await agent.post('/api/assist/actions').send({ surface: 'outlook', instruction: 'x' })).status).toBe(400);
    expect((await agent.post('/api/assist/actions').send({ surface: 'excel', instruction: '  ' })).status).toBe(400);
    const r = await agent.post('/api/assist/actions').send({ surface: 'excel', instruction: 'make it nice' });
    expect(r.body.actions).toEqual([]);
    expect(r.body.note).toMatch(/chat below/);
  });

  test('guarded like the rest: no session is 401, read-only is 403', async () => {
    expect((await request(buildApp()).post('/api/assist/actions').send({ surface: 'word', instruction: 'x' })).status).toBe(401);
    const agent = await login(buildApp(), user({ role: 'read_only' }));
    expect((await agent.post('/api/assist/actions').send({ surface: 'word', instruction: 'x' })).status).toBe(403);
  });
});

describe('client chats — one chat, one client, the client always [CLIENT_1]', () => {
  const caseload = require('../splose-caseload');
  const ALEX = 'splose:patient:2';
  beforeEach(() => {
    directory._setCacheForTests({ entries: [
      { role: 'client', ref: 'splose:patient:1', name: 'Aiden Blackwood-Tan', variants: directory.strictVariants('Aiden Blackwood-Tan') },
      { role: 'client', ref: ALEX, name: 'Alexander Whitlock', variants: directory.strictVariants('Alexander Whitlock') },
    ], partial: false });
    jest.spyOn(caseload, 'loadOwnClient').mockImplementation(async (req, id) => (id === '2' ? { id: '2', fullName: 'Alexander Whitlock' } : null));
    jest.spyOn(caseload, 'listOwnClients').mockResolvedValue({ clients: [{ id: '2', fullName: 'Alexander Whitlock', suburb: 'Como', formattedAddress: '1 Secret St' }], scope: 'caseload' });
  });
  afterEach(() => jest.restoreAllMocks());

  test('the picker lists the caller\'s own clients as refs, without addresses; caseload refusals pass through', async () => {
    const agent = await login(buildApp(), user());
    const r = await agent.get('/api/assist/clients');
    expect(r.status).toBe(200);
    expect(r.body.clients).toEqual([{ ref: ALEX, name: 'Alexander Whitlock', suburb: 'Como' }]);
    expect(JSON.stringify(r.body)).not.toContain('Secret');
    caseload.listOwnClients.mockRejectedValue(new caseload.CaseloadError('practitioner_mapping_required', 403, 'not linked'));
    expect((await agent.get('/api/assist/clients')).status).toBe(403);
    expect((await request(buildApp()).get('/api/assist/clients')).status).toBe(401);
  });

  test('check pins the client as [CLIENT_1] server-side, so nickname and initials are hidden too', async () => {
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/check').send({ text: 'Alex attended. AW was settled.', clientRef: ALEX });
    expect(r.status).toBe(200);
    expect(r.body.text).toBe('[CLIENT_1] attended. [CLIENT_1] was settled.');
    expect(r.body.known).toEqual(expect.arrayContaining([{ token: 'CLIENT_1', ref: ALEX, role: 'client' }]));
    // Without the client chat the same initials are ordinary text.
    const plain = await agent.post('/api/assist/check').send({ text: 'AW was settled.' });
    expect(plain.body.text).toBe('AW was settled.');
  });

  test('a new client chat must be one of the caller\'s clients — otherwise 404 and no model call', async () => {
    const spy = jest.fn(); provider._setProviderForTests(spy);
    const agent = await login(buildApp(), user());
    expect((await agent.post('/api/assist/chat').send({ message: 'Rephrase for [CLIENT_1].', clientRef: 'splose:patient:1' })).status).toBe(404);
    expect((await agent.post('/api/assist/chat').send({ message: 'Rephrase.', clientRef: 'user:abc' })).status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  test('fail closed: a client the directory cannot name right now is a 503 — nothing is sent', async () => {
    const spy = jest.fn(); provider._setProviderForTests(spy);
    directory._setCacheForTests({ entries: [], partial: true });
    const agent = await login(buildApp(), user());
    expect((await agent.post('/api/assist/chat').send({ message: 'Rephrase for [CLIENT_1].', clientRef: ALEX })).status).toBe(503);
    expect((await agent.post('/api/assist/check').send({ text: 'Rephrase', clientRef: ALEX })).status).toBe(503);
    expect(spy).not.toHaveBeenCalled();
  });

  test('a browser map that gives [CLIENT_1] to someone else is refused, not guessed', async () => {
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat').send({ message: 'Hi [CLIENT_1]', clientRef: ALEX, known: [{ token: 'CLIENT_1', ref: 'splose:patient:1', role: 'client' }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('client_token_conflict');
  });

  test('the chat is filed under the client ref (never the name) and the model is told the chat is about [CLIENT_1]', async () => {
    let system = null;
    provider._setProviderForTests(async (args) => { system = args.system; return { text: 'Rephrased for [CLIENT_1].' }; });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat').send({ message: 'Rephrase this note for [CLIENT_1].', clientRef: ALEX, hiddenCount: 1 });
    expect(r.status).toBe(200);
    const insert = db.pool.query.mock.calls.find((c) => /INSERT INTO assist_conversations/.test(c[0]));
    expect(insert[1]).toContain(ALEX);
    expect(JSON.stringify(insert[1])).not.toMatch(/Alexander|Whitlock/);
    expect(system).toContain('THIS CHAT IS ABOUT ONE CLIENT');
    expect(system).not.toMatch(/Alexander|Whitlock/);
    const audit = db.logAuditEvent.mock.calls.map((c) => c[0]).find((a) => a.action === 'assist.chat');
    expect(audit.metadata.clientChat).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(ALEX);
  });

  test('the thread list filters by client or general, and rejects a malformed filter', async () => {
    const agent = await login(buildApp(), user());
    await agent.get('/api/assist/conversations?client=' + encodeURIComponent(ALEX));
    let call = db.pool.query.mock.calls.find((c) => /FROM assist_conversations WHERE user_id/.test(c[0]));
    expect(call[0]).toMatch(/client_ref = \$2/);
    expect(call[1]).toEqual([expect.any(String), ALEX]);
    db.pool.query.mockClear();
    await agent.get('/api/assist/conversations?client=general');
    call = db.pool.query.mock.calls.find((c) => /FROM assist_conversations WHERE user_id/.test(c[0]));
    expect(call[0]).toMatch(/client_ref IS NULL/);
    expect((await agent.get('/api/assist/conversations?client=x;drop')).status).toBe(400);
  });
});

describe('documents — rephrases and case notes come back editable', () => {
  const NOTE = { title: null, blocks: [
    { t: 'h', text: 'Identify' }, { t: 'p', text: 'The OT saw [CLIENT_1] at home.' },
    { t: 'h', text: 'Session details' }, { t: 'li', lead: 'Session setup', text: 'TACPAC items prepared.' },
    { t: 'h', text: 'Plan' }, { t: 'li', text: 'Continue TACPAC.' },
  ] };
  beforeEach(() => {
    db.pool.query.mockImplementation(async (sql) => {
      if (/INSERT INTO assist_conversations/.test(sql)) return { rows: [{ ...CONV, client_ref: null }], rowCount: 1 };
      if (/INSERT INTO assist_messages .*RETURNING id/s.test(sql)) return { rows: [{ id: 77 }], rowCount: 1 };
      if (/SELECT \* FROM assist_conversations WHERE id/.test(sql)) return { rows: [{ ...CONV, client_ref: null }], rowCount: 1 };
      if (/SELECT id, kind FROM assist_messages/.test(sql)) return { rows: [{ id: 77, kind: 'casenote' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  });

  test('format=casenote asks for the three-section JSON, unfiltered, and stores the document (tokens only) as kind casenote', async () => {
    let seen = null;
    provider._setProviderForTests(async (args) => { seen = args; return { text: JSON.stringify(NOTE) }; });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat/stream').send({ message: 'Rewrite this case note for [CLIENT_1].', format: 'casenote' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(expect.objectContaining({ status: 'ok', kind: 'casenote', messageId: 77 }));
    expect(r.body.document.blocks.filter((b) => b.t === 'h').map((b) => b.text)).toEqual(['Identify', 'Session details', 'Plan']);
    expect(seen.raw).toBe(true);
    expect(seen.system).toContain('THIS REPLY IS A CASE NOTE DOCUMENT');
    const insert = db.pool.query.mock.calls.find((c) => /INSERT INTO assist_messages .*'assistant'/s.test(c[0]));
    expect(insert[1][2]).toBe('casenote');
    expect(JSON.parse(insert[1][1]).blocks[1].text).toBe('The OT saw [CLIENT_1] at home.');
  });

  test('a reply in the wrong shape is corrected once; still wrong, the prose is kept as ordinary text', async () => {
    const replies = ['{"blocks":[{"t":"p","text":"no sections"}]}', JSON.stringify(NOTE)];
    provider._setProviderForTests(async () => ({ text: replies.shift() }));
    const agent = await login(buildApp(), user());
    const fixed = await agent.post('/api/assist/chat').send({ message: 'Case note please', format: 'casenote' });
    expect(fixed.body.kind).toBe('casenote');

    provider._setProviderForTests(async () => ({ text: 'Here is a tidier version of your email.' }));
    const prose = await agent.post('/api/assist/chat').send({ message: 'Rephrase this email', format: 'document' });
    expect(prose.body).toEqual(expect.objectContaining({ status: 'ok', kind: 'text', answer: 'Here is a tidier version of your email.' }));
  });

  test('revise rewrites one passage: guarded, own conversation only, and nothing but the passage, instruction and context is sent', async () => {
    let seen = null;
    provider._setProviderForTests(async (args) => { seen = args; return { text: '"Shorter wording for [CLIENT_1]."' }; });
    const agent = await login(buildApp(), user());
    const ok = await agent.post('/api/assist/revise').send({ conversationId: CONV.id, passage: 'Long wording about [CLIENT_1].', instruction: 'Make this shorter', context: 'Identify:\nThe OT saw [CLIENT_1].' });
    expect(ok.body).toEqual({ status: 'ok', text: 'Shorter wording for [CLIENT_1].' });
    expect(seen.messages).toEqual([{ role: 'user', content: 'Instruction: Make this shorter\n\nPassage:\nLong wording about [CLIENT_1].' }]);
    expect(seen.system).toContain('REWRITING ONE PASSAGE');

    const named = await agent.post('/api/assist/revise').send({ conversationId: CONV.id, passage: 'Aiden was settled.', instruction: 'Shorter' });
    expect(named.status).toBe(422);
    db.pool.query.mockResolvedValue({ rows: [], rowCount: 0 });
    expect((await agent.post('/api/assist/revise').send({ conversationId: CONV.id, passage: 'x y z', instruction: 'Shorter' })).status).toBe(404);
  });

  test('saving edits: a name typed into the document is refused, a clean document is stored with edited_at', async () => {
    const agent = await login(buildApp(), user());
    const dirty = { blocks: [...NOTE.blocks.slice(0, 5), { t: 'li', text: 'Review with Aiden next week.' }] };
    expect((await agent.put(`/api/assist/conversations/${CONV.id}/messages/77`).send({ document: dirty })).status).toBe(422);
    const clean = await agent.put(`/api/assist/conversations/${CONV.id}/messages/77`).send({ document: NOTE });
    expect(clean.status).toBe(200);
    const update = db.pool.query.mock.calls.find((c) => /UPDATE assist_messages SET content/.test(c[0]));
    expect(JSON.parse(update[1][0]).kind).toBe('casenote');
    expect(update[0]).toMatch(/edited_at = NOW\(\)/);
    expect((await agent.put(`/api/assist/conversations/${CONV.id}/messages/abc`).send({ document: NOTE })).status).toBe(404);
    expect((await request(buildApp()).put(`/api/assist/conversations/${CONV.id}/messages/77`).send({ document: NOTE })).status).toBe(401);
  });
});

describe('auto mode — the model decides the shape of each reply on the web page', () => {
  const NOTE = { kind: 'casenote', title: null, blocks: [
    { t: 'h', text: 'Identify' }, { t: 'p', text: 'The OT saw [CLIENT_1] at home.' },
    { t: 'h', text: 'Session details' }, { t: 'li', lead: 'Session setup', text: 'TACPAC items prepared.' },
    { t: 'h', text: 'Plan' }, { t: 'li', text: 'Continue TACPAC.' },
  ] };
  beforeEach(() => {
    db.pool.query.mockImplementation(async (sql) => {
      if (/INSERT INTO assist_conversations/.test(sql)) return { rows: [{ ...CONV, client_ref: null }], rowCount: 1 };
      if (/INSERT INTO assist_messages .*RETURNING id/s.test(sql)) return { rows: [{ id: 88 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  });

  test('a question streams as chat, as before; the model was told how to choose', async () => {
    let seen = null;
    provider._setProviderForTests(async (args) => { seen = args; args.onText('Reasonable and '); args.onText('necessary means **fair**, `not` more.'); return { text: 'Reasonable and necessary means **fair**, `not` more.' }; });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat/stream').send({ message: 'What does reasonable and necessary mean?' });
    expect(r.text).toMatch(/event: delta/);
    expect(r.text).toMatch(/event: done/);
    expect(r.text).not.toMatch(/event: (shape|document)/);
    // The web page lays bold out (assist-format.js); marks it does not know are still removed.
    expect(r.text).toContain('means **fair**, not more.');
    expect(r.text).not.toContain('`');
    expect(seen.system).toContain('The page lays out a small set of marks');
    expect(seen.system).toContain('CHOOSE THE SHAPE OF YOUR REPLY');
    expect(seen.raw).toBe(true);
  });

  test('a case-note request comes back as one checked document event — no partial JSON is ever streamed', async () => {
    const json = JSON.stringify(NOTE);
    provider._setProviderForTests(async (args) => { args.onText(json.slice(0, 20)); args.onText(json.slice(20)); return { text: json }; });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat/stream').send({ message: 'Rewrite this case note for [CLIENT_1].' });
    expect(r.text).toMatch(/event: shape/);
    expect(r.text).not.toMatch(/event: delta/);
    const ev = r.text.split('\n\n').find((b) => b.startsWith('event: document'));
    const data = JSON.parse(ev.split('\ndata: ')[1]);
    expect(data).toEqual(expect.objectContaining({ kind: 'casenote', messageId: 88 }));
    expect(data.document.blocks[0]).toEqual({ t: 'h', text: 'Identify' });
    const insert = db.pool.query.mock.calls.find((c) => /INSERT INTO assist_messages .*'assistant'/s.test(c[0]));
    expect(insert[1][2]).toBe('casenote');
  });

  test('a fenced document still counts; a broken one becomes an apology, never raw JSON on screen', async () => {
    provider._setProviderForTests(async (args) => { args.onText('```json\n'); args.onText('{"kind":"document","blocks":[{"t":"p","text":"Dear [CONTACT_1],"}]}\n```'); return { text: '```json\n{"kind":"document","blocks":[{"t":"p","text":"Dear [CONTACT_1],"}]}\n```' }; });
    const agent = await login(buildApp(), user());
    const fenced = await agent.post('/api/assist/chat/stream').send({ message: 'Rephrase this email' });
    expect(fenced.text).toMatch(/event: document/);

    provider._setProviderForTests(async (args) => { if (args.onText) args.onText('{"kind":"casenote","blocks":['); return { text: '{"kind":"casenote","blocks":[' }; });
    const broken = await agent.post('/api/assist/chat/stream').send({ message: 'Case note please' });
    const done = JSON.parse(broken.text.split('\n\n').find((b) => b.startsWith('event: done')).split('\ndata: ')[1]);
    expect(done.answer).toMatch(/could not lay that out as a document/);
  });

  test('Office panes keep plain answers: no shape instruction outside the web page', async () => {
    let seen = null;
    provider._setProviderForTests(async (args) => { seen = args; return { text: '**Plain.**' }; });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat').send({ message: 'Rephrase this', surface: 'word' });
    expect(r.body.answer).toBe('Plain.');
    expect(seen.system).toContain('Write plain text only');
    expect(seen.system).not.toContain('CHOOSE THE SHAPE OF YOUR REPLY');
    expect(seen.raw).toBe(false);
  });
});

describe('the model shown on the page', () => {
  const registry = require('../ai/ai-model-registry');
  test('a person-facing name only: family and version, never the inference-profile id', () => {
    expect(registry.displayName('au.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('Claude Sonnet 4.5');
    expect(registry.displayName('au.anthropic.claude-haiku-4-5-20251001-v1:0')).toBe('Claude Haiku 4.5');
    expect(registry.displayName('apac.anthropic.claude-3-5-sonnet-20241022-v2:0')).toBe('Claude 3.5 Sonnet');
    expect(registry.displayName('au.anthropic.claude-sonnet-4-20250514-v1:0')).toBe('Claude Sonnet 4');
    expect(registry.displayName('something-else')).toBe('AI model');
  });

  test('config carries the name, host, residency and context size — and no model id', async () => {
    const agent = await login(buildApp(), user());
    const r = await agent.get('/api/assist/config');
    expect(r.body.historyTurns).toBe(16);
    expect(r.body.model).toEqual(expect.objectContaining({ name: expect.any(String), contextTokens: 200000 }));
    expect(JSON.stringify(r.body)).not.toMatch(/au\.anthropic|test-profile|arn:aws/);
    process.env.OPAL_ASSIST_ENABLED = 'false';
    expect((await agent.get('/api/assist/config')).body.model).toBeNull();
  });

  test('on the web page attachments are called attached content; in Office, selected content', () => {
    const { buildSystemPrompt } = require('../assist/assist-prompt');
    expect(buildSystemPrompt({ surface: 'web', selection: 'x' })).toContain('ATTACHED CONTENT');
    expect(buildSystemPrompt({ surface: 'word', selection: 'x' })).toContain('SELECTED CONTENT');
  });
});

describe('a chat is not poisoned by its own earlier reply', () => {
  const stored = (rows) => db.pool.query.mockImplementation(async (sql) => {
    if (/SELECT \* FROM assist_conversations WHERE id/.test(sql)) return { rows: [{ ...CONV, client_ref: null }], rowCount: 1 };
    if (/SELECT role, content, kind FROM assist_messages/.test(sql)) return { rows: [...rows].reverse(), rowCount: rows.length };
    if (/INSERT INTO assist_messages .*RETURNING id/s.test(sql)) return { rows: [{ id: 5 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });

  test('an earlier reply holding a name or phone is de-identified before it is sent again, and the prompt still works', async () => {
    stored([
      { role: 'user', content: 'Draft a note for [CLIENT_1].', kind: 'text' },
      { role: 'assistant', content: 'Aiden rang from 0412 345 678 about the session.', kind: 'text' },
    ]);
    let seen = null;
    provider._setProviderForTests(async (args) => { seen = args; return { text: 'Shorter version.' }; });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat').send({ message: 'Make it shorter', conversationId: CONV.id, surface: 'word' });
    expect(r.body.status).toBe('ok');
    const sent = JSON.stringify(seen.messages);
    expect(sent).not.toMatch(/Aiden|0412/);
    expect(sent).toMatch(/\[PHONE_\d+\]/);
    expect(seen.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  test('clean history is passed through unchanged', async () => {
    stored([{ role: 'user', content: 'Draft for [CLIENT_1].', kind: 'text' }, { role: 'assistant', content: 'Here is [CLIENT_1] draft.', kind: 'text' }]);
    let seen = null;
    provider._setProviderForTests(async (args) => { seen = args; return { text: 'ok' }; });
    const agent = await login(buildApp(), user());
    await agent.post('/api/assist/chat').send({ message: 'Again', conversationId: CONV.id, surface: 'word' });
    expect(seen.messages[1].content).toBe('Here is [CLIENT_1] draft.');
  });

  test('a refusal at the gateway leaves its reason code in the log, and no content', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const gateway = require('../ai/ai-gateway');
    const spy = jest.spyOn(gateway, 'generate').mockRejectedValue(new gateway.AiPolicyError('not_deidentified:contact_detail_present'));
    provider._setProviderForTests(null);
    await expect(provider.generate({ system: 's', messages: [{ role: 'user', content: 'private words' }] })).rejects.toThrow('provider_error');
    expect(warn.mock.calls.flat().join(' ')).toContain('not_deidentified:contact_detail_present');
    expect(warn.mock.calls.flat().join(' ')).not.toContain('private words');
    spy.mockRestore(); warn.mockRestore();
  });
});

describe('a very busy moment reads as busy, not broken', () => {
  test('the chat says so plainly when the line is too long', async () => {
    provider._setProviderForTests(async () => { throw new Error('ai_busy'); });
    const agent = await login(buildApp(), user());
    const r = await agent.post('/api/assist/chat').send({ message: 'Hello', surface: 'word' });
    expect(r.body.status).toBe('unavailable');
    expect(r.body.answer).toMatch(/very busy/);
    const s = await agent.post('/api/assist/chat/stream').send({ message: 'Hello' });
    expect(s.text).toMatch(/event: unavailable/);
    expect(s.text).toMatch(/very busy/);
  });
});

describe('offline helper setting, and the phone', () => {
  afterEach(() => { delete process.env.OPA_OFFLINE_ENABLED; delete process.env.OPA_OFFLINE_PORT; });

  test('config says whether offline is offered: off by default, a bad port counts as off, signed-in only', async () => {
    const app = buildApp();
    expect((await request(app).get('/api/assist/config')).status).toBe(401);
    const agent = await login(app, user());
    const offline = async () => (await agent.get('/api/assist/config')).body.offline;
    expect(await offline()).toEqual({ enabled: false, port: null });
    process.env.OPA_OFFLINE_ENABLED = 'true';
    expect(await offline()).toEqual({ enabled: true, port: 4317 });
    process.env.OPA_OFFLINE_PORT = '80';
    expect(await offline()).toEqual({ enabled: false, port: null });
  });

  test('the phone surface: check, then a plain reply; a name still in the clear is refused', async () => {
    const agent = await login(buildApp(), user());
    // The app adds this envelope to every AI call; Assist must ignore it.
    const envelope = { purpose: 'assist_chat', requestId: 'r', client: { app: 'opa-ios', version: '1', environment: 'local' }, surface: 'mobile' };
    const checked = await agent.post('/api/assist/check').send({ ...envelope, text: 'Reword: Aiden did well.' });
    expect(checked.body.text).toBe('Reword: [CLIENT_1] did well.');
    const r = await agent.post('/api/assist/chat').send({ ...envelope, message: checked.body.text, known: checked.body.known, hiddenCount: 1 });
    expect(r.body).toMatchObject({ status: 'ok', conversationId: CONV.id });
    expect(typeof r.body.answer).toBe('string');
    expect(r.body.document).toBeUndefined();
    expect((await agent.post('/api/assist/chat').send({ ...envelope, message: 'Reword: Aiden did well.' })).status).toBe(422);
  });

  test('the phone surface refuses signed-out and read-only callers', async () => {
    const app = buildApp();
    expect((await request(app).post('/api/assist/chat').send({ surface: 'mobile', message: 'hi' })).status).toBe(401);
    const agent = await login(app, user({ role: 'read_only' }));
    expect((await agent.post('/api/assist/chat').send({ surface: 'mobile', message: 'hi' })).status).toBe(403);
    expect((await agent.post('/api/assist/check').send({ surface: 'mobile', text: 'hi' })).status).toBe(403);
  });
});

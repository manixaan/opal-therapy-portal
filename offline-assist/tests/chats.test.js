'use strict';

/** Saved chats: PIN, encryption, merging, locking, wiping. Synthetic words only. */

require('../../local-ai-bench/lib/egress-guard').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { Vault, pinProblem } = require('../lib/vault');
const { Chats } = require('../lib/chats');
const { portalCall } = require('../lib/portal-call');
const { Service } = require('../lib/service');
const { Permission } = require('../lib/permission');
const { Outbox } = require('../lib/outbox');
const { Assistant } = require('../lib/assistant');
const { removeCopies } = require('../install');
const { LocalRuntime } = require('../../local-ai-bench/lib/runtime');
const { startMock, ENTRY } = require('../../local-ai-bench/lib/mock-ollama');

const DAY = 86400000; const MIN = 60000;
const PIN = '748291';
const FAST = { N: 1024, r: 8, p: 1 };
const CHAT = '11111111-1111-4111-8111-111111111111'; const CLIENT_CHAT = '22222222-2222-4222-8222-222222222222';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'opa-chats-'));
const fakeKeychain = () => { const m = new Map(); return { m, set: async (k, v) => { m.set(k, v); }, get: async (k) => { if (!m.has(k)) throw new Error('none'); return m.get(k); }, remove: async (k) => { m.delete(k); } }; };
const everything = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'latin1')).join('\n');

// ── The whole helper, a scripted portal and the mock model ──────────────────
async function rig(fn) {
  const mock = await startMock({ reply: 'Reworded marmalade.' });
  const dir = tmp(); const root = path.join(dir, 'chats'); const keychain = fakeKeychain();
  const t = { now: Date.parse('2026-12-28T00:00:00Z'), reading: 'up', alarms: [], logs: [], calls: [] };
  const iso = (ms) => new Date(ms).toISOString();
  const portal = t.portal = { standing: 'active', down: false, results: [], owner: 'u1', name: 'Ann Demo', clientsUnavailable: false,
    chats: [
      { id: CHAT, offlineId: null, title: 'Goal wording', clientRef: null, client: null, names: {}, updatedAt: iso(t.now - DAY), expiresAt: iso(t.now + 20 * DAY), messages: [{ role: 'user', text: 'First tangerine', at: iso(t.now - DAY), offline: false }, { role: 'assistant', text: 'First answer', at: iso(t.now - DAY), offline: false }] },
      { id: CLIENT_CHAT, offlineId: null, title: 'About [CLIENT_1]', clientRef: 'splose:patient:1', client: 'Aiden Synthetic', names: { CLIENT_1: 'Aiden Synthetic' }, updatedAt: iso(t.now - 2 * DAY), expiresAt: iso(t.now + 20 * DAY), messages: [{ role: 'user', text: '[CLIENT_1] and [STAFF_1]', at: iso(t.now - 2 * DAY), offline: false }, { role: 'assistant', text: 'Noted.', at: iso(t.now - 2 * DAY), offline: false }] },
    ],
    // As the real one: a saved turn joins its chat, with names hidden.
    async answer(route, { token, body }) {
      t.calls.push({ route, token, body });
      if (portal.hold) await portal.hold;
      if (portal.down) return { ok: false };
      const say = (extra) => ({ ok: true, json: { service: 'opal-portal', standing: portal.standing, ...extra } });
      if (route === 'standing' || portal.standing !== 'active') return say();
      if (route === 'copy') return say({ owner: portal.owner, name: portal.name, chats: JSON.parse(JSON.stringify(portal.clientsUnavailable ? portal.chats.filter((c) => !c.clientRef) : portal.chats)), existing: portal.chats.map((c) => c.id), clientsUnavailable: portal.clientsUnavailable });
      const next = portal.results.shift();
      if (next && !body.reviewed) return say(next);
      let c = portal.chats.find((x) => x.id === body.chatId || x.offlineId === body.chatId);
      if (!c) { c = { id: crypto.randomUUID(), offlineId: body.chatId, title: body.text, clientRef: null, client: null, names: {}, updatedAt: body.at, expiresAt: iso(t.now + 30 * DAY), messages: [] }; portal.chats.push(c); }
      const hide = (s) => s.replaceAll('Priyanka', '[STAFF_101]');
      c.messages.push({ role: 'user', text: hide(body.text), at: body.at, offline: true }, { role: 'assistant', text: hide(body.answer), at: body.at, offline: true });
      return say({ result: 'saved', chatId: c.id, names: { STAFF_101: 'Priyanka' } });
    } };
  const make = () => new Chats({ root, keychain, call: (r, o) => portal.answer(r, o || {}), portalUrl: 'https://portal.example', notify: (a) => t.alarms.push(a), log: (l) => t.logs.push(l), now: () => t.now, scrypt: FAST });
  const service = new Service({
    prober: { check: async () => ({ reading: t.reading, policy: t.reading === 'up' ? true : undefined }), stop() {} },
    permission: new Permission(path.join(dir, 'permission.json')), outbox: new Outbox(path.join(dir, 'outbox')), chats: make(), portalUrl: 'https://portal.example', openTab() {},
    assistant: new Assistant({ runtime: new LocalRuntime({ port: mock.port }), entry: ENTRY, ollamaHome: mock.home, readMemory: async () => ({ pressure: 1, freePercent: 70 }), watchMs: 20 }),
    notify: (a) => t.alarms.push(a), log: (l) => t.logs.push(l), port: 0, now: () => t.now,
  });
  service.loop = () => {};
  await service.start();
  const base = `http://127.0.0.1:${service.port}`;
  let session = '';
  const raw = (route, { method = 'POST', headers = {}, body = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request(base + route, { method, agent: false, headers: { origin: base, 'content-type': 'application/json', 'x-opa-session': session, ...headers } }, (res) => {
      let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch { /* a page */ } resolve({ status: res.statusCode, body: j, raw: s }); });
    });
    req.on('error', reject); req.end(method === 'GET' ? undefined : JSON.stringify(body));
  });
  const call = (name, body) => raw(`/api/vault/${name}`, { body });
  const tick = async (reading, times = 3) => { t.reading = reading; for (let i = 0; i < times; i += 1) { t.now += 3000; await service.tick(); await service.chatsDone; } };
  const setUp = async (pin = PIN) => {
    await tick('up');
    const q = new URLSearchParams(new URL((await call('begin', { state: 's1' })).body.next).hash.slice(1));
    const r = await call('create', { id: q.get('id'), pin });
    if (r.status === 200) session = r.body.session;
    return { q, r, id: q.get('id') };
  };
  const unlock = async (id, pin = PIN) => { const r = await call('unlock', { id, pin }); if (r.status === 200) session = r.body.session; return r; };
  const ask = (text, chatId = CHAT, task = 'ask') => call('ask', { chatId, text, task });
  const view = async () => (await call('chats')).body;
  const restart = () => { service.chats = make(); };
  try { await fn({ t, dir, root, keychain, mock, service, raw, call, tick, setUp, unlock, ask, view, restart, portal, get session() { return session; } }); } finally {
    await service.stop(); await mock.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a full outage: read, carry on, begin a new chat, then all of it joins the portal once', () => rig(async ({ t, setUp, tick, ask, view, mock, portal }) => {
  await setUp();
  assert.deepEqual((await view()).chats.map((c) => [c.title, c.client]), [['Goal wording', null], ['About Aiden Synthetic', 'Aiden Synthetic']]);
  assert.equal((await ask('Too early')).body.reason, 'online', 'the AI here is for outages only');
  await tick('down');
  const r = await ask('Now with Priyanka');
  assert.deepEqual([r.status, r.body.answer, r.body.saved, r.body.remembered], [200, 'Reworded marmalade.', true, 1]);
  const sentToModel = mock.state.requests.filter((x) => x.url === '/api/chat' && x.body.messages.length).at(-1).body.messages.map((m) => m.content);
  assert.deepEqual(sentToModel.slice(1), ['First tangerine', 'First answer', 'Now with Priyanka'], 'the model has the earlier part of the chat');
  const fresh = crypto.randomUUID();
  await ask('A new subject', fresh); await ask('More of it', fresh);
  let v = await view();
  assert.equal(v.waiting, 3);
  assert.equal(v.chats.find((c) => c.id === fresh).messages.length, 4);
  assert.equal(t.calls.filter((c) => c.route === 'additions').length, 0, 'nothing sent while offline');

  await tick('up'); await tick('up');
  assert.equal(t.calls.filter((c) => c.route === 'additions').length, 3, 'each sent once');
  v = await view();
  assert.equal(v.waiting, 0);
  const goal = v.chats.find((c) => c.id === CHAT);
  assert.deepEqual(goal.messages.map((m) => m.text), ['First tangerine', 'First answer', 'Now with Priyanka', 'Reworded marmalade.'], 'names are put back, nothing twice');
  assert.equal(v.chats.find((c) => c.alias === fresh).messages.length, 4, 'the page can still find a chat it began');
  assert.equal(portal.chats.length, 3);
}));

test('on disk there is no name, no text, no PIN and no portal secret', () => rig(async ({ t, dir, setUp, tick, ask, call, service }) => {
  await setUp(); await tick('down');
  await ask('Secret kumquat for Priyanka'); await call('draft', { text: 'Half a kumquat', task: 'ask', chatId: CHAT });
  const token = t.calls.find((c) => c.route === 'copy').token;
  assert.match(token, /^[0-9a-f-]{36}\.[\w-]{43}$/);
  for (const words of [everything(dir), JSON.stringify(t.logs), JSON.stringify(t.alarms)]) {
    for (const w of ['tangerine', 'marmalade', 'kumquat', 'Aiden', 'Priyanka', 'Goal wording', PIN, token.split('.')[1]]) assert.ok(!words.includes(w), w);
  }
  assert.ok(service.chats.any);
}));

test('the PIN: right, wrong, counted before it is tried, waits, then the copy is deleted', () => rig(async ({ t, root, keychain, setUp, unlock, call, restart, tick }) => {
  const { id } = await setUp(); await call('lock'); await tick('down');
  assert.equal((await call('chats')).status, 401);
  assert.deepEqual((({ status, body }) => [status, body.reason, body.left])(await unlock(id, '111222')), [403, 'wrong_pin', 9]);
  assert.equal((await unlock(id)).status, 200);
  await call('lock');
  // All at once gains nothing: each one counts.
  const many = await Promise.all(Array.from({ length: 6 }, () => unlock(id, '999888')));
  assert.equal(many.filter((r) => r.body.reason === 'wrong_pin').length, 5);
  assert.equal(many.at(-1).body.reason, 'wait');
  assert.equal((await unlock(id)).body.reason, 'wait', 'even the right PIN has to wait');
  restart();
  assert.equal((await unlock(id)).body.reason, 'wait', 'restarting does not reset it');
  for (let i = 6; i <= 10; i += 1) { t.now += 31 * MIN; assert.equal((await unlock(id, '999888')).body.reason, i === 10 ? 'too_many' : 'wrong_pin'); }
  assert.deepEqual([fs.existsSync(path.join(root, id)), keychain.m.size], [false, 0]);
  assert.equal((await unlock(id)).body.reason, 'no_copy');
}));

test('a stolen disk: the right PIN without this Mac\'s Keychain opens nothing, and is not counted', () => rig(async ({ root, keychain, setUp, unlock, call }) => {
  const { id } = await setUp(); await call('lock');
  const secret = keychain.m.get(id);
  keychain.m.delete(id);
  assert.equal((await unlock(id)).body.reason, 'keychain_unavailable');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, id, 'meta.json'))).tries, 0);
  keychain.m.set(id, 'ab'.repeat(32));
  assert.equal((await unlock(id)).body.reason, 'wrong_pin');
  keychain.m.set(id, secret);
  assert.equal((await unlock(id)).status, 200);
}));

test('locks after five quiet minutes, and a page merely looking does not keep it open', () => rig(async ({ t, setUp, call, tick, ask }) => {
  await setUp(); await tick('down');
  t.now += 4 * MIN; assert.equal((await call('touch')).status, 200);
  t.now += 4 * MIN; assert.equal((await call('chats', { quiet: true })).status, 200);
  t.now += 2 * MIN; assert.equal((await call('chats', { quiet: true })).status, 401);
  assert.equal((await ask('Hello')).status, 401);
}));

test('an answer being written when it locks is still saved', () => rig(async ({ setUp, call, tick, ask, unlock, view, mock }) => {
  const { id } = await setUp(); await tick('down');
  mock.state.fault = null;
  const chat = LocalRuntime.prototype.chat; let release;
  LocalRuntime.prototype.chat = async function slow(o) { await new Promise((r) => { release = r; }); return chat.call(this, o); };
  try {
    const pending = ask('Slow one');
    while (!release) await new Promise((r) => { setTimeout(r, 5); });
    await call('lock'); release();
    assert.equal((await pending).body.saved, true);
  } finally { LocalRuntime.prototype.chat = chat; }
  await unlock(id);
  assert.equal((await view()).waiting, 1);
}));

test('other web pages, and other people on this Mac, are refused', () => rig(async (r) => {
  await r.setUp();
  assert.equal((await r.raw('/api/vault/chats', { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await r.raw('/api/vault/chats', { headers: { host: 'evil.example' } })).status, 403);
  for (const s of ['', 'x', 'A'.repeat(43)]) assert.equal((await r.raw('/api/vault/chats', { headers: { 'x-opa-session': s } })).status, 401);
  const status = await r.raw('/api/vault/status', { method: 'GET' });
  assert.ok(!/tangerine|Goal|Aiden/.test(status.raw));
  assert.ok(!status.raw.includes(r.session));
}));

test('linking: only the hash leaves through the browser; weak PINs, old and reused links refused', () => rig(async ({ t, setUp, call, tick }) => {
  await tick('up');
  const next = (await call('begin', { state: 'code' })).body.next;
  const q = new URLSearchParams(new URL(next).hash.slice(1));
  assert.ok(next.startsWith('https://portal.example/opa-offline-link.html#'));
  assert.deepEqual([...q.keys()].sort(), ['hash', 'id', 'label', 'state']);
  const id = q.get('id');
  for (const [pin, reason] of [['12345', 'pin_length'], ['123456', 'pin_easy'], ['111111', 'pin_easy'], ['987654', 'pin_easy'], [undefined, 'pin_length']]) assert.equal((await call('create', { id, pin })).body.reason, reason);
  assert.equal((await call('create', { id: CHAT, pin: PIN })).body.reason, 'link_expired');
  assert.equal((await call('create', { id, pin: PIN })).status, 200);
  const token = t.calls.find((c) => c.route === 'copy').token;
  assert.equal(crypto.createHash('sha256').update(token.split('.')[1]).digest('hex'), q.get('hash'));
  assert.ok(!next.includes(token.split('.')[1]));
  assert.equal((await call('create', { id, pin: PIN })).body.reason, 'link_expired', 'good for one use');
  await tick('down');
  assert.equal((await call('begin', { state: 'x' })).body.reason, 'not_online');
  assert.ok((await setUp()).r.status === 200);
}));

test('unlinked or suspended: deleted at the next contact, locked or not, even after a restart', async () => {
  for (const act of ['open', 'locked', 'restarted']) {
    await rig(async ({ t, root, keychain, setUp, call, tick, restart, raw, portal }) => {
      const { id } = await setUp();
      if (act !== 'open') await call('lock');
      if (act === 'restarted') restart();
      portal.standing = 'ended'; t.now += 6 * MIN;
      await tick('up', 1);
      assert.deepEqual([fs.existsSync(path.join(root, id)), keychain.m.size], [false, 0], act);
      const s = (await raw('/api/vault/status', { method: 'GET' })).body;
      assert.deepEqual([s.people, s.open, s.removed.reason], [[], null, 'ended']);
      if (act === 'restarted') assert.deepEqual(t.calls.at(-1), { route: 'standing', token: undefined, body: { id } });
    });
  }
});

test('an error, or no answer, never deletes anything', () => rig(async ({ t, root, setUp, tick, portal }) => {
  const { id } = await setUp();
  portal.down = true; t.now += 6 * MIN; await tick('up');
  portal.down = false; portal.standing = undefined; t.now += 6 * MIN; await tick('up');
  assert.ok(fs.existsSync(path.join(root, id, 'copy')));
}));

test('paused by the practice: kept, closed, and opens again afterwards', () => rig(async ({ t, setUp, tick, unlock, portal }) => {
  const { id } = await setUp();
  portal.standing = 'paused'; t.now += 6 * MIN; await tick('up', 1);
  assert.equal((await unlock(id)).body.reason, 'paused');
  portal.standing = 'active'; t.now += 6 * MIN; await tick('up', 1);
  assert.equal((await unlock(id)).status, 200);
}));

test('seven days without the portal: warned, then deleted; a clock put back opens nothing', () => rig(async ({ t, root, setUp, tick, ask, unlock, call }) => {
  const { id } = await setUp(); await tick('down'); await ask('Unsent'); await call('lock');
  t.now -= 3 * DAY; assert.equal((await unlock(id)).body.reason, 'clock_changed'); t.now += 3 * DAY;
  t.now += 5.5 * DAY; await tick('down', 1);
  assert.match(t.alarms.at(-1).title, /soon/);
  assert.equal((await unlock(id)).status, 200); await call('lock');
  t.now += 2 * DAY; await tick('down');
  assert.equal(fs.existsSync(path.join(root, id)), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'removed.json'))).unsent, 1);
}));

test('a possible name waits for an answer, and the answer goes with it', () => rig(async ({ t, setUp, tick, ask, view, call, portal }) => {
  await setUp(); await tick('down'); await ask('Bronwyn rang');
  portal.results = [{ result: 'review', words: [{ word: 'Bronwyn' }], preview: ['Bronwyn rang', 'ok'] }];
  await tick('up');
  t.now += 4 * MIN; await call('touch'); t.now += 2 * MIN; await tick('up', 1);
  assert.equal(t.calls.filter((c) => c.route === 'additions').length, 1, 'not asked again and again');
  const { attention } = await view();
  assert.deepEqual([attention.length, attention[0].kind, attention[0].words[0].word], [1, 'review', 'Bronwyn']);
  await call('decide', { turn: attention[0].turn, hide: ['Bronwyn'] });
  await tick('up', 1);
  assert.deepEqual((({ confirmedNames, reviewed }) => ({ confirmedNames, reviewed }))(t.calls.filter((c) => c.route === 'additions').at(-1).body), { confirmedNames: ['Bronwyn'], reviewed: true });
  assert.deepEqual([(await view()).waiting, (await view()).attention], [0, []]);
}));

test('refused by the portal: kept until the person deletes it', () => rig(async ({ setUp, tick, ask, view, call, portal }) => {
  await setUp(); await tick('down'); await ask('Odd one');
  portal.results = [{ result: 'refused' }]; await tick('up'); await tick('up');
  const { attention } = await view();
  assert.equal(attention[0].kind, 'refused');
  assert.equal((await call('discard', { turn: attention[0].turn })).status, 200);
  assert.equal((await view()).waiting, 0);
}));

test('locked when the connection returns: told once, nothing lost, sent on opening', () => rig(async ({ t, setUp, tick, ask, view, call, unlock, restart }) => {
  const { id } = await setUp(); await tick('down'); await ask('Later please'); await call('lock');
  restart();
  await tick('up');
  assert.equal(t.alarms.filter((a) => /ready to send/.test(a.title)).length, 1);
  assert.equal(t.calls.filter((c) => c.route === 'additions').length, 0);
  await unlock(id); await tick('up', 1);
  assert.equal((await view()).waiting, 0);
}));

test('sent, but the Mac locks before the new copy arrives: no duplicate, names kept', () => rig(async ({ setUp, tick, ask, view, unlock, call, service, portal }) => {
  const { id } = await setUp(); await tick('down'); await ask('With Priyanka');
  const answer = portal.answer;
  portal.answer = async (r, o) => { const x = await answer(r, o); if (r === 'additions') service.chats.lock(); return x; };
  await tick('up');
  portal.answer = answer;
  await unlock(id);
  assert.deepEqual((await view()).chats.find((c) => c.id === CHAT).messages.map((m) => m.text), ['First tangerine', 'First answer', 'With Priyanka', 'Reworded marmalade.']);
  assert.equal((await call('chats')).body.waiting, 0);
}));

test('client list unavailable: client chats stay, unless since deleted; expired chats go', () => rig(async ({ t, setUp, tick, view, call, portal }) => {
  await setUp();
  const refresh = async () => { t.now += 4 * MIN; await call('touch'); t.now += 2 * MIN; await call('touch'); await tick('up', 1); };
  portal.clientsUnavailable = true; await refresh();
  assert.ok((await view()).chats.some((c) => c.id === CLIENT_CHAT));
  portal.chats = portal.chats.filter((c) => c.id !== CLIENT_CHAT); await refresh();
  assert.deepEqual((await view()).chats.map((c) => c.id), [CHAT]);
  await tick('down');
  portal.chats[0].expiresAt = new Date(t.now + MIN).toISOString();
  await tick('up'); await tick('down'); t.now += 2 * MIN; await call('touch');
  assert.deepEqual((await view()).chats, []);
}));

test('two people on one Mac: separate PINs, one open at a time; setting up again never drops unsent work', () => rig(async ({ t, setUp, unlock, call, tick, ask, view, portal, service }) => {
  const a = await setUp();
  Object.assign(portal, { owner: 'u2', name: 'Ben Demo' });
  const b = await setUp('582913');
  assert.equal(b.r.status, 200);
  assert.equal(service.chats.vaults.get(a.id).isOpen, false);
  assert.equal((await unlock(a.id, '582913')).body.reason, 'wrong_pin');
  await unlock(b.id, '582913'); await tick('down'); assert.equal((await ask('Ben only')).body.saved, true);
  await unlock(a.id); assert.equal((await view()).waiting, 0);
  await call('lock'); portal.down = true; await tick('up'); portal.down = false;
  const again = await setUp('582914');
  assert.equal(again.r.body.reason, 'already_here');
  assert.ok(t.calls.length);
}));

test('one message the portal cannot take does not hold up the rest, or the copy', () => rig(async ({ t, root, setUp, tick, ask, view, portal }) => {
  const { id } = await setUp(); await tick('down'); await ask('Bad one'); t.now += 1000; await ask('Good one');
  const answer = portal.answer; let copies = 0;
  portal.answer = async (r, o) => { if (r === 'copy') copies += 1; return r === 'additions' && o.body.text === 'Bad one' ? { ok: false, status: 500 } : answer(r, o); };
  await tick('up');
  const v = await view();
  assert.deepEqual([v.waiting, v.attention[0].kind, copies > 0], [1, 'later', true]);
  for (let d = 0; d < 9; d += 1) { t.now += DAY; await tick('up', 1); }
  assert.ok(fs.existsSync(path.join(root, id)), 'nine days of contact is not seven days without');
}));

test('paused for longer than a week, a clock jump, or a lid closed for a week: asks before deleting', () => rig(async ({ t, root, setUp, tick, unlock, call, portal, service }) => {
  const { id } = await setUp(); await call('lock');
  portal.standing = 'paused'; for (let d = 0; d < 9; d += 1) { t.now += DAY; await tick('up', 1); }
  portal.standing = 'active'; t.now += 6 * MIN; await tick('up', 1);
  assert.equal((await unlock(id)).status, 200); await call('lock');
  t.now += 8 * DAY; await tick('up', 1);
  assert.equal((await unlock(id)).status, 200, 'the portal said it may stay'); await call('lock');
  t.now += 8 * DAY; service.chats.online = false; service.chats.offline = false;
  assert.equal((await unlock(id)).body.reason, 'unknown_connection', 'not sure yet, so neither opened nor deleted');
  await tick('down');
  assert.equal(fs.existsSync(path.join(root, id)), false);
}));

test('paused while the PIN was being checked: stays shut', () => rig(async ({ setUp, call, service }) => {
  const { id } = await setUp(); await call('lock');
  const v = service.chats.vaults.get(id); const kek = v.kek;
  v.kek = async function slow(...a) { const k = await kek.apply(this, a); this.contact(true); return k; };
  assert.equal((await call('unlock', { id, pin: PIN })).body.reason, 'paused');
  assert.equal(v.isOpen, false);
}));

test('the reply to a send is lost: the words stay readable here', () => rig(async ({ setUp, tick, ask, view, portal }) => {
  await setUp(); await tick('down'); await ask('Priyanka rang');
  const answer = portal.answer; let done = null;
  portal.answer = async (r, o) => {
    if (r !== 'additions') return answer(r, o);
    if (!done) { done = await answer(r, o); return { ok: false }; }
    return { ok: true, json: { service: 'opal-portal', standing: 'active', result: 'saved', repeat: true, chatId: done.json.chatId } };
  };
  await tick('up'); await tick('down'); await tick('up');
  const v = await view();
  assert.equal(v.waiting, 0);
  assert.deepEqual(v.chats.find((c) => c.id === CHAT).messages.slice(2).map((m) => m.text), ['Priyanka rang', 'Reworded marmalade.']);
}));

test('client list lost between sending and copying: the message and its names stay', () => rig(async ({ t, setUp, tick, ask, view, call, portal }) => {
  await setUp(); await tick('down'); await ask('Priyanka again', CLIENT_CHAT);
  portal.clientsUnavailable = true; await tick('up');
  const texts = async () => (await view()).chats.find((c) => c.id === CLIENT_CHAT).messages.slice(2).map((m) => m.text);
  assert.deepEqual(await texts(), ['Priyanka again', 'Reworded marmalade.']);
  portal.clientsUnavailable = false; t.now += 4 * MIN; await call('touch'); t.now += 2 * MIN; await tick('up', 1);
  assert.deepEqual(await texts(), ['Priyanka again', 'Reworded marmalade.']);
}));

test('damage and tampering are noticed; files cannot be swapped; a crash mid-write loses nothing', async () => {
  const root = tmp(); const keychain = fakeKeychain(); const id = crypto.randomUUID();
  const v = await Vault.create({ root, id, name: 'A', token: 't', pin: PIN, keychain, scrypt: FAST });
  v.write('copy', { a: 1 }); v.write('names', { b: 2 });
  const file = (n) => path.join(root, id, n);
  fs.copyFileSync(file('names'), file('copy'));
  assert.throws(() => v.read('copy'), { reason: 'copy_damaged' });
  const bytes = fs.readFileSync(file('names')); bytes[bytes.length - 1] ^= 1; fs.writeFileSync(file('names'), bytes);
  assert.throws(() => v.read('names'), { reason: 'copy_damaged' });
  v.addTurn({ id: crypto.randomUUID(), at: '1', x: 1 });
  fs.writeFileSync(path.join(root, id, 'turns', crypto.randomUUID()), 'rubbish');
  fs.writeFileSync(path.join(root, id, 'turns', `${crypto.randomUUID()}.tmp`), 'half');
  assert.equal(v.turns().length, 1);
  v.lock();
  assert.throws(() => v.read('copy'), { reason: 'locked' });
  assert.equal(fs.statSync(file('meta.json')).mode & 0o077, 0);
  fs.rmSync(root, { recursive: true });
});

test('installer: will not delete a copy with unsent work unless told to', async () => {
  const home = tmp(); const keychain = fakeKeychain(); const id = crypto.randomUUID();
  const v = await Vault.create({ root: path.join(home, 'chats'), id, name: 'A', token: 't', pin: PIN, keychain, scrypt: FAST });
  v.addTurn({ id: crypto.randomUUID(), at: '1' });
  await assert.rejects(removeCopies(home, { keychain }), /not yet sent/);
  assert.ok(fs.existsSync(v.dir));
  await removeCopies(home, { keychain, force: true });
  assert.deepEqual([fs.existsSync(v.dir), keychain.m.size], [false, 0]);
  fs.rmSync(home, { recursive: true });
});

test('the carrier reaches three addresses at one portal and believes only the portal', async () => {
  let reply = [200, { service: 'opal-portal', standing: 'active' }]; const seen = [];
  const portal = http.createServer((req, res) => { seen.push([req.url, req.headers.authorization]); req.resume(); req.on('end', () => { res.writeHead(reply[0], reply[2]); res.end(typeof reply[1] === 'string' ? reply[1] : JSON.stringify(reply[1])); }); });
  await new Promise((r) => { portal.listen(0, '127.0.0.1', r); });
  const call = portalCall(`http://127.0.0.1:${portal.address().port}`);
  assert.equal((await call('copy', { token: 'tok' })).json.standing, 'active');
  assert.deepEqual(seen, [['/api/assist-offline/copy', 'Bearer tok']]);
  assert.equal((await call('../auth/me')).ok, false);
  assert.equal(seen.length, 1);
  for (const r of [[200, { standing: 'ended' }], [200, '<html>Sign in to Wi-Fi'], [401, { service: 'opal-portal', standing: 'ended' }], [302, '', { location: '/elsewhere' }]]) { reply = r; assert.equal((await call('copy')).ok, false); }
  portal.closeAllConnections(); await new Promise((r) => { portal.close(r); });
  assert.equal((await call('copy')).ok, false);
});

test('PIN rules', () => {
  for (const p of ['748291', 'correct horse', '112233x']) assert.equal(pinProblem(p), null);
});

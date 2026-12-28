'use strict';

require('../../local-ai-bench/lib/egress-guard').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Connectivity } = require('../lib/connectivity');
const { Permission } = require('../lib/permission');
const { Prober, hasLink } = require('../lib/probe');
const { memoryProblem } = require('../lib/resources');
const { Assistant } = require('../lib/assistant');
const { Service } = require('../lib/service');
const { readConfig, plist } = require('../opa-offline');
const { LocalRuntime } = require('../../local-ai-bench/lib/runtime');
const { startMock, ENTRY } = require('../../local-ai-bench/lib/mock-ollama');

const DAY = 86400000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'opa-offline-'));

// ── Deciding ────────────────────────────────────────────────────────────────

function play(readings, stepMs = 3000) {
  const c = new Connectivity();
  readings.forEach((r, i) => c.observe(r, i * stepMs));
  return c.state;
}
const n = (x, k) => Array(k).fill(x);

test('a brief drop does not switch; a sustained one does', () => {
  assert.equal(play(['up', 'down', 'down', 'up', 'down', 'down', 'up']), 'online');
  assert.equal(play(['up', ...n('down', 3)]), 'offline');
  assert.equal(play(['up', 'no_link']), 'offline');
});

test('coming back needs three good readings in a row', () => {
  assert.equal(play(['up', ...n('down', 3), 'up', 'up', 'down', 'up', 'up']), 'offline');
  assert.equal(play(['up', ...n('down', 3), ...n('up', 3)]), 'online');
});

test('not being able to check is never treated as offline', () => {
  assert.equal(play(n('unknown', 10)), 'unknown');
  assert.equal(play(['up', ...n('unknown', 4)]), 'online');
  assert.equal(play(['up', 'down', 'unknown', 'down', 'unknown', 'down']), 'online');
});

test('readings from before the lid closed do not count', () => {
  const c = new Connectivity();
  c.observe('up', 0); c.observe('down', 3000); c.observe('down', 6000);
  assert.equal(c.observe('down', 3600000), null);
  assert.equal(c.state, 'online');
});

test('a link-local address is not a connection', () => {
  const a = (address, internal = false) => ({ address, internal });
  assert.equal(hasLink({ lo0: [a('127.0.0.1', true)], awdl0: [a('fe80::1')], en0: [a('169.254.3.4')] }), false);
  assert.equal(hasLink({ en0: [a('192.168.1.20')] }), true);
});

// ── Permission ──────────────────────────────────────────────────────────────

test('permission: never asked, granted, expired, clock moved, withdrawn, damaged', () => {
  const dir = tmp();
  const file = path.join(dir, 'sub', 'permission.json');
  const p = new Permission(file);
  assert.equal(p.problem(0), 'never_authorised');
  p.record(true, 10 * DAY);
  assert.equal(new Permission(file).problem(16 * DAY), null, 'survives a restart');
  assert.equal(p.problem(17.1 * DAY), 'authorisation_expired');
  assert.equal(p.problem(9 * DAY), 'authorisation_expired');
  p.record(false, 10 * DAY + 1);
  assert.equal(new Permission(file).problem(10 * DAY + 2), 'switched_off_by_practice', 'a "no" is saved at once');
  fs.writeFileSync(file, '{oops');
  assert.equal(new Permission(file).problem(10 * DAY), 'never_authorised');
  fs.rmSync(dir, { recursive: true });
});

test('memory: tight or unreadable means no', () => {
  const L = { loading: true };
  assert.equal(memoryProblem({ pressure: 1, freePercent: 60 }, L), null);
  assert.equal(memoryProblem({ pressure: 1, freePercent: 20 }, L), 'memory_busy');
  assert.equal(memoryProblem({ pressure: 1, freePercent: 20 }, { loading: false }), null);
  for (const pressure of [0, 2, 4, null]) assert.equal(memoryProblem({ pressure, freePercent: 90 }, L), 'memory_busy');
  assert.equal(memoryProblem({ pressure: 1, freePercent: null }, L), 'memory_busy');
});

// ── The probe, against a real local server ──────────────────────────────────

test('probe: any answer is "up", silence is "down", and it recovers from a crash', async () => {
  let reply = [200, { service: 'opal-portal', offlineAssist: true }];
  const seen = [];
  const portal = http.createServer((req, res) => { seen.push(`${req.method} ${req.url}`); res.writeHead(reply[0]); res.end(JSON.stringify(reply[1])); });
  await new Promise((r) => { portal.listen(0, '127.0.0.1', r); });
  const prober = new Prober(`http://127.0.0.1:${portal.address().port}`);
  assert.deepEqual(await prober.check(), { reading: 'up', policy: true });
  reply = [503, { error: 'x' }];
  assert.deepEqual(await prober.check(), { reading: 'up', policy: undefined }, 'a broken portal is still a working link');
  reply = [200, { service: 'someone-else', offlineAssist: true }];
  assert.equal((await prober.check()).policy, undefined);
  const dying = prober.check();
  prober.child.kill('SIGKILL');
  assert.equal((await dying).reading, 'unknown');
  assert.equal((await prober.check()).reading, 'up');
  portal.closeAllConnections();
  await new Promise((r) => { portal.close(r); });
  assert.equal((await prober.check()).reading, 'down');
  prober.stop();
  assert.deepEqual([...new Set(seen)], ['GET /api/opa/offline-policy']);
});

// ── The whole service, with a scripted connection and the mock model ────────

async function rig(fn, { memory = { pressure: 1, freePercent: 70 } } = {}) {
  const mock = await startMock({ reply: 'Reworded text.' });
  const dir = tmp();
  const t = { now: 100 * DAY, reading: 'up', policy: true, memory, alarms: [], logs: [] };
  const assistant = new Assistant({
    runtime: new LocalRuntime({ port: mock.port }), entry: ENTRY, ollamaHome: mock.home,
    readMemory: async () => t.memory, watchMs: 20,
  });
  const service = new Service({
    prober: { check: async () => ({ reading: t.reading, policy: t.reading === 'up' ? t.policy : undefined }), stop() {} },
    permission: new Permission(path.join(dir, 'permission.json')),
    assistant, notify: (a) => t.alarms.push(a), log: (l) => t.logs.push(l), port: 0, now: () => t.now,
  });
  service.loop = () => {}; // ticks are driven by hand
  await service.start();
  const base = `http://127.0.0.1:${service.port}`;
  const tick = async (reading, times = 3) => { t.reading = reading; for (let i = 0; i < times; i += 1) { t.now += 3000; await service.tick(); } };
  const call = (route, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request(`${base}${route}`, { method, agent: false, headers }, (res) => {
      let raw = ''; res.on('data', (d) => { raw += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw, get body() { return JSON.parse(raw); } }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const ask = (body, headers = {}) => call('/api/ask', { method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const chats = () => mock.state.requests.filter((r) => r.url === '/api/chat' && r.body.messages.length);
  try { await fn({ t, mock, service, tick, call, ask, chats, base }); } finally {
    await service.stop(); await mock.close(); fs.rmSync(dir, { recursive: true });
  }
}
const REPHRASE = { task: 'rephrase', text: 'Zorro done good' };

test('the full outage: closed, alarm, answers, alarm, closed and unloaded', () => rig(async ({ t, mock, tick, ask, chats, call }) => {
  await tick('up');
  assert.deepEqual([(await ask(REPHRASE)).status, chats().length], [409, 0], 'online: refused, model untouched');
  assert.equal((await call('/api/state')).body.readyForOutage, true);
  assert.equal(t.alarms.length, 0);

  await tick('down');
  assert.equal(t.alarms.length, 1);
  assert.match(t.alarms[0].body, /ready at http:\/\/127\.0\.0\.1:\d+/);
  assert.equal((await ask(REPHRASE)).body.result, 'Reworded text.');
  assert.equal(chats()[0].body.keep_alive, '2m');

  await tick('up');
  assert.equal(t.alarms.length, 2);
  assert.match(t.alarms[1].title, /back/);
  assert.equal(mock.state.requests.at(-1).body.keep_alive, 0, 'memory handed back');
  assert.equal((await ask(REPHRASE)).status, 409);
}));

test('an unstable connection raises no alarms', () => rig(async ({ t, tick }) => {
  await tick('up');
  for (let i = 0; i < 6; i += 1) { await tick('down', 2); await tick('up', 1); }
  assert.equal(t.alarms.length, 0);
}));

test('if the practice says no, it stays shut offline and stays silent', () => rig(async ({ t, tick, ask, chats }) => {
  t.policy = false;
  await tick('up'); await tick('down');
  const r = await ask(REPHRASE);
  assert.deepEqual([r.status, r.body.reason, chats().length, t.alarms.length], [503, 'switched_off_by_practice', 0, 0]);
}));

test('permission runs out during a long time offline', () => rig(async ({ t, tick, ask }) => {
  await tick('up'); await tick('down');
  assert.equal((await ask(REPHRASE)).status, 200);
  t.now += 8 * DAY;
  assert.equal((await ask(REPHRASE)).body.reason, 'authorisation_expired');
}));

test('a broken setup is reported while still online, once a day', () => rig(async ({ t, mock, tick }) => {
  mock.state.models = [];
  await tick('up', 5);
  assert.equal(t.alarms.length, 1);
  assert.match(t.alarms[0].title, /needs attention/);
  t.now += DAY; await tick('up', 2);
  assert.equal(t.alarms.length, 2);
}));

test('offline with a broken setup: the alarm does not promise help', () => rig(async ({ t, mock, tick }) => {
  await tick('up'); mock.state.models = []; await tick('down');
  assert.match(t.alarms.at(-1).body, /isn’t available/);
}));

test('memory tight before starting: model never loaded', () => rig(async ({ tick, ask, chats }) => {
  await tick('up'); await tick('down');
  const r = await ask(REPHRASE);
  assert.deepEqual([r.body.reason, chats().length], ['memory_busy', 0]);
}, { memory: { pressure: 2, freePercent: 10 } }));

test('memory becomes tight mid-answer: stopped, unloaded, usable again later', () => rig(async ({ t, mock, tick, ask }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const pending = ask(REPHRASE);
  await new Promise((r) => { setTimeout(r, 150); });
  assert.equal((await ask(REPHRASE)).body.reason, 'busy', 'one at a time');
  mock.state.fault = null;
  t.memory = { pressure: 4, freePercent: 5 };
  assert.equal((await pending).body.reason, 'memory_busy');
  assert.equal(mock.state.requests.at(-1).body.keep_alive, 0);
  t.memory = { pressure: 1, freePercent: 70 };
  assert.equal((await ask(REPHRASE)).status, 200);
}));

test('Stop works, and a connection that returns mid-answer does not cut it off', () => rig(async ({ mock, tick, ask, call, base }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const stopped = ask(REPHRASE);
  await new Promise((r) => { setTimeout(r, 100); });
  await call('/api/stop', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' } });
  assert.equal((await stopped).body.reason, 'stopped');

  let release;
  const { chat } = LocalRuntime.prototype;
  LocalRuntime.prototype.chat = async function slow(o) { await new Promise((r) => { release = r; }); return chat.call(this, o); };
  mock.state.fault = null;
  try {
    const pending = ask(REPHRASE);
    while (!release) await new Promise((r) => { setTimeout(r, 5); });
    await tick('up');
    release();
    assert.equal((await pending).status, 200);
    assert.equal(mock.state.requests.at(-1).body.keep_alive, 0, 'unloaded afterwards');
  } finally { LocalRuntime.prototype.chat = chat; }
}));

test('case note: structured result, and garbled output is refused', () => rig(async ({ mock, tick, ask, chats }) => {
  await tick('up'); await tick('down');
  mock.state.reply = JSON.stringify({ identify: 'a', sessionDetails: 'b', plan: [], warnings: ['c'] });
  const r = await ask({ task: 'case_note', text: 'saw Zorro', date: '01/02/2026' });
  assert.deepEqual(r.body.result, { identify: 'a', sessionDetails: 'b', plan: [], warnings: ['c'] });
  assert.match(chats()[0].body.messages[1].content, /Session date: 01\/02\/2026/);
  mock.state.reply = 'Sure! Here you go';
  assert.equal((await ask({ task: 'case_note', text: 'saw Zorro' })).body.reason, 'malformed_output');
}));

test('longest allowed input fits the model window for every task', () => rig(async ({ mock, tick, ask }) => {
  await tick('up'); await tick('down');
  const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'y'.repeat(1500) }));
  assert.equal((await ask({ task: 'ask', text: 'x'.repeat(4000), history })).status, 200);
  assert.equal((await ask({ task: 'rephrase', text: 'x'.repeat(4000) })).status, 200);
  mock.state.reply = JSON.stringify({ identify: 'a', sessionDetails: 'b', plan: [], warnings: [] });
  assert.equal((await ask({ task: 'case_note', text: 'x'.repeat(8000) })).status, 200);
  assert.equal((await ask({ task: 'case_note', text: 'x'.repeat(8001) })).body.reason, 'text_too_long');
}));

test('other websites cannot use it', () => rig(async ({ tick, ask, call, chats, base }) => {
  await tick('up'); await tick('down');
  assert.equal((await ask(REPHRASE, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await ask(REPHRASE, { origin: 'null' })).status, 403);
  assert.equal((await ask(REPHRASE, { host: 'evil.example' })).status, 403);
  assert.equal((await ask(REPHRASE, { 'content-type': 'text/plain' })).status, 403);
  assert.equal((await call('/api/state', { headers: { host: 'localhost' } })).status, 403);
  assert.equal((await call('/../lib/service.js')).status, 404);
  assert.equal(chats().length, 0);
  const page = await call('/');
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(page.headers['access-control-allow-origin'], undefined);
  assert.equal((await ask(REPHRASE, { origin: base })).status, 200);
}));

test('nothing typed or answered reaches the log or the disk', () => rig(async ({ t, mock, tick, ask, service }) => {
  await tick('up'); await tick('down');
  mock.state.reply = 'SECRETREPLY';
  await ask({ task: 'ask', text: 'SECRETQUESTION' });
  mock.state.fault = 'malformed';
  await ask({ task: 'ask', text: 'SECRETQUESTION' });
  await ask({ task: 'SECRETTASK', text: 'x' });
  assert.ok(t.logs.some((l) => l.event === 'answered') && t.logs.some((l) => l.event === 'failed'));
  assert.doesNotMatch(JSON.stringify([t.logs, t.alarms]), /SECRET/);
  const dir = path.dirname(service.permission.file);
  assert.deepEqual(fs.readdirSync(dir), ['permission.json']);
}));

// ── Boundaries ──────────────────────────────────────────────────────────────

test('config: https only, sensible port; the LaunchAgent file is valid XML', () => {
  const dir = tmp();
  const f = path.join(dir, 'A & B.json');
  const write = (o) => fs.writeFileSync(f, JSON.stringify(o));
  write({ portalUrl: 'http://portal.example', model: 'm' });
  assert.throws(() => readConfig(f), /https/);
  write({ portalUrl: 'https://portal.example/x', model: 'm', port: 80 });
  assert.throws(() => readConfig(f), /port/);
  write({ portalUrl: 'https://portal.example/x', model: 'm' });
  assert.deepEqual(readConfig(f), { portalUrl: 'https://portal.example', model: 'm', port: 4317 });
  const { DOMParser } = require('../../backend/node_modules/@xmldom/xmldom');
  const doc = new DOMParser({ onError: (level, m) => { throw new Error(m); } }).parseFromString(plist(f), 'text/xml');
  assert.ok([...doc.getElementsByTagName('string')].some((x) => x.textContent === f));
  fs.rmSync(dir, { recursive: true });
});

test('the process that holds clinical text loads no cloud, gateway or database code', () => {
  const script = `require(${JSON.stringify(path.join(__dirname, '..', 'opa-offline.js'))});
    let blocked = false; try { require('net').connect(443, '192.0.2.1'); } catch { blocked = true; }
    process.stdout.write(JSON.stringify({ blocked, files: Object.keys(require.cache) }));`;
  const { blocked, files } = JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.equal(blocked, true);
  assert.deepEqual(files.filter((f) => /backend\/(ai\/|database|server|opa-)|node_modules\/(@anthropic-ai|@aws|@smithy|pg|axios|express)\//.test(f)), []);
});

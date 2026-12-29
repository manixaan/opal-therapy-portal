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
const { Outbox } = require('../lib/outbox');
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

const PORTAL = 'https://portal.example';

async function rig(fn, { memory = { pressure: 1, freePercent: 70 } } = {}) {
  const mock = await startMock({ reply: 'Reworded text.' });
  const dir = tmp();
  const t = { now: 100 * DAY, reading: 'up', policy: true, memory, alarms: [], logs: [], opened: [] };
  const assistant = new Assistant({
    runtime: new LocalRuntime({ port: mock.port }), entry: ENTRY, ollamaHome: mock.home,
    readMemory: async () => t.memory, watchMs: 20,
  });
  const service = new Service({
    prober: { check: async () => ({ reading: t.reading, policy: t.reading === 'up' ? t.policy : undefined }), stop() {} },
    permission: new Permission(path.join(dir, 'permission.json')),
    outbox: new Outbox(path.join(dir, 'outbox'), { log: (l) => t.logs.push(l) }),
    portalUrl: PORTAL, openTab: (u) => t.opened.push(u),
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
  const post = (route, body) => call(route, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  /** The browser's part: fetch a batch, and read it the way the portal page does. */
  const collect = async (state = 's1') => {
    const { next } = (await post('/api/sync/batch', { state })).body;
    if (!next) return null;
    const q = new URLSearchParams(new URL(next).hash.slice(1));
    return { url: next, state: q.get('state'), batch: q.get('batch'), records: JSON.parse(q.get('records')) };
  };
  const outboxDir = path.join(dir, 'outbox');
  const files = () => fs.readdirSync(outboxDir);
  try { await fn({ t, mock, service, tick, call, ask, chats, base, post, collect, files, outboxDir }); } finally {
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

test('a memory warning that passes does not stop an answer; one that lasts does', () => rig(async ({ t, mock, tick, ask }) => {
  await tick('up'); await tick('down');
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  mock.state.fault = 'stall';
  let ended = false;
  const pending = ask(REPHRASE).then((r) => { ended = true; return r; });
  await wait(100);
  t.memory = { pressure: 2, freePercent: 30 };
  await wait(45); // two or three readings, at one every 20 ms
  t.memory = { pressure: 1, freePercent: 35 };
  await wait(200);
  assert.equal(ended, false);
  t.memory = { pressure: 2, freePercent: 30 };
  assert.equal((await pending).body.reason, 'memory_busy');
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
  assert.deepEqual(fs.readdirSync(dir).sort(), ['outbox', 'permission.json']);
  const saved = fs.readdirSync(path.join(dir, 'outbox')).map((f) => fs.readFileSync(path.join(dir, 'outbox', f), 'utf8'));
  assert.equal(saved.length, 2, 'one record per time the model was asked');
  assert.doesNotMatch(saved.join(), /SECRET/);
}));

// ── Use records ─────────────────────────────────────────────────────────────

const MINUTE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/;

test('a record holds exactly an id, a minute, a task and an outcome, on disk and in transit', () => rig(async ({ mock, tick, ask, collect, files, outboxDir }) => {
  await tick('up'); await tick('down');
  mock.state.reply = JSON.stringify({ identify: 'SECRETNAME', sessionDetails: 'SECRETNOTE', plan: [], warnings: [] });
  await ask({ task: 'case_note', text: 'SECRETNOTES about SECRETNAME', date: '01/02/2026', history: [{ role: 'user', content: 'SECRETHISTORY' }] });
  await tick('up');
  const disk = JSON.parse(fs.readFileSync(path.join(outboxDir, files()[0]), 'utf8'));
  const sent = await collect();
  for (const r of [disk, sent.records[0]]) {
    assert.deepEqual(Object.keys(r).sort(), ['id', 'outcome', 'task', 'usedAt']);
    assert.match(r.usedAt, MINUTE);
    assert.deepEqual([r.task, r.outcome], ['case_note', 'answered']);
  }
  assert.doesNotMatch(decodeURIComponent(sent.url), /SECRET|01\/02\/2026|2026-02-01/);
  assert.equal(fs.statSync(path.join(outboxDir, files()[0])).mode & 0o077, 0, 'readable by this Mac user only');
}));

test('words added to a record file by a fault never travel', () => rig(async ({ tick, ask, collect, files, outboxDir }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE);
  const f = path.join(outboxDir, files()[0]);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), note: 'SECRET' }));
  await tick('up');
  assert.doesNotMatch((await collect()).url, /SECRET|note/);
}));

test('no record is made when the model was not asked', () => rig(async ({ t, mock, tick, ask, files }) => {
  await tick('up'); await ask(REPHRASE);
  await tick('down');
  await ask({ task: 'rephrase', text: ' ' });
  await ask({ task: 'nonsense', text: 'x' });
  t.memory = { pressure: 4, freePercent: 5 };
  await ask(REPHRASE);
  assert.deepEqual([files(), mock.state.requests.filter((r) => r.url === '/api/chat' && r.body.messages.length).length], [[], 0]);
}));

test('if the record cannot be saved, the model is not asked', () => rig(async ({ tick, ask, chats, outboxDir }) => {
  await tick('up'); await tick('down');
  fs.renameSync(outboxDir, `${outboxDir}-gone`);
  assert.equal((await ask(REPHRASE)).body.reason, 'record_not_saved');
  assert.equal(chats().length, 0);
  fs.renameSync(`${outboxDir}-gone`, outboxDir);
  assert.equal((await ask(REPHRASE)).status, 200, 'recovers');
}));

test('stopped and failed requests are recorded as such', () => rig(async ({ mock, tick, ask, collect, post }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const pending = ask(REPHRASE);
  await new Promise((r) => { setTimeout(r, 100); });
  await post('/api/stop', {});
  await pending;
  mock.state.fault = 'malformed';
  await ask(REPHRASE);
  await tick('up');
  assert.deepEqual((await collect()).records.map((r) => r.outcome).sort(), ['failed', 'stopped']);
}));

test('nothing is handed over while offline or unsure; one tab opens on return', () => rig(async ({ t, tick, ask, post, service }) => {
  await tick('up');
  assert.deepEqual(t.opened, [], 'nothing waiting, no tab');
  await tick('down'); await ask(REPHRASE);
  assert.equal((await post('/api/sync/batch', { state: 's' })).body.reason, 'not_online');
  await tick('up', 2);
  assert.deepEqual(t.opened, [], 'not until the portal is confirmed back');
  await tick('up', 20);
  assert.deepEqual(t.opened, [`${PORTAL}/opa-offline-sync.html`]);
  await tick('unknown', 6);
  assert.equal((await post('/api/sync/batch', { state: 's' })).body.reason, 'not_online');
  assert.equal(service.status().recordsWaiting, 1);
}));

test('a failed hand-over is retried after four hours, and an unstable link does not open many tabs', () => rig(async ({ t, tick, ask }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await tick('up');
  for (let i = 0; i < 5; i += 1) { await tick('down'); await tick('up'); }
  assert.equal(t.opened.length, 1);
  t.now += 4 * 3600 * 1000;
  await tick('up', 5);
  assert.equal(t.opened.length, 2);
}));

test('switching the feature off does not strand records already made', () => rig(async ({ t, tick, ask, collect }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE);
  t.policy = false;
  await tick('up');
  assert.equal(t.opened.length, 1);
  assert.equal((await collect()).records.length, 1);
}));

test('records are deleted only on confirmation, and a repeat sends the same ids', () => rig(async ({ tick, ask, collect, post, files }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await ask(REPHRASE); await tick('up');
  const first = await collect('one');
  const again = await collect('two');
  assert.deepEqual([first.state, again.state], ['one', 'two']);
  assert.deepEqual(first.records, again.records);
  assert.equal((await post('/api/sync/saved', { batch: 'forged' })).status, 409);
  assert.equal(files().length, 2);
  assert.deepEqual((await post('/api/sync/saved', { batch: first.batch })).body, { next: null, damaged: 0 });
  assert.deepEqual(files(), []);
  assert.equal((await post('/api/sync/saved', { batch: first.batch })).status, 409, 'a code works once');
  assert.equal(await collect(), null);
}));

test('confirming one batch leaves a record made since alone', () => rig(async ({ tick, ask, collect, post, files }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await tick('up');
  const first = await collect();
  await tick('down'); await ask(REPHRASE); await tick('up');
  assert.match((await post('/api/sync/saved', { batch: first.batch })).body.next, /opa-offline-sync/);
  assert.equal(files().length, 1);
}));

test('a request still running is not sent early; its record follows afterwards', () => rig(async ({ t, mock, tick, ask, collect, post, service }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const pending = ask(REPHRASE);
  await new Promise((r) => { setTimeout(r, 100); });
  await tick('up');
  assert.deepEqual([await collect(), service.status().recordsWaiting, t.opened.length], [null, 0, 0]);
  await post('/api/stop', {});
  await pending;
  await tick('up', 1);
  assert.equal(t.opened.length, 1);
  assert.equal((await collect()).records[0].outcome, 'stopped');
}));

test('more than one batch: every record goes once', () => rig(async ({ service, tick, collect, post, files }) => {
  await tick('up');
  for (let i = 0; i < 120; i += 1) service.outbox.finish(service.outbox.begin('ask', i * 60000 + 1.7e12), 'answered');
  const seen = [];
  for (let c = await collect(); c; c = await collect()) {
    assert.ok(c.records.length <= 50 && c.url.length < 32000);
    seen.push(...c.records.map((r) => r.id));
    await post('/api/sync/saved', { batch: c.batch });
  }
  assert.deepEqual([seen.length, new Set(seen).size, files().length], [120, 120, 0]);
}));

test('a copy that will not delete stops the hand-over instead of looping', () => rig(async ({ tick, ask, collect, post, files, outboxDir }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await tick('up');
  const c = await collect();
  const f = path.join(outboxDir, files()[0]);
  fs.unlinkSync(f); fs.mkdirSync(f); // unlink on a folder fails
  assert.equal((await post('/api/sync/saved', { batch: c.batch })).body.reason, 'not_removed');
}));

test('other websites cannot read or clear records', () => rig(async ({ tick, ask, call, collect, base, files }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await tick('up');
  const c = await collect();
  for (const headers of [
    { origin: 'https://evil.example', 'content-type': 'application/json' },
    { origin: base, 'content-type': 'text/plain' },
    { 'content-type': 'application/json' },
  ]) {
    assert.equal((await call('/api/sync/batch', { method: 'POST', headers, body: '{"state":"x"}' })).status, 403);
    assert.equal((await call('/api/sync/saved', { method: 'POST', headers, body: JSON.stringify({ batch: c.batch }) })).status, 403);
  }
  assert.equal((await call('/api/sync/batch')).status, 404);
  assert.equal(files().length, 1);
  assert.ok((await collect('https://evil.example/#x')).url.startsWith(`${PORTAL}/`), 'only ever to the configured portal');
}));

// A real crash: another process is killed with no chance to tidy up.
test('killed part-way: the record survives as "started" and is sent once', () => {
  const dir = path.join(tmp(), 'outbox');
  const script = `const { Outbox } = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'outbox.js'))});
    const o = new Outbox(${JSON.stringify(dir)});
    o.finish(o.begin('ask', Date.now()), 'answered');
    o.begin('case_note', Date.now());
    process.kill(process.pid, 'SIGKILL');`;
  assert.throws(() => execFileSync(process.execPath, ['-e', script], { stdio: 'ignore' }), { signal: 'SIGKILL' });
  const o = new Outbox(dir);
  const records = o.next();
  assert.deepEqual(records.map((r) => [r.task, r.outcome]).sort(), [['ask', 'answered'], ['case_note', 'started']]);
  o.remove(records.map((r) => r.id));
  assert.equal(new Outbox(dir).waiting, 0);
  fs.rmSync(path.dirname(dir), { recursive: true });
});

test('a damaged or half-written file is kept aside and does not block the rest', () => {
  const dir = tmp();
  const o = new Outbox(dir);
  for (let i = 0; i < 4; i += 1) o.finish(o.begin('ask', Date.now()), 'answered');
  const [a, b, c] = [...o.ids];
  fs.writeFileSync(path.join(dir, `${a}.json`), '{"id":');
  fs.writeFileSync(path.join(dir, `${b}.json`), JSON.stringify({ id: b, usedAt: '2026-02-31T10:00:00.000Z', task: 'ask', outcome: 'answered' }));
  fs.writeFileSync(path.join(dir, `${c}.json`), JSON.stringify({ id: c, usedAt: '2026-02-01T10:00:00.000Z', task: 'Zorro', outcome: 'answered' }));
  fs.writeFileSync(path.join(dir, `${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.json.tmp`), '{');
  const again = new Outbox(dir);
  assert.equal(again.next().length, 1);
  assert.equal(again.waiting, 1);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.damaged')).length, 3);
  fs.rmSync(dir, { recursive: true });
});

// ── Faults found in review ──────────────────────────────────────────────────

/** Makes every permission save fail, as a full disk would. */
function breakPermissionDisk(service) {
  const { file } = service.permission;
  service.permission.file = path.join(file, 'not-a-folder', 'x.json');
  return () => { service.permission.file = file; };
}

test('a full disk cannot leave it open once the portal is back', () => rig(async ({ t, tick, ask, service, chats }) => {
  await tick('up'); await tick('down');
  breakPermissionDisk(service);
  t.now += 2 * 3600000; // past the hourly save
  t.reading = 'up';
  for (let i = 0; i < 4; i += 1) { t.now += 3000; await service.tick().catch(() => {}); }
  assert.equal(service.connectivity.state, 'online');
  assert.deepEqual([(await ask(REPHRASE)).status, chats().length], [409, 0]);
}));

test('a "no" that could not be saved is saved as soon as it can be', () => rig(async ({ t, tick, service }) => {
  await tick('up');
  const mend = breakPermissionDisk(service);
  t.policy = false;
  t.reading = 'up';
  t.now += 3000; await service.tick().catch(() => {});
  mend();
  t.now += 3000; await service.tick();
  assert.equal(new Permission(service.permission.file).problem(t.now), 'switched_off_by_practice', 'survives a restart');
}));

test('the portal returning during the set-up check: the model is not asked', () => rig(async ({ tick, ask, service, chats, files }) => {
  await tick('up'); await tick('down');
  const { problem } = service.assistant;
  service.assistant.problem = async function slow() { service.assistant.problem = problem; await tick('up'); return null; };
  assert.equal((await ask(REPHRASE)).body.reason, 'online');
  assert.deepEqual([chats().length, files()], [0, []]);
}));

test('switched off by the practice mid-answer: stopped, nothing shown', () => rig(async ({ t, mock, tick, ask, collect }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const pending = ask(REPHRASE);
  await new Promise((r) => { setTimeout(r, 100); });
  t.policy = false;
  await tick('up');
  const r = await Promise.race([pending, new Promise((res) => { setTimeout(() => res({ body: { reason: 'still running' } }), 1000); })]);
  assert.equal(r.body.reason, 'switched_off_by_practice');
  assert.equal((await collect()).records[0].outcome, 'stopped');
}));

test('closing the page stops the model instead of leaving it running', () => rig(async ({ mock, tick, service, base, collect }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const req = http.request(`${base}/api/ask`, { method: 'POST', agent: false, headers: { origin: base, 'content-type': 'application/json' } });
  req.on('error', () => {});
  req.end(JSON.stringify(REPHRASE));
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(service.assistant.busy, true);
  req.destroy();
  await new Promise((r) => { setTimeout(r, 150); });
  assert.equal(service.assistant.busy, false);
  await tick('up');
  assert.equal((await collect()).records[0].outcome, 'stopped');
}));

test('a second tab that was refused as busy does not stop the first when it closes', () => rig(async ({ mock, tick, ask, service }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const first = ask(REPHRASE);
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal((await ask(REPHRASE)).body.reason, 'busy');
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(service.assistant.busy, true);
  service.assistant.stop();
  await first;
}));

test('a failed answer that ends after the portal is back also frees the memory', () => rig(async ({ mock, tick, ask, post }) => {
  await tick('up'); await tick('down');
  mock.state.fault = 'stall';
  const pending = ask(REPHRASE);
  await new Promise((r) => { setTimeout(r, 100); });
  await tick('up');
  await post('/api/stop', {});
  await pending;
  assert.equal(mock.state.requests.at(-1).body.keep_alive, 0);
}));

test('correcting a clock that was ahead does not stop records being sent', () => rig(async ({ t, tick, ask }) => {
  t.now += 400 * DAY; // wrong clock
  await tick('up'); await tick('down'); await ask(REPHRASE); await tick('up');
  assert.equal(t.opened.length, 1);
  t.now -= 400 * DAY; // corrected
  await tick('up', 2);
  assert.equal(t.opened.length, 2);
}));

test('records that cannot be read are not reported as "nothing to send"', () => rig(async ({ tick, ask, post, files, outboxDir }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await tick('up');
  const f = path.join(outboxDir, files()[0]);
  fs.unlinkSync(f); fs.mkdirSync(f); // reading a folder fails
  const r = await post('/api/sync/batch', { state: 's' });
  assert.deepEqual([r.status, r.body.reason], [409, 'records_unreadable']);
}));

test('the text box asks the browser not to check, complete, translate or remember it', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'page', 'index.html'), 'utf8');
  const box = /<textarea[^>]*>/.exec(html)[0];
  for (const a of ['spellcheck="false"', 'autocomplete="off"', 'autocorrect="off"', 'writingsuggestions="false"']) assert.ok(box.includes(a), a);
  assert.match(html, /<html[^>]* translate="no"/);
});

test('the stand-in portal for the Mac test works with the real probe and counts repeats once', async () => {
  const dir = tmp();
  const file = path.join(dir, 'records.json');
  const lines = [];
  const server = await require('./stand-in-portal').start({ port: 0, file, log: (l) => lines.push(l) });
  const base = `http://127.0.0.1:${server.address().port}`;
  const prober = new Prober(base);
  assert.deepEqual(await prober.check(), { reading: 'up', policy: true });
  prober.stop();
  const send = () => new Promise((resolve) => {
    const req = http.request(`${base}/api/opa/offline-usage`, { method: 'POST', agent: false }, (res) => { res.resume(); res.on('end', resolve); });
    req.end(JSON.stringify({ records: [{ id: 'a', usedAt: 'b', task: 'ask', outcome: 'answered' }] }));
  });
  await send(); await send();
  assert.match(lines[1], /^Received 1, new 0, total 1\. Fields: id, usedAt, task, outcome$/);
  server.closeAllConnections();
  await new Promise((r) => { server.close(r); });
  fs.rmSync(dir, { recursive: true });
});

// ── Second review ───────────────────────────────────────────────────────────

test('waking from sleep: what was true before the lid closed is not trusted', () => rig(async ({ t, tick, ask, chats, service }) => {
  await tick('up'); await tick('down');
  assert.equal((await ask(REPHRASE)).status, 200);
  t.now += 10 * 60000; // the lid was closed, and the portal is back
  assert.deepEqual([(await ask(REPHRASE)).body.reason, (await service.status()).usable], ['unknown_connection', false], 'before the first check');
  await tick('up', 1);
  assert.equal((await ask(REPHRASE)).body.reason, 'online', 'one answer from the portal is enough');
  assert.equal(chats().length, 1);
  assert.match(t.alarms.at(-1).title, /back/);
}));

test('waking from sleep, still no portal: opens again once confirmed, without a second alarm', () => rig(async ({ t, tick, ask }) => {
  await tick('up'); await tick('down');
  t.now += 10 * 60000;
  await tick('down', 2);
  assert.equal((await ask(REPHRASE)).body.reason, 'unknown_connection');
  await tick('down', 1);
  assert.equal((await ask(REPHRASE)).status, 200);
  assert.equal(t.alarms.length, 1);
}));

test('if the connection checks stall, it closes instead of trusting the last one', () => rig(async ({ t, tick, ask }) => {
  await tick('up'); await tick('down');
  t.now += 61000;
  assert.equal((await ask(REPHRASE)).body.reason, 'unknown_connection');
}));

test('a damaged record is reported on the page, and still is after a restart', () => rig(async ({ tick, ask, collect, call, files, outboxDir }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE);
  fs.writeFileSync(path.join(outboxDir, files()[0]), '{"id":');
  await tick('up');
  await collect();
  assert.equal((await call('/api/state')).body.recordsDamaged, 1);
  assert.equal(new Outbox(outboxDir).damaged, 1);
}));

test('a crash leaves a reason in the log, never the words being handled', () => {
  const script = `require(${JSON.stringify(path.join(__dirname, '..', 'opa-offline.js'))}).crashSafely((o) => console.log(JSON.stringify(o)));
    setTimeout(() => JSON.parse('Zorro fell'), 1);`;
  const r = require('child_process').spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.deepEqual(JSON.parse(r.stdout), { event: 'crashed', reason: 'SyntaxError' });
  assert.doesNotMatch(r.stdout + r.stderr, /Zorro|fell/);
});

/** Runs the real page script against a real helper. */
async function openPage(call) {
  const { JSDOM } = require('../../backend/node_modules/jsdom');
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '..', 'page', 'index.html'), 'utf8'), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
  const { window } = dom;
  const sent = [];
  window.Element.prototype.scrollIntoView = () => {};
  window.fetch = async (route, o = {}) => {
    if (o.body) sent.push(o.body);
    const r = await call(route, o);
    return { ok: r.status === 200, json: async () => r.body };
  };
  window.eval(fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'current', 'assist-format.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'page', 'app.js'), 'utf8'));
  const $ = (id) => window.document.getElementById(id);
  const until = async (f) => { for (let i = 0; i < 200 && !f(); i += 1) await new Promise((r) => { setTimeout(r, 10); }); assert.ok(f(), 'page did not settle'); };
  return { window, $, sent, until };
}

test('a long Ask conversation keeps working and sends only recent turns', () => rig(async ({ mock, tick, base, call }) => {
  await tick('up'); await tick('down');
  mock.state.reply = 'word '.repeat(700);
  const { window, $, sent, until } = await openPage((route, o) => call(route, { ...o, headers: { ...o.headers, origin: base } }));
  try {
    for (let i = 1; i <= 25; i += 1) {
      await until(() => window.document.querySelector('#status').className.includes('ok'));
      $('text').value = `Question ${i}`;
      $('text').dispatchEvent(new window.Event('input'));
      $('form').requestSubmit();
      await until(() => $('stop').hidden);
      assert.equal($('memory').hidden, i <= 3, `turn ${i}: says so only once something is forgotten`);
    assert.equal($('text').value, '', `turn ${i} was refused: ${$('log').lastChild.textContent.slice(0, 80)}`);
    }
    assert.ok(JSON.parse(sent.at(-1)).history.length <= 8);
    assert.match(JSON.stringify(JSON.parse(sent.at(-1)).history), /Question 24/);
  } finally { window.close(); }
}));

// ── Third review: the fixes above, checked again ────────────────────────────

test('waking before Wi-Fi has joined is not an outage yet', () => rig(async ({ t, tick, ask }) => {
  await tick('up'); await tick('down'); t.now += 600000;
  await tick('no_link', 1);
  assert.equal((await ask(REPHRASE)).body.reason, 'unknown_connection');
}));
test('opening the lid with the portal there raises no alarm', () => rig(async ({ t, tick }) => {
  await tick('up'); t.now += 600000; await tick('no_link', 1); await tick('up');
  assert.equal(t.alarms.length, 0);
}));
test('starting up before Wi-Fi has joined raises no alarm', () => rig(async ({ t, tick, service }) => {
  service.permission.record(true, t.now);
  await tick('no_link', 1); await tick('up'); assert.equal(t.alarms.length, 0);
}));
test('switched off during an outage, then on again: the next outage still raises the alarm', () => rig(async ({ t, tick }) => {
  await tick('up'); await tick('down'); t.policy = false; await tick('up'); t.policy = true; await tick('up'); const n0 = t.alarms.length; await tick('down');
  assert.equal(t.alarms.length, n0 + 1);
}));
test('switched off by the time the portal is back: the memory is still handed back', () => rig(async ({ t, mock, tick, ask }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); t.policy = false; await tick('up');
  assert.equal(mock.state.requests.some((r) => r.body && r.body.keep_alive === 0), true);
}));
test('the model never sees an earlier answer without its question', () => rig(async ({ tick, ask, chats }) => {
  await tick('up'); await tick('down');
  const h = [{ role: 'user', content: 'Q1 '.repeat(1500) }, { role: 'assistant', content: 'Yes, always.' }, { role: 'user', content: 'Q2' }, { role: 'assistant', content: 'A2 '.repeat(1500) }];
  await ask({ task: 'ask', text: 'And now?', history: h });
  assert.deepEqual(chats()[0].body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
}));
test('trimming on the page gives the model exactly what the full conversation would', () => rig(async ({ tick, ask, chats }) => {
  await tick('up'); await tick('down');
  const h = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i} `.repeat(200) }));
  await ask({ task: 'ask', text: 'x', history: h }); await ask({ task: 'ask', text: 'x', history: h.slice(-8) });
  assert.deepEqual(chats()[0].body.messages, chats()[1].body.messages);
}));
test('nor does a rejected promise, a thrown string, or a log that cannot be written', () => {
  for (const [log, boom] of [['(o)=>console.log(JSON.stringify(o))', "Promise.reject(new Error('Zorro fell'))"], ["()=>{throw new Error('disk full')}", "JSON.parse('Zorro fell')"], ['(o)=>console.log(JSON.stringify(o))', "(()=>{throw 'Zorro fell'})()"]]) {
    const r = require('child_process').spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, '..', 'opa-offline.js'))}).crashSafely(${log}); setTimeout(()=>{${boom}},1)`], { encoding: 'utf8' });
    assert.notEqual(r.status, 0); assert.doesNotMatch(r.stdout + r.stderr.replace(/\[eval\][\s\S]*?\n\n/, ''), /Zorro fell/, log + boom + r.stderr);
  }
});
/** Runs the real hand-over page script; returns what it says or where it goes. */
async function syncPage(post, hash) {
  const said = { textContent: '' };
  let went = null;
  const fetch = async (route, o) => { const r = await post(route, JSON.parse(o.body)); return { ok: r.status === 200, json: async () => r.body }; };
  const script = fs.readFileSync(path.join(__dirname, '..', 'page', 'sync.js'), 'utf8').replace(/^\(async function/m, 'return (async function');
  await new Function('location', 'history', 'document', 'fetch', script)(
    { hash, pathname: '/sync', replace: (u) => { went = u; } }, { replaceState() {} }, { getElementById: () => said }, fetch);
  return { said: said.textContent, went };
}

test('the hand-over page never says "all sent" or "nothing to send" over a damaged record', () => rig(async ({ tick, ask, post, files, outboxDir }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await ask(REPHRASE);
  fs.writeFileSync(path.join(outboxDir, files()[0]), '{"id":');
  await tick('up');
  const { went } = await syncPage(post, '#state=s1');
  const batch = new URLSearchParams(new URL(went).hash.slice(1)).get('batch');
  const after = await syncPage(post, `#saved=${batch}`);
  assert.match(after.said, /^The other records have been sent\. Some use records on this Mac are damaged or missing/);
  const again = await syncPage(post, '#state=s2');
  assert.match(again.said, /^Some use records on this Mac are damaged or missing/);
  for (const f of files()) fs.rmSync(path.join(outboxDir, f));
  assert.match((await syncPage(post, '#state=s3')).said, /^There’s nothing to send/);
}));

test('the damaged count falls once someone has dealt with the file', () => rig(async ({ tick, ask, collect, call, files, outboxDir }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); fs.writeFileSync(path.join(outboxDir, files()[0]), '{'); await tick('up'); await collect();
  fs.rmSync(path.join(outboxDir, files()[0]));
  assert.equal((await call('/api/state')).body.recordsDamaged, 0);
}));

test('a set-up check that fails once after waking is tried again soon, not in six hours', () => rig(async ({ t, mock, tick, ask }) => {
  await tick('up'); await tick('down');
  const { models } = mock.state;
  t.now += 600000;
  mock.state.models = []; await tick('down');
  assert.equal((await ask(REPHRASE)).body.reason, 'model_not_installed');
  mock.state.models = models; await tick('down', 21);
  assert.equal((await ask(REPHRASE)).status, 200);
}));

test('one answer from the portal, or one check that could not run, closes it at once', () => rig(async ({ tick, ask, chats }) => {
  await tick('up');
  for (const reading of ['up', 'unknown']) {
    await tick('down');
    await tick(reading, 1);
    assert.equal((await ask(REPHRASE)).body.reason, 'unknown_connection', reading);
  }
  assert.equal(chats().length, 0);
  await tick('down', 1);
  assert.equal((await ask(REPHRASE)).status, 200, 'a single good reading in a bad patch does not end the outage');
}));

test('no hand-over tab opens on a check that failed, however long since the last try', () => rig(async ({ t, tick, ask }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE); await tick('up');
  assert.equal(t.opened.length, 1);
  t.now += 8 * 3600000;
  await tick('down', 1);
  assert.equal(t.opened.length, 1);
  await tick('up', 1);
  assert.equal(t.opened.length, 2);
}));

test('a record that has vanished is reported, not passed over', () => rig(async ({ tick, ask, post, files, outboxDir }) => {
  await tick('up'); await tick('down'); await ask(REPHRASE);
  fs.unlinkSync(path.join(outboxDir, files()[0]));
  await tick('up');
  assert.match((await syncPage(post, '#state=s')).said, /damaged or missing/);
}));

test('if saving the record fails at the last step, no record of a use that never happened is left', () => {
  const dir = tmp();
  const { fsyncSync } = fs;
  let calls = 0;
  fs.fsyncSync = (fd) => { calls += 1; if (calls === 2) throw Object.assign(new Error('x'), { code: 'EIO' }); return fsyncSync(fd); };
  try { assert.throws(() => new Outbox(dir).begin('ask', Date.now()), /x/); } finally { fs.fsyncSync = fsyncSync; }
  assert.equal(calls, 2);
  assert.equal(new Outbox(dir).waiting, 0);
  fs.rmSync(dir, { recursive: true });
});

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

// ── Opal Assist moving here and back, and the installer ─────────────────────

test('Opal Assist: its own address for the page, and a way back that carries nothing', () => rig(async ({ tick, call }) => {
  await tick('up');
  const page = await call('/assist');
  assert.equal(page.status, 200);
  assert.match(page.raw, /Opa offline/);
  const connect = await call('/connect');
  assert.deepEqual([connect.status, connect.headers.location], [302, `${PORTAL}/assist#opa-offline=ready`]);
  assert.equal((await call('/api/state')).body.assistUrl, `${PORTAL}/assist#opa-offline=ready`);
  assert.equal((await call('/assist?text=secret')).status, 404);
}));

test('the icon: Opal Assist when the portal answers now, else this page, which still decides for itself', () => rig(async ({ t, tick, call, ask, service }) => {
  const open = async () => { const r = await call('/open'); return [r.status, r.headers.location]; };
  await tick('up');
  assert.deepEqual(await open(), [302, `${PORTAL}/assist#opa-offline=ready`]);
  t.reading = 'down'; // since the last check
  assert.deepEqual(await open(), [302, '/assist']);
  assert.equal((await ask(REPHRASE)).body.reason, 'online');
  t.reading = 'unknown';
  assert.deepEqual(await open(), [302, '/assist']);
  service.prober.check = async () => { throw new Error('x'); };
  assert.deepEqual(await open(), [302, '/assist']);
}));

test('the icon opens one address and carries a valid signature', { skip: process.platform !== 'darwin' }, () => {
  const { makeIcon } = require('../install');
  const dir = tmp();
  makeIcon(dir, 4317);
  const app = makeIcon(dir, 4317); // again: replaced, not nested
  assert.deepEqual(fs.readdirSync(dir), [path.basename(app)]);
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', app]);
  assert.match(execFileSync('/usr/bin/osadecompile', [path.join(app, 'Contents/Resources/Scripts/main.scpt')], { encoding: 'utf8' }), /^open location "http:\/\/127\.0\.0\.1:4317\/open"\s*$/);
  fs.rmSync(dir, { recursive: true });
});

test('a tab arriving makes it look sooner, but not decide sooner', () => rig(async ({ t, tick, call, service }) => {
  await tick('up');
  let checks = 0;
  service.loop = () => { checks += 1; service.timer = null; };
  service.timer = setTimeout(() => {}, 1e6);
  await call('/assist');
  await call('/assist'); // again at once: ignored
  assert.equal(checks, 1);
  assert.equal(service.blockedBy(), 'online');
  await tick('down', 2);
  assert.equal(service.blockedBy(), 'online');
  t.now += 1;
  await tick('down', 1);
  assert.equal(service.blockedBy(), null);
}));

test('addresses: https, or this Mac by name or number, and nothing that only looks like it', () => {
  const dir = tmp();
  const f = path.join(dir, 'c.json');
  const read = (portalUrl) => { fs.writeFileSync(f, JSON.stringify({ portalUrl, model: 'm' })); return readConfig(f).portalUrl; };
  assert.equal(read('http://opal-staging.localhost:5040'), 'http://opal-staging.localhost:5040');
  for (const bad of ['http://localhost.evil.example', 'http://evillocalhost', 'http://127.0.0.1.evil.example']) assert.throws(() => read(bad), /https/);
  fs.rmSync(dir, { recursive: true });
});

test('installer: the copy runs on its own, away from the project', () => {
  const { writePackage } = require('../install');
  const dir = tmp();
  const out = path.join(dir, 'Opa offline');
  assert.throws(() => writePackage(path.join(dir, 'no'), 'https://portal.example'), /has not been approved/);
  writePackage(out, 'https://portal.example', 'a'.repeat(64));
  const model = JSON.parse(fs.readFileSync(path.join(out, 'files/local-ai-bench/models.json'), 'utf8')).candidates.filter((c) => c.approved);
  assert.deepEqual(model.map((c) => [c.tag, c.digest]), [['gemma4:e4b-it-qat', 'a'.repeat(64)]]);
  const cfg = path.join(dir, 'c.json');
  fs.writeFileSync(cfg, JSON.stringify({ portalUrl: 'https://portal.example', model: 'not-a-model' }));
  // Reaches the model check, so every file it needs came along.
  assert.throws(() => execFileSync(process.execPath, [path.join(out, 'files/offline-assist/opa-offline.js'), 'check', cfg], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    (e) => /^Not ready: model_not_in_manifest/.test(e.stdout));
  // And what is loaded later, or started as its own process.
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'lib'))) assert.ok(fs.existsSync(path.join(out, 'files/offline-assist/lib', f)), f);
  const listed = execFileSync('find', [out], { encoding: 'utf8' });
  assert.doesNotMatch(listed, /\/\.env|\/tests\/offline|\/database\.js|\/config\.json$/m);
  assert.throws(() => writePackage(out, 'https://portal.example', 'a'.repeat(64)), /already exists/);
  fs.rmSync(dir, { recursive: true });
});

test('installer: turns Ollama cloud off, keeps other settings, and stops at a file it cannot read', () => {
  const { cloudOff } = require('../install');
  const home = tmp();
  const f = path.join(home, '.ollama', 'server.json');
  assert.equal(cloudOff(home), true);
  assert.equal(cloudOff(home), false);
  fs.writeFileSync(f, '{"other":1}');
  assert.equal(cloudOff(home), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { other: 1, disable_ollama_cloud: true });
  fs.writeFileSync(f, '{broken');
  assert.throws(() => cloudOff(home), /can't be read/);
  assert.equal(fs.readFileSync(f, 'utf8'), '{broken');
  fs.rmSync(home, { recursive: true });
});

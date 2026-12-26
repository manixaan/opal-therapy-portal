'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { LocalRuntime, preflight, versionAtLeast } = require('../lib/runtime');
const { startMock, ENTRY } = require('../lib/mock-ollama');

const ask = (runtime, extra = {}) => runtime.chat({
  model: ENTRY.tag, messages: [{ role: 'user', content: 'hello' }], numCtx: 8192, numPredict: 100, ...extra,
});

async function withMock(overrides, fn) {
  const mock = await startMock(overrides);
  const runtime = new LocalRuntime({ port: mock.port });
  try { await fn({ mock, runtime, pre: (entry = ENTRY) => preflight({ runtime, entry, ollamaHome: mock.home }) }); } finally { await mock.close(); }
}
const reason = (r) => (e) => { assert.equal(String(e.reason).split(':')[0], r); return true; };

test('a normal reply is assembled from the stream, with safe options set', () => withMock({ reply: 'all good' }, async ({ mock, runtime }) => {
  assert.equal((await ask(runtime)).text, 'all good');
  const { body } = mock.state.requests.at(-1);
  assert.equal(body.options.num_ctx, 8192);
  assert.equal(body.think, false);
}));

for (const [fault, expected] of Object.entries({
  redirect: 'redirect_refused',
  remote: 'remote_inference_detected',
  truncate: 'output_truncated',
  malformed: 'malformed_stream',
  incomplete: 'incomplete_response',
  http500: 'http_500',
  stall: 'timeout',
})) {
  test(`fault "${fault}" fails as ${expected}, with one request and no retry`, () => withMock({ reply: 'partial text', fault }, async ({ mock, runtime }) => {
    await assert.rejects(ask(runtime, { timeoutMs: 300 }), reason(expected));
    assert.equal(mock.state.requests.length, 1);
  }));
}

test('runtime not running: fails, does not fall back', async () => {
  const mock = await startMock();
  await mock.close();
  await assert.rejects(ask(new LocalRuntime({ port: mock.port })), reason('runtime_unreachable'));
});

test('refused before anything is sent: cloud names, over-long prompts, unlisted routes', () => withMock({}, async ({ mock, runtime }) => {
  for (const model of ['gpt-oss:120b-cloud', 'qwen3.5:cloud']) await assert.rejects(ask(runtime, { model }), reason('cloud_model_refused'));
  await assert.rejects(ask(runtime, { messages: [{ role: 'user', content: 'x'.repeat(30000) }] }), reason('context_overflow'));
  await assert.rejects(runtime.request('POST', '/api/pull', {}), reason('route_not_allowed'));
  assert.equal(mock.state.requests.length, 0);
}));

test('setup check passes on a good setup', () => withMock({}, async ({ pre }) => {
  assert.equal((await pre()).cloudOffInLog, 'unconfirmed');
}));

const good = { name: ENTRY.tag, size: 5e9, digest: ENTRY.digest };
for (const [name, overrides, expected] of [
  ['old Ollama', { version: '0.17.0' }, 'ollama_version_too_old'],
  ['pre-release Ollama', { version: '0.40.26-rc1' }, 'ollama_version_too_old'],
  ['model missing', { models: [] }, 'model_not_installed'],
  ['different weights', { models: [{ ...good, digest: 'b'.repeat(64) }] }, 'model_digest_mismatch'],
  ['tiny stub', { models: [{ ...good, size: 400 }] }, 'model_has_no_local_weights'],
  ['remote model copied to a plain name', { models: [{ ...good, remote_host: 'https://ollama.com:443' }] }, 'cloud_model_present'],
  ['another cloud model on the machine', { models: [good, { name: 'x:cloud', size: 1 }] }, 'cloud_model_present'],
]) {
  test(`setup check refuses: ${name}`, () => withMock(overrides, ({ pre }) => assert.rejects(pre(), reason(expected))));
}

test('setup check refuses unapproved models and cloud left on', () => withMock({}, async ({ mock, pre }) => {
  await assert.rejects(pre(null), reason('model_not_in_manifest'));
  await assert.rejects(pre({ ...ENTRY, approved: false }), reason('model_not_approved'));
  await assert.rejects(pre({ ...ENTRY, digest: null }), reason('model_not_approved'));

  fs.mkdirSync(path.join(mock.home, 'logs'));
  const log = path.join(mock.home, 'logs', 'server.log');
  fs.writeFileSync(log, 'Ollama cloud disabled: true\n');
  assert.equal((await pre()).cloudOffInLog, 'confirmed');
  fs.appendFileSync(log, 'Ollama cloud disabled: false\n');
  await assert.rejects(pre(), reason('cloud_not_disabled'));

  fs.writeFileSync(path.join(mock.home, 'server.json'), '{}');
  await assert.rejects(pre(), reason('cloud_not_disabled'));
}));

test('no candidate model ships pre-approved', () => {
  const { candidates } = require('../models.json');
  assert.ok(candidates.length);
  assert.ok(candidates.every((c) => c.approved === false && c.digest === null));
});

test('version comparison is numeric', () => {
  assert.equal(versionAtLeast('0.40.0', '0.34.2'), true);
  assert.equal(versionAtLeast('0.9.9', '0.34.2'), false);
  assert.equal(versionAtLeast(undefined, '0.34.2'), false);
});

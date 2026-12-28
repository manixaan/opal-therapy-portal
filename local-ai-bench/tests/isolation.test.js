'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const dns = require('dns');
const tls = require('tls');
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const guard = require('../lib/egress-guard').install();

const refused = { code: 'EGRESS_BLOCKED' };

test('the bench process cannot open a non-loopback connection', async () => {
  // 192.0.2.1 is a reserved documentation address.
  assert.throws(() => net.connect(443, '192.0.2.1'), refused);
  assert.throws(() => net.connect({ port: 443, host: 'localhost' }), refused);
  assert.throws(() => net.connect({ port: 443 }), refused);
  assert.throws(() => net.connect({ path: '/var/run/docker.sock' }), refused);
  assert.throws(() => net.connect({ port: 1, host: '127.0.0.1.example.com' }), refused);
  assert.throws(() => tls.connect({ port: 443, host: '192.0.2.1' }), refused);
  assert.throws(() => dns.lookup('example.com', () => {}), refused);
  assert.throws(() => dns.promises.resolve4('example.com'), refused);
  const udp = dgram.createSocket('udp4');
  assert.throws(() => udp.send('x', 53, '192.0.2.1'), refused);
  udp.close();
  await assert.rejects(new Promise((resolve, reject) => {
    http.get('http://example.com/').on('error', reject).on('response', resolve);
  }), refused);
  await assert.rejects(fetch('http://192.0.2.1/'));
  assert.ok(guard.blocked >= 11);
});

test('running the bench loads no gateway, Bedrock, AWS, database or web code', () => {
  const script = `
    require(${JSON.stringify(path.join(ROOT, 'bench.js'))});
    process.stdout.write(JSON.stringify(Object.keys(require.cache)));`;
  const loaded = JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.ok(loaded.some((f) => f.endsWith('case-note-style.js')), 'sanity: portal prompt is loaded');
  const banned = /backend\/(ai\/|database|server|opa-|clinical-note-provider)|node_modules\/(@anthropic-ai|@aws|@smithy|pg|axios|express)\//;
  assert.deepEqual(loaded.filter((f) => banned.test(f)), []);
});

test('no bench source names a cloud AI endpoint or can download a model', () => {
  const files = ['bench.js', ...fs.readdirSync(path.join(ROOT, 'lib')).map((f) => `lib/${f}`)];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /bedrock-runtime|api\.anthropic|api\.openai|\/api\/(pull|push|create)/, f);
  }
});

test('nothing in the portal, its deployment or its CI refers to the bench', () => {
  const r = spawnSync('git', ['grep', '-l', 'local-ai-bench', '--', 'backend', 'frontend', 'deploy', '.github'],
    { cwd: path.join(ROOT, '..'), encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout || r.stderr); // git grep exits 1 for "no match"
});

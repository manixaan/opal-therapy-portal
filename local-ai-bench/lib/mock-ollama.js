'use strict';

/**
 * MOCK OLLAMA — a real HTTP server on 127.0.0.1 that speaks the few routes
 * the bench uses and replays hand-written text. No model, no inference.
 *
 * It proves plumbing and failure handling. It proves NOTHING about a real
 * model's quality or speed. Its response shape was written from Ollama's
 * published API description and has not been compared with a live server.
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TAG = 'mock-local:latest';
const DIGEST = 'a'.repeat(64);
const ENTRY = Object.freeze({ tag: TAG, approved: true, digest: DIGEST });

async function startMock(overrides = {}) {
  const state = {
    reply: '',
    fault: null, // redirect | remote | truncate | malformed | incomplete | stall | http500
    version: '0.40.26',
    models: [{ name: TAG, size: 5e9, digest: DIGEST }],
    requests: [],
    ...overrides,
  };

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      state.requests.push({ method: req.method, url: req.url, body: raw ? JSON.parse(raw) : null });
      const json = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      if (req.url === '/api/version') return json({ version: state.version });
      if (req.url === '/api/tags') return json({ models: state.models });
      if (req.url === '/api/ps') return json({ models: [] });

      if (state.fault === 'redirect') { res.writeHead(307, { location: 'https://example.com/api/chat' }); return res.end(); }
      if (state.fault === 'http500') { res.writeHead(500); return res.end(); }
      if (state.fault === 'stall') return undefined;
      const body = JSON.parse(raw);
      if (!body.messages.length) return json({ model: body.model, done: true, done_reason: 'unload' });
      res.setHeader('content-type', 'application/x-ndjson');
      const line = (o) => res.write(`${JSON.stringify({ model: body.model, ...o })}\n`);
      const mid = Math.ceil(state.reply.length / 2);
      line({ message: { role: 'assistant', content: state.reply.slice(0, mid) }, done: false });
      if (state.fault === 'malformed') return res.end('{not json\n');
      if (state.fault === 'incomplete') return res.end();
      line({
        message: { role: 'assistant', content: state.reply.slice(mid) },
        done: false,
        ...(state.fault === 'remote' ? { remote_host: 'https://ollama.com:443', remote_model: 'x' } : {}),
      });
      // Counts and durations are absent on purpose: invented ones could be
      // mistaken for a measurement.
      line({ message: { role: 'assistant', content: '' }, done: true, done_reason: state.fault === 'truncate' ? 'length' : 'stop' });
      return res.end();
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-ollama-'));
  fs.writeFileSync(path.join(home, 'server.json'), JSON.stringify({ disable_ollama_cloud: true }));

  return {
    state,
    home,
    port: server.address().port,
    close: () => new Promise((r) => {
      fs.rmSync(home, { recursive: true, force: true });
      server.closeAllConnections();
      server.close(r);
    }),
  };
}

module.exports = { startMock, TAG, ENTRY };

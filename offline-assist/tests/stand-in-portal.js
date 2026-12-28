#!/usr/bin/env node
'use strict';

/**
 * A pretend portal for the Mac test, on 127.0.0.1:4400 only. It lets the
 * offline switch be tried without turning anything on in a real portal.
 *
 *   node tests/stand-in-portal.js         offline Opa allowed
 *   node tests/stand-in-portal.js --off   the practice has switched it off
 *
 * Stop it (Ctrl-C) to act out an outage. It uses the real hand-over page but
 * has NO sign-in, database or HTTPS, so it proves nothing about those. Records
 * are kept in tests/out/ so a repeat after a restart still counts once.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
const PAGES = { '/opa-offline-sync.html': 'text/html', '/opa-offline-sync.js': 'text/javascript' };

function start({ port = 4400, allowed = true, file = path.join(__dirname, 'out', 'records.json'), log = console.log } = {}) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const server = http.createServer((req, res) => {
    const json = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && PAGES[req.url]) { res.setHeader('content-type', PAGES[req.url]); return res.end(fs.readFileSync(path.join(FRONTEND, req.url))); }
    if (req.url === '/opa-offline-sync.js?v=1') { res.setHeader('content-type', 'text/javascript'); return res.end(fs.readFileSync(path.join(FRONTEND, 'opa-offline-sync.js'))); }
    if (req.url === '/api/opa/offline-policy') return json({ service: 'opal-portal', offlineAssist: allowed });
    if (req.url === '/api/opa/offline-usage/helper') return json({ port: 4317 });
    if (req.url !== '/api/opa/offline-usage' || req.method !== 'POST') return json({}, 404);
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const { records } = JSON.parse(raw);
      const kept = read();
      const before = Object.keys(kept).length;
      for (const r of records) kept[r.id] = kept[r.id] || r;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(kept, null, 2));
      log(`Received ${records.length}, new ${Object.keys(kept).length - before}, total ${Object.keys(kept).length}. Fields: ${[...new Set(records.flatMap(Object.keys))].join(', ')}`);
      json({ stored: true });
    });
    return undefined;
  });
  return new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve(server)); });
}

if (require.main === module) {
  const allowed = !process.argv.includes('--off');
  start({ allowed }).then(() => console.log(`Stand-in portal running. Offline Opa ${allowed ? 'allowed' : 'switched off'}. Ctrl-C to act out an outage.`));
}

module.exports = { start };

'use strict';

/**
 * The ONLY part of the offline helper that may use the internet. It runs as a
 * separate process, asks the portal one fixed question, and reports back.
 *
 * It is never given a prompt, a reply or anything a clinician typed: the
 * parent sends it the word "probe" and nothing else. The parent, which does
 * hold that text, is blocked from opening any non-local connection.
 */

const https = require('https');
const http = require('http');

const url = new URL('/api/opa/offline-policy', process.argv[2]);
const TIMEOUT_MS = 4000;
// *.localhost is this Mac by definition, but not every resolver knows it.
const LOCAL = url.hostname.endsWith('.localhost') ? { lookup: (h, o, cb) => (o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) } : {};

function probe() {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); req.destroy(); resolve(r); } };
    const timer = setTimeout(() => done({ reachable: false }), TIMEOUT_MS);
    const req = (url.protocol === 'https:' ? https : http).get(url, { agent: false, ...LOCAL, headers: { accept: 'application/json' } }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { raw += d; if (raw.length > 4096) done({ reachable: true }); });
      res.on('error', () => done({ reachable: false }));
      res.on('end', () => {
        // Any response over verified HTTPS means the link works. A hotel
        // sign-in page cannot fake that: it has no certificate for the portal.
        let policy;
        try {
          const j = JSON.parse(raw);
          if (res.statusCode === 200 && j.service === 'opal-portal' && typeof j.offlineAssist === 'boolean') policy = j.offlineAssist;
        } catch { /* an error page: reachable, but no news on policy */ }
        done({ reachable: true, policy });
      });
    });
    req.on('error', () => done({ reachable: false }));
  });
}

process.on('message', async (m) => { if (m === 'probe') process.send(await probe()); });
process.on('disconnect', () => process.exit(0));

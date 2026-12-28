'use strict';

/**
 * Carries one message between the encrypted copy and the portal, then ends.
 * A separate process because the main one is barred from the internet. It can
 * reach one portal, at three addresses, and does not follow redirects.
 */

const https = require('https');
const http = require('http');

const PATHS = ['standing', 'copy', 'additions'];
const MAX = 32 * 1024 * 1024;

process.once('message', ({ portalUrl, path, token, body }) => {
  const done = (r) => process.send(r, () => process.exit(0));
  if (!PATHS.includes(path)) { done({ ok: false }); return; }
  const url = new URL(`/api/assist-offline/${path}`, portalUrl);
  const local = url.hostname.endsWith('.localhost') ? { lookup: (h, o, cb) => (o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) } : {};
  const data = JSON.stringify(body || {});
  const req = (url.protocol === 'https:' ? https : http).request(url, {
    method: 'POST', agent: false, timeout: 20000, ...local,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  }, (res) => {
    let raw = ''; res.setEncoding('utf8');
    res.on('data', (d) => { raw += d; if (raw.length > MAX) { req.destroy(); done({ ok: false }); } });
    res.on('error', () => done({ ok: false }));
    res.on('end', () => {
      // Only the portal's own answer counts. "Delete the copy" must never come
      // from an error page.
      let json = null;
      try { json = JSON.parse(raw); } catch { /* not the portal's answer */ }
      done(res.statusCode === 200 && json && json.service === 'opal-portal' ? { ok: true, json } : { ok: false, status: res.statusCode });
    });
  });
  req.on('timeout', () => req.destroy());
  req.on('error', () => done({ ok: false }));
  req.end(data);
});
process.on('disconnect', () => process.exit(0));

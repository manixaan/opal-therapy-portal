#!/usr/bin/env node
'use strict';

/**
 * Times the offline switch, for checks C2 and C3 of the Mac test plan.
 *
 *   window 1:  node opa-offline.js run tests/config.mac-test.json
 *   window 2:  node tests/switch-timer.js [tries]
 *
 * It starts and stops the stand-in portal itself, so do not run that as well.
 * It measures when the helper changes its mind. Whether the notification
 * appeared, and the page was right, is for a person to watch.
 */

require('../../local-ai-bench/lib/egress-guard').install();

const http = require('http');
const { start } = require('./stand-in-portal');

const LIMIT = { offline: 40, online: 30 }; // seconds, from the plan
const GIVE_UP = 90;

const state = (port) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: '/api/state', agent: false }, (res) => {
    let raw = '';
    res.on('data', (d) => { raw += d; });
    res.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

async function until(wanted, port) {
  const t0 = Date.now();
  while (Date.now() - t0 < GIVE_UP * 1000) {
    const s = await state(port);
    if (s.connection === wanted) return { seconds: Math.round((Date.now() - t0) / 100) / 10, s };
    await new Promise((r) => { setTimeout(r, 200); });
  }
  return { seconds: Infinity, s: {} };
}

async function main(tries) {
  if (!Number.isInteger(tries) || tries < 1 || tries > 20) throw new Error('tries must be 1 to 20');
  let failed = 0;
  let portal = await start();
  const stop = async () => { portal.closeAllConnections(); await new Promise((r) => { portal.close(r); }); };
  console.log(process.platform === 'darwin' ? 'Running on a Mac.' : 'NOT A MAC: this only shows that the script works.');
  try {
    if ((await until('online', 4317)).seconds === Infinity) throw new Error('the helper never saw the stand-in portal');
    for (let i = 1; i <= tries; i += 1) {
      await stop();
      const off = await until('offline', 4317);
      portal = await start();
      const on = await until('online', 4317);
      const ok = off.seconds <= LIMIT.offline && on.seconds <= LIMIT.online && !on.s.usable;
      if (!ok) failed += 1;
      console.log(`Try ${i}: noticed outage in ${off.seconds} s (${off.s.usable ? 'ready' : `not ready: ${off.s.reason}`}), noticed return in ${on.seconds} s  ${ok ? 'pass' : 'FAIL'}`);
    }
  } finally { await stop(); }
  console.log(`${tries - failed} of ${tries} within ${LIMIT.offline} s and ${LIMIT.online} s.`);
  return failed ? 1 : 0;
}

main(process.argv[2] === undefined ? 5 : Number(process.argv[2])).then((c) => { process.exitCode = c; }, (e) => {
  console.error(`Stopped: ${e.code === 'ECONNREFUSED' ? 'the helper is not running' : e.code === 'EADDRINUSE' ? 'the stand-in portal is already running; stop it first' : e.message}`);
  process.exitCode = 2;
});

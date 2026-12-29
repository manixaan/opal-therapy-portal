#!/usr/bin/env node
'use strict';

/**
 * LOAD TEST — a busy practice using the calendar and invoicing at once.
 *
 *   npm run local:staging                      # in another window
 *   node backend/scripts/load-test.js          # 15 people, 1 minute
 *   USERS=20 MINUTES=30 node backend/scripts/load-test.js
 *
 * Made-up data on this computer only: it refuses any address that is not local.
 * Each "person" signs in as a demo account, then loads calendar weeks, moves an
 * event (and puts it back), opens invoices and polls for updates, pausing as
 * people do. One owner also runs "Complete invoicing" now and then.
 *
 * Afterwards it checks that nothing was lost or doubled: every event is back
 * where it started, and no invoice line is billed twice.
 * Exit code 0 = every limit met. It cannot prove what Azure can carry.
 */

const DEMO = {
  // Test-only accounts of the local demo database (scripts/seed-invoicing-demo.js).
  owner: ['ann.demo@opal-demo.test', 'OpalDemo-2026!'],
  therapist: ['ben.demo@opal-demo.test', 'OpalDemo-2026!'],
};
const BASE = process.env.BASE || 'http://opal-staging.localhost:5040';
const url = new URL(BASE);
if (!/^(localhost|127\.0\.0\.1|[a-z0-9-]+\.localhost)$/.test(url.hostname)) { console.error('Refusing: this computer only.'); process.exit(2); }
const USERS = Number(process.env.USERS || 15);
const MINUTES = Number(process.env.MINUTES || 1);

const http = require('http');
const LIMITS = { calendar: 1000, save: 1500, invoices: 2000 }; // 95% of requests within, ms
const MIN_PER_SECOND = 5, MAX_ERROR_RATE = 0.01;

const agent = new http.Agent({ keepAlive: true, maxSockets: 200 });
const samples = {}; let failures = 0, total = 0; const reasons = {};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const between = (a, b) => a + Math.random() * (b - a);

/** One request. *.localhost is always this machine, so connect there directly. */
function send(cookie, method, path, body) {
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ agent, host: '127.0.0.1', port: url.port || 80, method, path, timeout: 30000,
      headers: { Host: url.host, Origin: url.origin, ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { let json = null; try { json = JSON.parse(Buffer.concat(chunks)); } catch (_) { /* a page */ }
        resolve({ status: res.statusCode, json, cookies: res.headers['set-cookie'] || [] }); });
      res.on('error', () => resolve({ status: 0 }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ status: 0 }));
    req.end(data);
  });
}

async function timed(kind, cookie, method, path, body) {
  const t = process.hrtime.bigint();
  const r = await send(cookie, method, path, body);
  (samples[kind] = samples[kind] || []).push(Number(process.hrtime.bigint() - t) / 1e6);
  total++;
  if (!(r.status >= 200 && r.status < 300)) { failures++; const k = `${kind} ${r.status}`; reasons[k] = (reasons[k] || 0) + 1; }
  return r;
}

async function signIn([email, password]) {
  const r = await send('', 'POST', '/api/auth/login', { email, password });
  if (r.status !== 200) { console.error(`Could not sign in the demo account (${r.status}). Is local staging running with its demo data?`); process.exit(2); }
  return r.cookies.map((c) => c.split(';')[0]).join('; ');
}

const day = (n) => new Date(Date.now() + n * 86400000).toISOString();
const range = () => { const w = Math.floor(between(-3, 1)); return `/api/events?from=${day(w * 7 - 7)}&to=${day(w * 7 + 14)}`; };

/** Move an event 15 minutes later, then put it back. Each person has their own event. */
async function move(cookie, ev, left) {
  const at = (min) => ({ startTime: new Date(ev.start + min * 60000).toISOString(), endTime: new Date(ev.end + min * 60000).toISOString() });
  await timed('save', cookie, 'PATCH', `/api/outlook/events/${ev.id}`, at(15));
  left.add(ev.id);
  await pause(between(500, 2000));
  const back = await timed('save', cookie, 'PATCH', `/api/outlook/events/${ev.id}`, at(0));
  if (back.status === 200) left.delete(ev.id);
}

async function person(i, cookies, events, until, left) {
  const isOwner = i % 2 === 0;
  const cookie = cookies[isOwner ? 'owner' : 'therapist'];
  const mine = events[isOwner ? 'owner' : 'therapist'][Math.floor(i / 2)];
  await pause(between(0, 3000));
  while (Date.now() < until) {
    const roll = Math.random();
    if (roll < 0.45 || (!isOwner && roll > 0.65)) await timed('calendar', cookie, 'GET', range());
    else if (roll < 0.65) { if (mine) await move(cookie, mine, left); }
    else if (roll < 0.85) {
      const r = await timed('invoices', cookie, 'GET', '/api/invoicing/invoices?limit=50');
      const list = (r.json && r.json.invoices) || [];
      if (list.length) await timed('invoice', cookie, 'GET', `/api/invoicing/invoices/${list[Math.floor(Math.random() * list.length)].id}`);
    } else await timed('poll', cookie, 'GET', '/api/invoicing/live?after=0');
    await pause(between(400, 2500));
  }
}

const p95 = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]; };
const ymd = (iso) => iso.slice(0, 10);

/** Every event's time, and every billed line, as the portal reports them. */
async function snapshot(cookies) {
  const times = {};
  for (const c of Object.values(cookies)) {
    const r = await send(c, 'GET', `/api/events?from=${day(-60)}&to=${day(60)}`);
    for (const e of r.json.events) times[e.id] = `${e.start_time}|${e.end_time}`;
  }
  return times;
}

async function main() {
  const cookies = { owner: await signIn(DEMO.owner), therapist: await signIn(DEMO.therapist) };
  const events = {};
  for (const [who, c] of Object.entries(cookies)) {
    const r = await send(c, 'GET', `/api/events?from=${day(-60)}&to=${day(60)}`);
    events[who] = r.json.events.filter((e) => e.client_name && new Date(e.end_time) < new Date())
      .map((e) => ({ id: e.id, start: Date.parse(e.start_time), end: Date.parse(e.end_time) }));
  }
  const before = await snapshot(cookies);
  console.log(`${USERS} people for ${MINUTES} minute(s) at ${url.host}; ${events.owner.length + events.therapist.length} past client events`);

  const started = Date.now(), until = started + MINUTES * 60000, left = new Set();
  const runs = (async () => {
    while (Date.now() < until) {
      const r = await timed('run', cookies.owner, 'POST', '/api/invoicing/runs', { from: ymd(day(-14)), to: ymd(day(0)), background: true });
      for (let n = 0; r.json && r.json.jobId && n < 60; n++) {
        await pause(1000);
        const j = await send(cookies.owner, 'GET', `/api/invoicing/runs/jobs/${r.json.jobId}`);
        if (!j.json || j.json.state !== 'RUNNING') { if (j.json && j.json.state === 'FAILED') { failures++; reasons['invoicing run failed'] = (reasons['invoicing run failed'] || 0) + 1; } break; }
      }
      await pause(20000);
    }
  })();
  await Promise.all([runs, ...Array.from({ length: USERS }, (_, i) => person(i, cookies, events, until, left))]);
  const seconds = (Date.now() - started) / 1000;
  await pause(5000); // let the calendar → invoice updates settle

  const after = await snapshot(cookies);
  const moved = Object.keys(before).filter((id) => !left.has(id) && after[id] !== before[id]);
  const extra = Object.keys(after).filter((id) => !(id in before));

  // Billed twice = the same event, part and client on two live lines.
  const seen = new Map(); let doubled = 0, lines = 0;
  const list = await send(cookies.owner, 'GET', '/api/invoicing/invoices?limit=200');
  for (const inv of list.json.invoices.filter((x) => !/VOID/i.test(x.status))) {
    const d = await send(cookies.owner, 'GET', `/api/invoicing/invoices/${inv.id}`);
    for (const l of (d.json && d.json.lines) || []) {
      if ((l.line_status && l.line_status !== 'ACTIVE') || !l.calendar_event_id) continue;
      lines++;
      const k = [l.calendar_event_id, l.component, l.item_code, inv.client_id].join('|');
      if (seen.has(k)) doubled++; seen.set(k, inv.id);
    }
  }

  const checks = [];
  const check = (name, ok, detail) => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(38)} ${detail}`); };
  for (const [kind, list2] of Object.entries(samples)) {
    const v = p95(list2), m = `95% within ${Math.round(v)} ms, slowest ${Math.round(Math.max(...list2))} ms, ${list2.length} requests`;
    if (LIMITS[kind]) check(`${kind} (limit ${LIMITS[kind]} ms)`, v <= LIMITS[kind], m); else console.log(`      ${kind.padEnd(38)} ${m}`);
  }
  check(`at least ${MIN_PER_SECOND} requests a second`, total / seconds >= MIN_PER_SECOND, `${(total / seconds).toFixed(1)}`);
  check('under 1% errors', failures / total < MAX_ERROR_RATE, `${failures} of ${total} ${failures ? JSON.stringify(reasons) : ''}`);
  check('no event lost, moved or added', !moved.length && !extra.length && !left.size, `${moved.length} moved, ${extra.length} added, ${left.size} not put back`);
  check('nothing billed twice', lines > 0 && doubled === 0, `${doubled} of ${lines} lines`);
  process.exit(checks.every(Boolean) ? 0 : 1);
}

main().catch((e) => { console.error('The load test could not finish:', e.message); process.exit(2); });

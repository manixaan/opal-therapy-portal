'use strict';

/**
 * One life of the portal, for restart-kill.itest.js: a separate node process
 * that does one job against the *_test database and the fake Splose, and either
 * finishes and reports, or stops dead at KILL_AT for the parent to SIGKILL it.
 *
 *   JOB       send | recover | overnight
 *   KILL_AT   send:      leaving     every check has passed; the next step is the request itself
 *                        answered    Splose has answered; nothing about it is saved here
 *                        saving      the answer is written, its COMMIT is not sent
 *             overnight: drafting    one invoice of the practice is written, its second is not
 *                        unrecorded  every draft is saved; the night is not marked done
 *   KILL_ROW  send: the queue row to stop on (its payload.note)
 *
 * Messages go down file descriptor 3 synchronously, so "stopped here" is true
 * when the parent reads it.
 */

const fs = require('fs');
const net = require('net');

const say = (m) => fs.writeSync(3, JSON.stringify(m) + '\n');
const freeze = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); // the whole process, timers included
const stop = (at, seen = {}) => { say({ at, ...seen }); freeze(); };

// Nothing outside this machine, whatever a module decides to do.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = o && typeof o === 'object' ? o.host : typeof args[1] === 'string' ? args[1] : null;
  if (host && !['localhost', '127.0.0.1', '::1'].includes(host)) throw new Error(`restart-kill: outside connection refused (${host})`);
  return connect.apply(this, args);
};

/** The same pool, with every statement on it, or on a client taken from it, shown to `before(sql, params, client)` first. */
function watched(pool, before) {
  const query = (t) => async (sql, ...a) => { await before(sql, a[0], t); return t.query(sql, ...a); };
  const wrap = (t, extra = {}) => new Proxy(t, { get: (_, k) => {
    if (extra[k]) return extra[k];
    if (k === 'query') return query(t);
    return typeof t[k] === 'function' ? t[k].bind(t) : t[k];
  } });
  return wrap(pool, { connect: async () => wrap(await pool.connect()) });
}

async function send(db, at) {
  const S = require('../../../splose-draft-sync');
  const real = require('../../../splose-api');
  const here = (data) => data.note === process.env.KILL_ROW;
  let answered = false;
  const sploseApi = { ...real, createAppointment: async (data, o) => {
    const out = await real.createAppointment(data, { beforeSend: () => {
      o.beforeSend();
      if (at === 'leaving' && here(data)) stop(at);
    } });
    if (here(data)) { answered = true; if (at === 'answered') stop(at); }
    return out;
  } };
  const pool = watched(db.pool, (sql) => { if (at === 'saving' && answered && sql === 'COMMIT') stop(at); });
  const r = await S.createPublisher({ db: { ...db, pool }, sploseApi, gapMs: 0 }).publish(process.env.JOB_USER);
  return { total: r.total, failed: r.failed, errors: r.results.filter(x => !x.ok).map(x => x.error) };
}

async function overnight(db, at) {
  require('./nightly-drafts-child').installFakes();
  const orgs = [];              // in the order this night reaches them
  let invoices = 0;             // of the practice being drafted
  const pool = watched(db.pool, async (sql, params, client) => {
    if (/^\s*INSERT INTO invoices\b/.test(sql)) {
      if (!orgs.includes(params[0])) { orgs.push(params[0]); invoices = 0; }
      invoices++;
      if (at === 'drafting' && orgs.length === 2 && invoices === 2) {
        const { rows: [n] } = await client.query(
          `SELECT (SELECT count(*)::int FROM invoices WHERE organisation_id = $1) AS invoices,
                  (SELECT count(*)::int FROM invoice_lines WHERE organisation_id = $1) AS lines`, [params[0]]);
        stop(at, { org: params[0], ...n });
      }
    }
    if (at === 'unrecorded' && orgs.length === 2 && /auto_drafts_last_at = NOW\(\)/.test(sql)) stop(at, { org: params[0] });
  });
  return require('../../../billing/run-jobs').autoDraftsTick({ pool, now: new Date(process.env.TICK_NOW) });
}

async function main() {
  require('../env'); // refuses any database that is not a local *_test one
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SPLOSE_BASE_URL || '')) throw new Error('only the local fake Splose');
  const db = require('../../../database');
  const jobs = { send, overnight, recover: () => require('../../../splose-draft-sync').recoverInterrupted(db) };
  say({ done: await jobs[process.env.JOB](db, process.env.KILL_AT) });
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });

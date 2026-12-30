'use strict';

/**
 * Says what a slow integration test was doing, while it is still doing it.
 *
 * Invoicing tests have hit the 20 s limit on CI three times (29–30 Dec 2026) and
 * never locally, and the log could not tell "very slow" from "waiting". A test
 * still running after 8, 13 and 18 s now prints:
 *   - `timer late`   — how late this process was; large = JavaScript was busy;
 *   - `transactions` — how many finished since the last look; many = slow but moving;
 *   - each database session: what it runs, what it waits for, who blocks it.
 * globalSetup.js also has CI's database log slow statements, plans and lock waits.
 *
 * It opens its own connection, only once a test is already slow, changes
 * nothing and never fails a test. The data is all made up.
 */
const { Client } = require('pg');

const LOOKS_MS = (process.env.STALL_WATCH_MS || '8000,13000,18000').split(',').map(Number);
const later = setTimeout, cancel = clearTimeout, clock = Date.now.bind(Date); // the real ones, whatever a test fakes

let timers = [];

async function look(test, startedAt, dueMs, state) {
  const late = clock() - startedAt - dueMs;
  const out = [`[stall-watch] "${test}" still running after ${((clock() - startedAt) / 1000).toFixed(1)} s; timer late ${late} ms`];
  const c = new Client({
    host: process.env.DB_HOST || 'localhost', port: process.env.DB_PORT || 5432, database: process.env.DB_NAME,
    user: process.env.DB_USER || 'postgres', password: process.env.DB_PASSWORD,
    connectionTimeoutMillis: 2000, query_timeout: 2000, application_name: 'stall-watch',
  });
  c.on('error', () => {});
  try {
    await c.connect();
    const { rows: [d] } = await c.query(`SELECT xact_commit::int AS n FROM pg_stat_database WHERE datname = current_database()`);
    out.push(`  transactions: ${d.n}${state.n == null ? '' : ` (+${d.n - state.n} since the last look)`}`);
    state.n = d.n;
    const { rows } = await c.query(
      `SELECT pid, backend_type, state, wait_event_type, wait_event, pg_blocking_pids(pid)::text AS blocked_by,
              round(extract(epoch FROM clock_timestamp() - query_start)::numeric, 1)::text AS secs,
              left(regexp_replace(query, '\\s+', ' ', 'g'), 300) AS query
         FROM pg_stat_activity
        WHERE pid <> pg_backend_pid() AND (datname = current_database() OR backend_type LIKE 'autovacuum%')
        ORDER BY (state = 'active') DESC NULLS LAST, query_start DESC NULLS LAST LIMIT 12`);
    for (const r of rows) {
      out.push(`  ${r.pid} ${r.backend_type}, ${r.state || '-'} ${r.secs || '-'} s, waits on ${r.wait_event_type || 'nothing'}/${r.wait_event || '-'}, blocked by ${r.blocked_by}: ${r.query}`);
    }
  } catch (e) {
    out.push(`  could not look: ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  process.stderr.write(out.join('\n') + '\n');
}

beforeEach(() => {
  const test = expect.getState().currentTestName, startedAt = clock(), state = {};
  timers = LOOKS_MS.map((ms) => {
    const t = later(() => { look(test, startedAt, ms, state).catch(() => {}); }, ms);
    if (t.unref) t.unref();
    return t;
  });
});

afterEach(() => { timers.forEach((t) => cancel(t)); timers = []; });

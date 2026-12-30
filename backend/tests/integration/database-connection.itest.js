'use strict';

/** Every connection the portal opens: UTC, and no query compiling (see database.js). */
const { db, closePool } = require('./helpers');
afterAll(closePool);

test('connections keep UTC and never compile queries, whatever the server default', async () => {
  const clients = await Promise.all([db.pool.connect(), db.pool.connect()]);
  try {
    for (const c of clients) {
      const { rows: [r] } = await c.query(`SELECT current_setting('jit') AS jit, current_setting('TimeZone') AS tz`);
      expect(r).toEqual({ jit: 'off', tz: 'UTC' });
    }
  } finally { clients.forEach((c) => c.release()); }
});

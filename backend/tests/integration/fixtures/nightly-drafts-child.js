'use strict';

/**
 * Child process for invoicing-nightly-retry.itest.js: runs the nightly drafts
 * and stops dead at one point so the parent can SIGKILL it, exactly as a
 * restart or an out-of-memory kill would. Synthetic data; maps and Splose faked.
 *
 *   CRASH_AT = before-run | before-commit | after-commit
 */

/** Maps and Splose replaced with local fakes — shared with the parent test. */
function installFakes() {
  require('../../../billing/maps-adapter').setMapsProvider({
    async geocode(address) {
      const m = /Zone MM(\d)/.exec(address);
      return m ? { lng: 100.5 + 2 * Number(m[1]), lat: -19.5, precise: true, provider: 'test' } : null;
    },
    async route() { return { minutes: 10, km: 8, provider: 'test_routes' }; },
  });
  require('../../../billing/splose-billing-source').setSploseSource({ isConfigured: () => false });
}

async function main() {
  require('../env'); // refuses any database that is not a local *_test one
  installFakes();
  const { pool } = require('../../../database');
  const Gen = require('../../../billing/invoice-generation');
  const RJ = require('../../../billing/run-jobs');
  const at = process.env.CRASH_AT;
  const stopHere = () => { process.send(at); return new Promise(() => {}); };

  // Stops on the run's own COMMIT: everything is written, nothing is saved.
  const stopsAtCommit = {
    query: (...a) => pool.query(...a),
    connect: async () => {
      const c = await pool.connect();
      return new Proxy(c, { get: (t, k) => {
        if (k === 'query') return (sql, ...a) => (sql === 'COMMIT' ? stopHere() : t.query(sql, ...a));
        return typeof t[k] === 'function' ? t[k].bind(t) : t[k];
      } });
    },
  };

  const run = async (o) => {
    if (at === 'before-run') return stopHere();
    if (at === 'before-commit') return Gen.runInvoicing({ ...o, pool: stopsAtCommit });
    await Gen.runInvoicing(o);
    return stopHere();
  };
  await RJ.autoDraftsTick({ pool, now: new Date(process.env.TICK_NOW), run });
}

if (require.main === module) {
  setInterval(() => {}, 1000); // stay alive until killed
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { installFakes };

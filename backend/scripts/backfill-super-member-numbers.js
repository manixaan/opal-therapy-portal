'use strict';

/**
 * Encrypt super member numbers stored as plain text before migration 141.
 *
 *   node backend/scripts/backfill-super-member-numbers.js            # count only
 *   node backend/scripts/backfill-super-member-numbers.js --apply
 *   … --apply --yes      needed when the database is not on this machine
 *
 * Run it after the release carrying migration 141 is up, from inside the app
 * (so it uses the app's own key). Safe to run again at any time. How it
 * protects the value: onboarding-super-backfill.js. Prints counts only.
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const db = require('../database');
const { backfillSuperMemberNumbers } = require('../onboarding-super-backfill');

const has = (flag) => process.argv.includes(flag);

async function main() {
  const host = String(db.pool.options.host || '').toLowerCase();
  const local = ['localhost', '127.0.0.1', '::1', ''].includes(host);
  const apply = has('--apply');
  console.log(`Database: ${db.pool.options.database} on ${host || 'local socket'}`);
  if (apply && !local && !has('--yes')) {
    console.error('This database is not on this machine. Add --yes if it is the one you mean. Nothing was changed.');
    process.exitCode = 1; return;
  }
  const r = await backfillSuperMemberNumbers({ apply });
  console.log(`Member numbers still in plain text: ${r.pending}`);
  if (r.refused) {
    console.error(`${r.refused}. Nothing was changed.`);
    process.exitCode = 1; return;
  }
  if (!apply) { console.log('The encryption key is usable. Add --apply to encrypt them.'); return; }
  console.log(`Encrypted and checked: ${r.encrypted}. Empty answers cleared: ${r.blank}. Already done: ${r.skipped}. Failed, plain value kept: ${r.failed.length}.`);
  if (r.failed.length) { console.error(`Failed for user ids: ${r.failed.join(', ')}`); process.exitCode = 1; }
}

main()
  .catch((err) => { console.error(`The backfill stopped: ${err.code || err.name}`); process.exitCode = 1; })
  .finally(() => db.pool.end());

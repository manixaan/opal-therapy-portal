'use strict';

/** Child process for splose-interrupted.itest.js: publishes one user's queue until the parent kills it. */
async function main() {
  require('../env'); // refuses any database that is not a local *_test one
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SPLOSE_BASE_URL || '')) throw new Error('only the local fake Splose');
  const db = require('../../../database');
  const S = require('../../../splose-draft-sync');
  await S.createPublisher({ db, sploseApi: require('../../../splose-api'), gapMs: 0 }).publish(process.env.PUBLISH_USER);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });

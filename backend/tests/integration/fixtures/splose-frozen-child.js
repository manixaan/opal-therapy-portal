'use strict';

/** Child for splose-late-send.itest.js: claims a change, says so at Splose's doorstep, and sends only when told 'go'. */
async function main() {
  require('../env'); // refuses any database that is not a local *_test one
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SPLOSE_BASE_URL || '')) throw new Error('only the local fake Splose');
  const db = require('../../../database'), api = require('../../../splose-api');
  const go = new Promise(r => process.once('message', r));
  await require('../../../splose-draft-sync').createPublisher({ db, gapMs: 0, sploseApi: { ...api,
    createAppointment: async (d, o) => { process.send('at the door'); await go; return api.createAppointment(d, o); } } }).publish(process.env.PUBLISH_USER);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });

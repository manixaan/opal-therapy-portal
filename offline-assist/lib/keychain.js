'use strict';

/**
 * One random secret per copy, in this Mac user's login Keychain. Not the PIN,
 * and useless without it. `security` gets it on standard input: command-line
 * arguments can be seen by other programs.
 */

const { execFile } = require('child_process');

const SERVICE = 'au.opaltherapy.offline-chats';
const HEX = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f-]{36}$/;

function security(args, input) {
  return new Promise((resolve, reject) => {
    const p = execFile('/usr/bin/security', args, { timeout: 10000 }, (e, out) => (e ? reject(new Error('keychain')) : resolve(out)));
    if (input) p.stdin.end(input);
  });
}

module.exports = {
  async set(id, secret) {
    if (!ID.test(id) || !HEX.test(secret)) throw new Error('keychain');
    await security(['-i'], `add-generic-password -U -s ${SERVICE} -a ${id} -w ${secret}\n`);
    // `security -i` reports success whatever happened, so look.
    if (await module.exports.get(id) !== secret) throw new Error('keychain');
  },
  async get(id) {
    const out = (await security(['find-generic-password', '-s', SERVICE, '-a', id, '-w'])).trim();
    if (!HEX.test(out)) throw new Error('keychain');
    return out;
  },
  remove: (id) => security(['delete-generic-password', '-s', SERVICE, '-a', id]),
};

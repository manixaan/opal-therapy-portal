#!/usr/bin/env node
'use strict';

/**
 * Last resort: turn two-step sign-in off for one person, when no owner can sign
 * in to do it at /two-factor. Needs the server's own database settings, so only
 * somebody who already runs the server can use it. Signs the person out, and is
 * written to the audit log.
 *
 *   node scripts/two-factor-reset.js person@example.com --confirm
 */

const db = require('../database');
const tf = require('../two-factor');

async function main(email, confirm) {
  if (!email || confirm !== '--confirm') throw new Error('Usage: node scripts/two-factor-reset.js <email> --confirm');
  const { rows: [user] } = await db.pool.query('SELECT id, organisation_id FROM users WHERE LOWER(email) = LOWER($1)', [email]);
  if (!user) throw new Error('No account has that email.');
  await tf.remove(user.id, { signOut: true });
  await db.logAuditEvent({ actorUserId: null, action: 'two_factor.reset_on_server', targetType: 'user', targetId: user.id, organisationId: user.organisation_id || null });
  return 'Two-step sign-in is off for that account. They can sign in with their password and set it up again.';
}

if (require.main === module) {
  main(process.argv[2], process.argv[3])
    .then((m) => { console.log(m); process.exit(0); }, (e) => { console.error(e.message); process.exit(1); });
}
module.exports = main;

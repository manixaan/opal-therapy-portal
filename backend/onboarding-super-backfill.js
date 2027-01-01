'use strict';

/**
 * Encrypt the super member numbers stored as plain text before migration 141.
 *
 * One row at a time, each in its own transaction with the row locked:
 * encrypt → store → read back what the database holds → decrypt it → compare
 * with the plain value → only then clear the plain value. Anything that does
 * not match rolls that row back, so the plain value is never lost.
 *
 * Safe to re-run: a finished row has no plain value and is not selected. A row
 * holding both was last written by the previous version of the app, so its
 * plain value is the newer one and replaces the ciphertext.
 *
 * Refuses to start without the dedicated, valid ONBOARDING_ENCRYPTION_KEY.
 * The TOKEN_ENCRYPTION_KEY fallback is good enough to read and write with, but
 * not to delete the only readable copy: that key is rotated routinely.
 *
 * Returns counts and user ids only. Never a value, masked or otherwise.
 */

const crypt = require('./onboarding-crypto');
const odb = require('./onboarding-db');

const PENDING = `super_member_number IS NOT NULL`;

function keyProblem() {
  if (!String(process.env.ONBOARDING_ENCRYPTION_KEY || '').trim()) return 'ONBOARDING_ENCRYPTION_KEY is not set';
  return crypt.isEncryptionConfigured() ? null : 'ONBOARDING_ENCRYPTION_KEY is not a valid key';
}

async function encryptOne(userId, pool) {
  const q = await pool.connect();
  try {
    await q.query('BEGIN');
    const { rows } = await q.query(`SELECT super_member_number AS plain FROM payroll_profiles WHERE user_id = $1 AND ${PENDING} FOR UPDATE`, [userId]);
    if (!rows[0]) { await q.query('ROLLBACK'); return 'skipped'; }
    const { plain } = rows[0];
    if (!plain.trim()) { // an empty answer, not a number
      await q.query('UPDATE payroll_profiles SET super_member_number = NULL WHERE user_id = $1', [userId]);
      await q.query('COMMIT'); return 'blank';
    }
    const stored = (await q.query(
      `UPDATE payroll_profiles SET super_member_number_encrypted = $2, super_member_number_masked = $3
        WHERE user_id = $1 RETURNING super_member_number_encrypted AS value`,
      [userId, crypt.encryptField(plain), odb.maskMemberNumber(plain)]
    )).rows[0].value;
    if (!crypt.isEncrypted(stored) || crypt.decryptField(stored) !== plain) {
      await q.query('ROLLBACK'); return 'failed';
    }
    await q.query('UPDATE payroll_profiles SET super_member_number = NULL WHERE user_id = $1', [userId]);
    await q.query('COMMIT');
    return 'encrypted';
  } catch (err) {
    await q.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { q.release(); }
}

/** @returns {{pending:number, encrypted:number, blank:number, skipped:number, failed:string[], refused:string|null}} */
async function backfillSuperMemberNumbers({ apply = false, pool = odb.pool } = {}) {
  const { rows } = await pool.query(`SELECT user_id FROM payroll_profiles WHERE ${PENDING} ORDER BY user_id`);
  const out = { pending: rows.length, encrypted: 0, blank: 0, skipped: 0, failed: [], refused: keyProblem() };
  if (!apply || out.refused) return out;
  for (const { user_id: userId } of rows) {
    let result;
    // The error itself is not reported: a database error can quote the row.
    try { result = await encryptOne(userId, pool); } catch (_) { result = 'failed'; }
    if (result === 'failed') out.failed.push(userId); else out[result] += 1;
  }
  return out;
}

module.exports = { backfillSuperMemberNumbers };

'use strict';

/**
 * Two-step sign-in: a 6-digit code from an authenticator app (RFC 6238), after
 * the password or the Microsoft sign-in.
 *
 *   - Off for each person until they turn it on at /two-factor.
 *   - TWO_FACTOR_REQUIRED_ROLES (for example "owner,admin") makes it compulsory.
 *     Until they set it up those people can reach only the set-up page
 *     (permissions.js requireAuth). Empty means nobody is made to.
 *   - A code works once. Five wrong tries lock the step for 15 minutes; they are
 *     counted in the database, before the code is looked at, so a restart or a
 *     burst of parallel tries gains nothing.
 *   - No part-signed-in session exists: the code is sent with the password.
 *
 * Fails closed: if someone has it on and it cannot be checked, they are refused.
 */

const crypto = require('crypto');
const db = require('./database');
const { encrypt, decrypt } = require('./crypto-utils');

const STEP_SEC = 30;
const MAX_TRIES = 5;
const LOCK_MIN = 15;
const DEVICE_DAYS = 30;
const DEVICE_COOKIE = 'opal.device';
const RECOVERY_CODES = 10;
const ISSUER = 'Opal Therapy';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function base32(buf) {
  let bits = ''; let out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += ALPHABET[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function unbase32(s) {
  let bits = '';
  for (const c of s) bits += ALPHABET.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
}

/** The 6-digit code for one 30-second step (RFC 4226, SHA-1, which is what every authenticator app uses). */
function codeAt(secret, step) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(counter).digest();
  const at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0');
}

/** The step a code belongs to, allowing a clock up to 30 seconds out; null if none. */
function stepOf(secret, code, now = Date.now()) {
  const current = Math.floor(now / 1000 / STEP_SEC); let found = null;
  for (const step of [current - 1, current, current + 1]) {
    if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) found = step;
  }
  return found;
}

const requiredRoles = () => String(process.env.TWO_FACTOR_REQUIRED_ROLES || '').split(',').map((r) => r.trim().toLowerCase()).filter(Boolean);
const isRequired = (user) => requiredRoles().includes(user.role || 'therapist');
const mustSetUp = (user) => isRequired(user) && user.two_factor_enabled !== true;

function audit(req, user, action, metadata) {
  return db.logAuditEvent({
    actorUserId: (req.user || user).id, action, targetType: 'user', targetId: user.id, metadata,
    ipAddress: req.ip, organisationId: user.organisation_id || null,
  }).catch(() => {});
}

function newRecoveryCodes() {
  const codes = Array.from({ length: RECOVERY_CODES }, () => base32(crypto.randomBytes(10)).toLowerCase().replace(/(.{4})(?=.)/g, '$1-'));
  return { codes, hashes: codes.map((c) => sha(tidy(c))) };
}
/** What was typed, without spaces or dashes. */
const tidy = (code) => String(code == null ? '' : code).slice(0, 60).replace(/[\s-]/g, '').toLowerCase();

/** Check a code and use it up. → 'ok' | 'wrong' | 'locked' | 'unavailable' */
async function spend(userId, typed, { allowRecovery = true, pending = false } = {}) {
  const code = tidy(typed);
  const { rows: [row] } = await db.pool.query(
    `UPDATE user_two_factor SET
        tries = CASE WHEN tries_since IS NULL OR tries_since < NOW() - make_interval(mins => $2) THEN 1 ELSE tries + 1 END,
        tries_since = CASE WHEN tries_since IS NULL OR tries_since < NOW() - make_interval(mins => $2) THEN NOW() ELSE tries_since END
      WHERE user_id = $1 AND (enabled_at IS NULL) = $3
      RETURNING secret, tries`, [userId, LOCK_MIN, pending]);
  if (!row) return 'unavailable';
  if (row.tries > MAX_TRIES) return 'locked';
  let used;
  if (/^\d{6}$/.test(code)) {
    let step;
    try { step = stepOf(decrypt(row.secret), code); } catch (err) { console.error('two-factor secret unreadable:', err.message); return 'unavailable'; }
    if (step === null) return 'wrong';
    used = await db.pool.query('UPDATE user_two_factor SET last_step = $2, tries = 0 WHERE user_id = $1 AND last_step < $2', [userId, step]);
  } else if (allowRecovery && /^[a-z2-7]{16}$/.test(code)) {
    used = await db.pool.query('UPDATE user_two_factor SET recovery = array_remove(recovery, $2), tries = 0 WHERE user_id = $1 AND $2 = ANY(recovery)', [userId, sha(code)]);
  } else return 'wrong';
  return used.rowCount ? 'ok' : 'wrong';
}

// 403, not 401: iPhone app builds up to 5 read a 401 at sign-in as "password changed"
// and forget Face ID, and the portal's pages read it as "signed out".
const REFUSED = {
  wrong: [403, 'two_factor_wrong', 'That code didn’t work. Use the newest code in your app; each one works once.'],
  locked: [429, 'two_factor_locked', `Too many wrong codes. Please wait ${LOCK_MIN} minutes and try again.`],
  unavailable: [503, 'two_factor_unavailable', 'Your code can’t be checked right now. Please contact the practice owner.'],
};
const refusal = (why) => ({ status: REFUSED[why][0], body: { code: REFUSED[why][1], error: REFUSED[why][2] } });

function deviceToken(req) {
  const c = String((req.headers && req.headers.cookie) || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(`${DEVICE_COOKIE}=`));
  const v = c && c.slice(DEVICE_COOKIE.length + 1);
  return /^[0-9a-f]{64}$/.test(v || '') ? v : null;
}

/**
 * The second step for somebody whose password (or Microsoft sign-in) is already
 * accepted. null = carry on; otherwise { status, body } to answer with. No
 * session is made until this says null.
 */
async function secondStep(req, user) {
  if (user.two_factor_enabled !== true) return null;
  try {
    const token = deviceToken(req);
    if (token && (await db.pool.query('SELECT 1 FROM two_factor_devices WHERE token_hash = $1 AND user_id = $2 AND expires_at > NOW()', [sha(token), user.id])).rowCount) return null;
    const code = req.body && req.body.code;
    if (!tidy(code)) return { status: 403, body: { code: 'two_factor_required', error: 'Enter the 6-digit code from your authenticator app. On the phone, update Opa if you can’t see where to type it.' } };
    const r = await spend(user.id, code);
    if (r === 'ok') {
      if (!/^\d{6}$/.test(tidy(code))) await audit(req, user, 'two_factor.recovery_code_used', {});
      return null;
    }
    await audit(req, user, 'login_failed', { reason: `two_factor_${r}` });
    return refusal(r);
  } catch (err) {
    console.error('two-factor check failed:', err.message);
    return refusal('unavailable');
  }
}

/** "Don't ask again on this device": only straight after a code, never by itself. */
async function rememberDevice(req, res, user) {
  if (user.two_factor_enabled !== true || !req.body || req.body.remember !== true || !tidy(req.body.code)) return;
  try {
    const token = crypto.randomBytes(32).toString('hex');
    await db.pool.query('DELETE FROM two_factor_devices WHERE expires_at < NOW()');
    await db.pool.query('INSERT INTO two_factor_devices (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + make_interval(days => $3))', [sha(token), user.id, DEVICE_DAYS]);
    const local = ['development', 'test'].includes(process.env.NODE_ENV);
    res.append('Set-Cookie', `${DEVICE_COOKIE}=${token}; Path=/api/auth; Max-Age=${DEVICE_DAYS * 86400}; HttpOnly; `
      + (req.isEmbed ? 'Secure; SameSite=None; Partitioned' : `SameSite=Lax${local ? '' : '; Secure'}`));
  } catch (err) { console.error('two-factor device not remembered:', err.message); }
}

/** Every remembered device must give a code again. Safe before migration 135. */
const forgetDevices = (userId) => db.pool.query('DELETE FROM two_factor_devices WHERE user_id = $1', [userId]).catch(() => {});

/** Start setting up: a new secret, not in force until a code from it is given. */
async function begin(user) {
  const secret = base32(crypto.randomBytes(20));
  const stored = encrypt(secret);
  if (stored === secret && !['development', 'test'].includes(process.env.NODE_ENV)) throw new Error('two_factor_no_key');
  // Tries are kept, so starting again does not buy more guesses.
  const r = await db.pool.query(
    `INSERT INTO user_two_factor (user_id, secret) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, last_step = 0, recovery = '{}'
      WHERE user_two_factor.enabled_at IS NULL`, [user.id, stored]);
  if (!r.rowCount) return null;
  const uri = `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(user.email)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}`;
  return { secret, uri };
}

async function inTransaction(fn) {
  const c = await db.pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err; } finally { c.release(); }
}

/** Turn it on, and sign out everywhere else. → recovery codes, shown once */
async function enable(user, keepSessionId) {
  const { codes, hashes } = newRecoveryCodes();
  await inTransaction(async (c) => {
    const on = await c.query('UPDATE user_two_factor SET enabled_at = NOW(), recovery = $2 WHERE user_id = $1 AND enabled_at IS NULL', [user.id, hashes]);
    if (!on.rowCount) throw new Error('two_factor_already_on');
    await c.query('UPDATE users SET two_factor_enabled = TRUE WHERE id = $1', [user.id]);
    await c.query('DELETE FROM two_factor_devices WHERE user_id = $1', [user.id]);
    await c.query(`DELETE FROM sessions WHERE sess->>'userId' = $1 AND sid <> $2`, [user.id, keepSessionId || '']);
  });
  return codes;
}

async function renewRecovery(user) {
  const { codes, hashes } = newRecoveryCodes();
  await db.pool.query('UPDATE user_two_factor SET recovery = $2 WHERE user_id = $1', [user.id, hashes]);
  return codes;
}

/** Turn it off. A reset by somebody else also signs the person out. */
function remove(userId, { signOut = false } = {}) {
  return inTransaction(async (c) => {
    await c.query('UPDATE users SET two_factor_enabled = FALSE WHERE id = $1', [userId]);
    await c.query('DELETE FROM user_two_factor WHERE user_id = $1', [userId]);
    await c.query('DELETE FROM two_factor_devices WHERE user_id = $1', [userId]);
    if (signOut) await c.query(`DELETE FROM sessions WHERE sess->>'userId' = $1`, [userId]);
  });
}

module.exports = {
  secondStep, rememberDevice, forgetDevices, begin, enable, spend, refusal, renewRecovery, remove, audit,
  isRequired, mustSetUp, codeAt, stepOf, base32, DEVICE_COOKIE, DEVICE_DAYS, MAX_TRIES,
};

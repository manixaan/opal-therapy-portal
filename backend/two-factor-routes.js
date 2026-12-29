'use strict';

/**
 * Two-step sign-in, for the person themselves (/api/auth/two-factor) and for an
 * owner helping somebody who lost their phone. Every change asks for the
 * password again, so an unlocked screen is not enough.
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./database');
const tf = require('./two-factor');
const qr = require('./qr');
const { requireAuth, requireRole } = require('./permissions');
const { createFailureTracker } = require('./request-safety');

const router = express.Router();
const BASE = '/api/auth/two-factor';
const UUID = /^[0-9a-f-]{36}$/i;
const passwordFailures = createFailureTracker({ windowMs: 15 * 60 * 1000, max: 10 });

const safe = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error('two-factor route failed:', err.message);
  if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

/** The signed-in person's own password. Answers and returns false if it is wrong. */
async function passwordOk(req, res) {
  const key = req.user.id;
  if (passwordFailures.isLocked(key)) { res.status(429).json({ error: 'Too many wrong passwords. Please wait 15 minutes.' }); return false; }
  const { rows: [u] } = await db.pool.query('SELECT password_hash FROM users WHERE id = $1', [key]);
  const typed = req.body && req.body.password;
  if (typeof typed !== 'string' || !typed || !u || !u.password_hash || !(await bcrypt.compare(typed, u.password_hash))) {
    passwordFailures.recordFailure(key);
    res.status(403).json({ error: 'That password isn’t right.', code: 'wrong_password' });
    return false;
  }
  passwordFailures.clear(key);
  return true;
}
async function codeOk(req, res, opts) {
  const r = await tf.spend(req.user.id, req.body && req.body.code, opts);
  if (r === 'ok') return true;
  const no = tf.refusal(r);
  res.status(no.status).json(no.body);
  return false;
}
const on = (req, res) => { if (req.user.two_factor_enabled === true) return true; res.status(409).json({ error: 'Two-step sign-in is not on.' }); return false; };

router.use(BASE, requireAuth, (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get(BASE, safe(async (req, res) => {
  const enabled = req.user.two_factor_enabled === true;
  const { rows: [r] } = await db.pool.query(
    `SELECT (SELECT cardinality(recovery) FROM user_two_factor WHERE user_id = $1) AS recovery,
            (SELECT COUNT(*)::int FROM two_factor_devices WHERE user_id = $1 AND expires_at > NOW()) AS devices`, [req.user.id]);
  res.json({ enabled, required: tf.isRequired(req.user), email: req.user.email, owner: req.user.role === 'owner', recoveryLeft: enabled ? r.recovery || 0 : 0, devices: r.devices });
}));

router.post(`${BASE}/setup`, safe(async (req, res) => {
  if (req.user.two_factor_enabled === true) return res.status(409).json({ error: 'Two-step sign-in is already on.' });
  if (!(await passwordOk(req, res))) return undefined;
  const r = await tf.begin(req.user);
  if (!r) return res.status(409).json({ error: 'Two-step sign-in is already on.' });
  return res.json({ secret: r.secret, qr: qr.svg(r.uri) });
}));

router.post(`${BASE}/enable`, safe(async (req, res) => {
  if (req.user.two_factor_enabled === true) return res.status(409).json({ error: 'Two-step sign-in is already on.' });
  if (!(await codeOk(req, res, { pending: true, allowRecovery: false }))) return undefined;
  const recoveryCodes = await tf.enable(req.user, req.sessionID);
  await tf.record(req, req.user, 'two_factor.enabled');
  return res.json({ ok: true, recoveryCodes });
}));

router.post(`${BASE}/recovery-codes`, safe(async (req, res) => {
  if (!on(req, res) || !(await passwordOk(req, res)) || !(await codeOk(req, res))) return undefined;
  const recoveryCodes = await tf.renewRecovery(req.user);
  await tf.record(req, req.user, 'two_factor.recovery_codes_renewed');
  return res.json({ ok: true, recoveryCodes });
}));

// A new phone. The old one works until the new one's first code is accepted.
router.post(`${BASE}/replace`, safe(async (req, res) => {
  if (!on(req, res) || !(await passwordOk(req, res)) || !(await codeOk(req, res))) return undefined;
  const r = await tf.beginReplace(req.user);
  return res.json({ secret: r.secret, qr: qr.svg(r.uri) });
}));

router.post(`${BASE}/replace/confirm`, safe(async (req, res) => {
  if (!on(req, res) || !(await codeOk(req, res, { next: true }))) return undefined;
  await tf.forgetDevices(req.user.id);
  await tf.signOutOthers(req.user.id, req.sessionID);
  await tf.record(req, req.user, 'two_factor.replaced');
  return res.json({ ok: true });
}));

router.post(`${BASE}/forget-devices`, safe(async (req, res) => {
  await tf.forgetDevices(req.user.id);
  await tf.audit(req, req.user, 'two_factor.devices_forgotten');
  res.json({ ok: true });
}));

router.post(`${BASE}/disable`, safe(async (req, res) => {
  if (tf.isRequired(req.user)) return res.status(403).json({ error: 'The practice requires two-step sign-in for your role.' });
  if (!on(req, res) || !(await passwordOk(req, res)) || !(await codeOk(req, res))) return undefined;
  await tf.remove(req.user.id);
  await tf.record(req, req.user, 'two_factor.disabled');
  return res.json({ ok: true });
}));

// ── Owner: who has it on, and a reset for a lost phone ─────────────────────
// The set-up page is reachable before a compulsory set-up is done; this is not.
router.use(`${BASE}/people`, (req, res, next) => (tf.mustSetUp(req.user)
  ? res.status(403).json({ error: 'Set up two-step sign-in for yourself first.', code: 'two_factor_setup_required' }) : next()));
router.get(`${BASE}/people`, requireRole('owner'), safe(async (req, res) => {
  const { rows } = await db.pool.query(
    `SELECT id, COALESCE(NULLIF(display_name, ''), name, email) AS name, two_factor_enabled AS enabled FROM users
      WHERE organisation_id IS NOT DISTINCT FROM $1 AND is_active AND account_status = 'active' ORDER BY 2`, [req.user.organisation_id || null]);
  res.json({ people: rows.map((p) => ({ ...p, you: p.id === req.user.id })) });
}));

router.post(`${BASE}/people/:id/reset`, requireRole('owner'), safe(async (req, res) => {
  const { id } = req.params;
  if (!UUID.test(id)) return res.status(404).json({ error: 'Person not found' });
  if (id === req.user.id) return res.status(400).json({ error: 'Use “Turn off” for your own account.' });
  if (!(await passwordOk(req, res))) return undefined;
  // Taking it off somebody needs as much as taking it off yourself.
  if (req.user.two_factor_enabled === true && !(await codeOk(req, res))) return undefined;
  const { rows: [them] } = await db.pool.query('SELECT id, organisation_id, email, name, display_name FROM users WHERE id = $1 AND organisation_id IS NOT DISTINCT FROM $2', [id, req.user.organisation_id || null]);
  if (!them) return res.status(404).json({ error: 'Person not found' });
  await tf.remove(id, { signOut: true });
  await tf.record(req, them, 'two_factor.reset_by_owner');
  return res.json({ ok: true });
}));

module.exports = router;

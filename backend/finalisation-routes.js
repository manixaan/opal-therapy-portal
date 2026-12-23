'use strict';

/**
 * Calendar finalisation (billing/finalisation.js, migration 128).
 *
 * The practitioner's own side — always the signed-in user's calendar, never a
 * user id from the request:
 *   GET  /api/finalisation/status            finished weeks not finalised yet
 *   GET  /api/finalisation/preview?from&to   the checkpoint (writes nothing)
 *   POST /api/finalisation/submit            { from, to, token }
 *   GET  /api/finalisation/history           their own past submissions
 *
 * The owner's side, under Invoicing (manage_billing):
 *   GET  /api/invoicing/finalisations?practitionerId&from&to&limit&offset
 *   GET  /api/invoicing/finalisations/:id
 *
 * Never creates, changes or sends an invoice.
 */

const express = require('express');
const { pool } = require('./database');
const { requireAuth, requirePermission } = require('./permissions');
const Fin = require('./billing/finalisation');
const S = require('./billing/session-billing');
const log = require('./logger').createLogger('finalisation');

const router = express.Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const own = [requireAuth, requirePermission('finalise_own_sessions')];
const billing = [requireAuth, requirePermission('manage_billing')];

const safe = fn => async (req, res) => {
  if (!req.user.organisation_id) return res.status(403).json({ error: 'Your account is not linked to an organisation' });
  try { res.set('Cache-Control', 'no-store'); await fn(req, res); }
  catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code });
    log.error('finalisation request failed', { error: err });
    res.status(500).json({ error: 'Internal error' });
  }
};
const me = req => ({ pool, orgId: req.user.organisation_id, userId: req.user.id });
/** limit / offset as whole numbers, or null when either is not. */
function page(query) {
  const limit = query.limit == null ? 50 : Number(query.limit), offset = query.offset == null ? 0 : Number(query.offset);
  return Number.isInteger(limit) && limit >= 1 && Number.isInteger(offset) && offset >= 0 ? { limit: Math.min(limit, 100), offset } : null;
}

router.get('/api/finalisation/status', own, safe(async (req, res) => { res.json(await Fin.status(me(req))); }));

router.get('/api/finalisation/preview', own, safe(async (req, res) => {
  res.json(await Fin.preview({ ...me(req), from: req.query.from, to: req.query.to }));
}));

router.post('/api/finalisation/submit', own, safe(async (req, res) => {
  const { from, to, token } = req.body || {};
  if (typeof token !== 'string' || !token) return res.status(400).json({ error: 'Review the summary before submitting it' });
  res.status(201).json(await Fin.submit({ ...me(req), from, to, token }));
}));

router.get('/api/finalisation/history', own, safe(async (req, res) => {
  const p = page(req.query);
  if (!p) return res.status(400).json({ error: 'limit and offset must be whole numbers' });
  res.json(await Fin.list(pool, req.user.organisation_id, { ...p, userId: req.user.id }));
}));

router.get('/api/invoicing/finalisations', billing, safe(async (req, res) => {
  const { practitionerId, from, to } = req.query, p = page(req.query);
  if (!p) return res.status(400).json({ error: 'limit and offset must be whole numbers' });
  if (practitionerId && !UUID_RE.test(practitionerId)) return res.status(400).json({ error: 'Invalid practitioner' });
  if ((from && !S.isYmd(from)) || (to && !S.isYmd(to))) return res.status(400).json({ error: 'Choose a valid date' });
  res.json(await Fin.list(pool, req.user.organisation_id, { ...p, userId: practitionerId || null, from: from || null, to: to || null }));
}));

router.get('/api/invoicing/finalisations/:id', billing, safe(async (req, res) => {
  const f = UUID_RE.test(req.params.id) ? await Fin.detail(pool, req.user.organisation_id, req.params.id) : null;
  if (!f) return res.status(404).json({ error: 'Finalized hours not found' });
  res.json(f);
}));

module.exports = router;

'use strict';

/**
 * OFFLINE OPA USE RECORDS — what a clinician's Mac reports once it is back.
 *
 * The Mac helper holds no credential, so it cannot call this. The records come
 * through the clinician's own signed-in browser (opa-offline-sync.html), under
 * the ordinary session, role and read-only rules in permissions.js.
 *
 * Accepted even when offline Opa is switched off: switching it off must not
 * strand the record of what was already done.
 *
 * A record is an id, a minute, a task and an outcome. Anything else in the
 * request is REFUSED rather than dropped, so a future mistake that attaches
 * note text fails loudly on the first try. Refused bodies are never logged.
 */

const express = require('express');
const router = express.Router();
const { pool } = require('./database');
const { requireAuth, requirePermission } = require('./permissions');
const { offlinePort } = require('./opa-offline-config');
const log = require('./logger').createLogger('opa-offline');

const MAX_BATCH = 50;
const PAGE = 200;
const FIELDS = ['id', 'outcome', 'task', 'usedAt'];
const TASKS = ['ask', 'rephrase', 'case_note'];
const OUTCOMES = ['started', 'answered', 'stopped', 'failed'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MINUTE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/;

function validRecord(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  if (Object.keys(r).sort().join() !== FIELDS.join()) return false;
  if (!FIELDS.every((f) => typeof r[f] === 'string')) return false;
  if (!UUID.test(r.id) || !TASKS.includes(r.task) || !OUTCOMES.includes(r.outcome)) return false;
  // The round trip refuses dates that look right but do not exist.
  const at = new Date(r.usedAt);
  return MINUTE.test(r.usedAt) && !Number.isNaN(at.getTime()) && at.toISOString() === r.usedAt;
}

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  log.error('offline usage route error', { code: err.code || err.name });
  if (!res.headersSent) res.status(500).json({ error: 'Internal error' });
});

router.use('/api/opa/offline-usage', requireAuth, (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

/** Where on this Mac the sync page should ask for waiting records. */
router.get('/api/opa/offline-usage/helper', (req, res) => { res.json({ port: offlinePort() }); });

/**
 * All or nothing. The Mac deletes its copies only after a 200, so a 200 must
 * mean every record is stored. A repeat is a success, not an error, and the
 * reply does not say whether a record was already here.
 */
router.post('/api/opa/offline-usage', safe(async (req, res) => {
  const records = req.body && req.body.records;
  if (!Array.isArray(records) || !records.length || records.length > MAX_BATCH
      || Object.keys(req.body).length !== 1 || !records.every(validRecord)) {
    return res.status(400).json({ error: 'Invalid records' });
  }
  await pool.query(
    `INSERT INTO opa_offline_usage (id, used_at, task, outcome, reported_by_user_id, organisation_id)
     SELECT r.id, r.used_at, r.task, r.outcome, $5, $6
       FROM unnest($1::uuid[], $2::timestamptz[], $3::text[], $4::text[]) AS r(id, used_at, task, outcome)
     ON CONFLICT (id) DO NOTHING`,
    [records.map((r) => r.id), records.map((r) => r.usedAt), records.map((r) => r.task), records.map((r) => r.outcome),
      req.user.id, req.user.organisation_id || null]
  );
  return res.json({ stored: true });
}));

const COLUMNS = 'u.id, u.used_at AS "usedAt", u.task, u.outcome, u.received_at AS "receivedAt"';

/** The caller's own reports. */
router.get('/api/opa/offline-usage', safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM opa_offline_usage u
      WHERE u.reported_by_user_id = $1 ORDER BY u.used_at DESC, u.id LIMIT ${PAGE}`, [req.user.id]
  );
  res.json({ records: rows });
}));

/** The whole practice's, for whoever may read audit logs. */
router.get('/api/opa/offline-usage/practice', requirePermission('view_audit_logs'), safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}, u.reported_by_user_id AS "reportedBy", p.name AS "reportedByName"
       FROM opa_offline_usage u LEFT JOIN users p ON p.id = u.reported_by_user_id
      WHERE u.organisation_id IS NOT DISTINCT FROM $1 ORDER BY u.used_at DESC, u.id LIMIT ${PAGE}`,
    [req.user.organisation_id || null]
  );
  res.json({ records: rows });
}));

module.exports = router;

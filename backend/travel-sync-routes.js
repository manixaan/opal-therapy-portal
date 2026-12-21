'use strict';

/**
 * TRAVEL → OUTLOOK MIRROR route.
 *
 *   PUT /api/travel/outlook-sync         { date, legs: [...], seenEventIds: [...] }
 *   PUT /api/travel/outlook-sync/batch   { days: [ <the same body>, … ] }  (≤ 7)
 *   PUT /api/travel/calendar-minutes     { days: [{ date, legs: [{ origin, destination, minutes, ownerEventId, side }] }] } (≤ 7)
 *   GET /api/travel/calendar-minutes?from&to  the frozen legs of the caller's past days (migration 116)
 *       — the calendar's traffic-aware leg minutes, kept for invoicing
 *         (billing/calendar-travel-minutes.js, migration 090). Own calendar only.
 *
 * The calendar sends a day's computed travel legs; travel-outlook-sync.js makes
 * the user's Outlook calendar match (create / move / delete, never duplicate).
 * Only accounts that schedule their own diary; Outlook writes stay behind
 * ENABLE_OUTLOOK_WRITE, and the mirror itself behind ENABLE_TRAVEL_OUTLOOK_SYNC.
 * Nothing goes to Splose. Logs carry counts only.
 */

const express = require('express');
const db = require('./database');
const outlookApi = require('./outlook-oauth');
const sync = require('./travel-outlook-sync');
const { requireAuth, requireAnyPermission } = require('./permissions');

const router = express.Router();
router.use('/api/travel/outlook-sync', requireAuth, requireAnyPermission('manage_own_schedule', 'manage_all_schedules'));
router.use('/api/travel/calendar-minutes', requireAuth, requireAnyPermission('manage_own_schedule', 'manage_all_schedules'));

router.put('/api/travel/calendar-minutes', async (req, res) => {
  try {
    const r = await require('./billing/calendar-travel-minutes').recordDays(db.pool, req.session.userId, req.body && req.body.days);
    res.status(r.status).json(r.body);
  } catch (e) {
    console.error('Calendar travel minutes error:', e && e.message);
    res.status(500).json({ error: 'Could not record travel minutes' });
  }
});

/* GET /api/travel/calendar-minutes?from=YYYY-MM-DD&to=YYYY-MM-DD — the frozen
   legs of the caller's own PAST days (owner, 6 Dec 2026: travel is fixed once
   its day has passed). The calendar draws a past day with these minutes, so
   it shows exactly what is invoiced. Today's legs already driven are returned
   too (owner, 12 Dec 2026: frozen on arrival). At most 42 days; the rest of
   today and later days are live. */
const YMD = /^\d{4}-\d{2}-\d{2}$/;
router.get('/api/travel/calendar-minutes', async (req, res) => {
  try {
    const from = String(req.query.from || ''), to = String(req.query.to || '');
    const ok = d => YMD.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
    if (!ok(from) || !ok(to) || from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 42) {
      return res.status(400).json({ error: 'from and to must be dates no more than 42 days apart' });
    }
    const days = await require('./billing/calendar-travel-minutes').loadFrozen(db.pool, req.session.userId, from, to);
    res.json({ days });
  } catch (e) {
    console.error('Frozen travel minutes error:', e && e.message);
    res.status(500).json({ error: 'Could not load travel minutes' });
  }
});

const deps = (userId) => ({
  pool: db.pool,
  outlook: outlookApi,
  getAccessToken: async () => require('./routes').getValidAccessToken(await db.getUser(userId)),
});
function logDay(date, body) {
  if (body && (body.created || body.updated || body.removed || body.failed)) {
    console.log(`🚗 Travel → Outlook ${date}: +${body.created} ~${body.updated} -${body.removed}${body.failed ? ' failed ' + body.failed : ''}`);
  }
}
// A thrown sync error as the answer the caller sees — never internal detail.
function errorAnswer(err) {
  if (err && err.code === 'FEATURE_DISABLED') return { status: 403, body: { error: 'Outlook write-back is turned off', code: 'feature_disabled' } };
  if (err && /Outlook not connected|re-authenticate/i.test(err.message || '')) return { status: 409, body: { error: 'Connect Outlook to sync travel', code: 'outlook_not_connected' } };
  console.error('Travel → Outlook sync error:', err && err.message);
  return { status: 500, body: { error: 'Could not sync travel to Outlook' } };
}

router.put('/api/travel/outlook-sync', async (req, res) => {
  try {
    const userId = req.session.userId;
    const result = await sync.syncDay(deps(userId), userId, req.body);
    logDay(req.body && req.body.date, result.body);
    res.status(result.status).json(result.body);
  } catch (err) {
    const a = errorAnswer(err);
    res.status(a.status).json(a.body);
  }
});

/* PUT /api/travel/outlook-sync/batch  { days: [<day body>, …] } — a week's
   ready days in one request (T-08). Each day is the single-day sync above,
   guards and all; the answer lists each day's own status and body. */
router.put('/api/travel/outlook-sync/batch', async (req, res) => {
  try {
    const userId = req.session.userId;
    const r = await sync.syncDays(deps(userId), userId, req.body);
    if (!r.results) return res.status(r.status).json(r.body);
    const results = r.results.map(x => {
      if (!x.error) { logDay(x.date, x.body); return { date: x.date, status: x.status, body: x.body }; }
      const a = errorAnswer(x.error);
      return { date: x.date, status: a.status, body: a.body };
    });
    res.json({ results });
  } catch (err) {
    const a = errorAnswer(err);
    res.status(a.status).json(a.body);
  }
});

module.exports = router;

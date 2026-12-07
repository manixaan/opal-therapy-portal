'use strict';

/**
 * CONTRACTOR TIMESHEETS — routes (migration 102, 3 Dec 2026). See timesheets.js.
 *
 * Therapist (her own sheets only; the Contractor / Full time switch decides access):
 *   GET    /api/timesheets/me                       { access, timesheets[] }
 *   GET    /api/timesheets/me/week?date=YYYY-MM-DD  open (create + refill) that week — Contractor; Full time only an open sheet;
 *                                                    never a week that has not started yet (Perth) — TIMESHEETS-4
 *   GET    /api/timesheets/:id                      one sheet (hers; the owner may open any)
 *   PUT    /api/timesheets/:id/lines/:lineId/days/:day   { hours }
 *   POST   /api/timesheets/:id/lines                { clientId|null, activity }
 *   DELETE /api/timesheets/:id/lines/:lineId        a line she added
 *   POST   /api/timesheets/:id/submit | /revoke
 *
 * Owner:
 *   GET    /api/timesheets/review                   everything submitted (revoked included, greyed in the UI)
 *   GET    /api/timesheets/user/:userId             one person's full history, before and after the switch
 *   POST   /api/timesheets/:id/approve | /reject { comment? } | /unapprove
 *   PATCH  /api/admin/users/:id/employment-type     { employmentType: 'contractor' | 'full_time' }
 *
 * Only the therapist may submit or revoke her own sheet — not even the owner.
 * Only the owner may approve, reject or unapprove. Every transition is audited
 * (ids and statuses only — never hours or comments).
 *
 * Every transition also leaves one in-portal notification (TIMESHEETS-7, no
 * email): submit/revoke → the practice's owners; approve/reject (with the
 * reason)/unapprove → the staff member. Read and marked read through the
 * existing /api/notifications routes (app-routes.js), scoped to the caller.
 */

const express = require('express');
const router = express.Router();
const db = require('./database');
const { requireAuth, requireRole } = require('./permissions');
const TS = require('./timesheets');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.use('/api/timesheets', requireAuth);

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
  console.error('Timesheet error:', err.message);
  if (!res.headersSent) res.status(500).json({ error: 'Could not load the timesheet' });
});

const isOwner = req => req.user && req.user.role === 'owner';

async function inTx(fn) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function audit(req, action, sheet, extra = {}) {
  return db.logAuditEvent({
    actorUserId: req.user.id, action: `timesheet.${action}`, targetType: 'timesheet', targetId: sheet.id,
    ipAddress: req.ip, metadata: { userId: sheet.user_id, weekStart: String(sheet.week_start).slice(0, 10), ...extra },
  }).catch(() => {});
}

/**
 * May the caller see this sheet? The owner: always. The therapist: only her
 * own, and only while the switch allows it (Full time with nothing open →
 * no access at all; Full time with an open sheet → only her open sheets:
 * pending, rejected or revoked, so she can amend and resubmit — TIMESHEETS-1).
 */
async function gate(req, sheet) {
  if (!sheet) return { status: 404, error: 'Timesheet not found' };
  if (isOwner(req)) {
    if (req.user.organisation_id && sheet.organisation_id && String(sheet.organisation_id) !== String(req.user.organisation_id)) {
      return { status: 404, error: 'Timesheet not found' };
    }
    return { ok: true, owner: true };
  }
  if (String(sheet.user_id) !== String(req.user.id)) return { status: 404, error: 'Timesheet not found' };
  const me = await TS.loadPerson(db.pool, req.user.id);
  if (!me || me.access === 'none') return { status: 403, error: 'Timesheets are not available for your account' };
  if (me.access === 'pending-only' && !TS.OPEN_STATUSES.includes(sheet.status)) return { status: 403, error: 'Timesheets are not available for your account' };
  return { ok: true, owner: false, me };
}

const fail = (res, r) => res.status(r.status).json(r.code ? { error: r.error, code: r.code } : { error: r.error });

// ── Therapist ────────────────────────────────────────────────────────────────

router.get('/api/timesheets/me', safe(async (req, res) => {
  const me = await TS.loadPerson(db.pool, req.user.id);
  if (!me || me.access === 'none') return res.json({ access: 'none', timesheets: [] });
  const timesheets = await TS.listForUser(db.pool, me.id, me.access === 'pending-only' ? { statuses: TS.OPEN_STATUSES } : {});
  res.json({ access: me.access, currentWeekStart: TS.currentWeekStart(), activities: TS.ACTIVITIES, overheadActivities: TS.OVERHEAD_ACTIVITIES, timesheets });
}));

router.get('/api/timesheets/me/week', safe(async (req, res) => {
  const me = await TS.loadPerson(db.pool, req.user.id);
  if (!me || me.access === 'none') return res.status(403).json({ error: 'Timesheets are not available for your account' });
  const weekStart = TS.weekStartOf(req.query.date);
  if (!weekStart) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  // TIMESHEETS-4: a week that has not started yet (Perth) never opens — not even an
  // existing sheet, and nothing is created for it.
  if (TS.isFutureWeek(weekStart)) return fail(res, TS.futureWeekError(weekStart, 'opened'));
  if (me.access !== 'full') {
    // Full time with an open sheet: only an existing open sheet opens (never a new week).
    // A rejected or revoked one is hers to amend, so it follows the calendar like any editable sheet.
    const { rows: [s] } = await db.pool.query(
      `SELECT id FROM timesheets WHERE user_id = $1 AND week_start = $2 AND status = ANY($3::text[])`, [me.id, weekStart, TS.OPEN_STATUSES]);
    if (!s) return res.status(403).json({ error: 'Timesheets are not available for your account' });
    const timesheet = await inTx(async c => TS.refreshIfEditable(c, await TS.sheetById(c, s.id, { forUpdate: true })));
    return res.json({ timesheet });
  }
  const timesheet = await inTx(c => TS.openWeek(c, me, weekStart));
  res.json({ timesheet });
}));

// ── Owner (declared before /:id so the literal paths win) ────────────────────

router.get('/api/timesheets/review', requireRole('owner'), safe(async (req, res) => {
  res.json({ timesheets: await TS.listForReview(db.pool, req.user.organisation_id) });
}));

router.get('/api/timesheets/user/:userId', requireRole('owner'), safe(async (req, res) => {
  if (!UUID_RE.test(String(req.params.userId))) return res.status(404).json({ error: 'Not found' });
  const person = await TS.loadPerson(db.pool, req.params.userId);
  if (!person || (req.user.organisation_id && person.organisation_id && String(person.organisation_id) !== String(req.user.organisation_id))) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.json({
    user: { id: person.id, name: person.name, employmentType: person.employment_type },
    timesheets: await TS.listForUser(db.pool, person.id),
  });
}));

// ── One sheet ────────────────────────────────────────────────────────────────

router.get('/api/timesheets/:id', safe(async (req, res) => {
  const sheet = await TS.sheetById(db.pool, req.params.id);
  const g = await gate(req, sheet);
  if (!g.ok) return fail(res, g);
  // TIMESHEETS-4: she cannot open a week that has not started yet; the owner can still look.
  if (!g.owner && TS.isFutureWeek(sheet.week_start)) return fail(res, TS.futureWeekError(sheet.week_start, 'opened'));
  // Her own editable sheet follows the calendar; the owner's view never rewrites it.
  const timesheet = g.owner ? await TS.shaped(db.pool, sheet)
    : await inTx(async c => TS.refreshIfEditable(c, await TS.sheetById(c, sheet.id, { forUpdate: true })));
  res.json({ timesheet });
}));

/**
 * Therapist-only edit wrapper: her own sheet, inside one transaction holding the sheet's row lock.
 * A week that has not started yet cannot be changed (TIMESHEETS-4) unless `allowFuture`
 * (revoke: a future sheet submitted before the rule can still be taken back).
 */
function ownEdit(fn, { allowFuture = false, verb = 'changed' } = {}) {
  return safe(async (req, res) => {
    const pre = await TS.sheetById(db.pool, req.params.id);
    const g = await gate(req, pre);
    if (!g.ok) return fail(res, g);
    if (g.owner) return res.status(403).json({ error: 'Only the therapist can change her own timesheet' });
    if (!allowFuture && TS.isFutureWeek(pre.week_start)) return fail(res, TS.futureWeekError(pre.week_start, verb));
    const out = await inTx(async c => {
      const sheet = await TS.sheetById(c, pre.id, { forUpdate: true });
      const r = await fn(c, sheet, req);
      if (!r.ok) return r;
      return { ...r, timesheet: await TS.shaped(c, await TS.sheetById(c, sheet.id)), sheet };
    });
    if (!out.ok) return fail(res, out);
    if (out.audit) await audit(req, out.audit, out.sheet, { status: out.status });
    res.json({ ok: true, timesheet: out.timesheet, ...(out.lineId ? { lineId: out.lineId } : {}) });
  });
}

router.put('/api/timesheets/:id/lines/:lineId/days/:day', ownEdit(async (c, sheet, req) => {
  const hours = req.body && req.body.hours;
  // TIMESHEETS-5: a day's total across all lines is capped at 24 h (checked only on an editable sheet).
  if (TS.EDITABLE.has(sheet.status)) {
    const over = await TS.dayCapProblem(c, sheet, req.params.lineId, req.params.day, hours);
    if (over) return over;
  }
  return TS.setCell(c, sheet, req.params.lineId, req.params.day, hours);
}));

router.post('/api/timesheets/:id/lines', ownEdit((c, sheet, req) => TS.addLine(c, sheet, req.body || {})));

router.delete('/api/timesheets/:id/lines/:lineId', ownEdit((c, sheet, req) => TS.deleteLine(c, sheet, req.params.lineId)));

router.post('/api/timesheets/:id/submit', ownEdit(async (c, sheet, req) => {
  // The owner's timesheet rules (7 Dec 2026) are checked on what is stored, under
  // the sheet's row lock, and only once the status itself allows a submit (a
  // pending sheet stays a 409). A rejected or revoked sheet that breaks a rule
  // cannot be resubmitted until it is corrected.
  if (TS.TRANSITIONS.submit.from.includes(sheet.status)) {
    const problem = TS.submitProblem(await TS.shaped(c, sheet));
    if (problem) return problem;
  }
  const r = await TS.transition(c, sheet, 'submit', req.user.id);
  return r.ok ? { ...r, audit: 'submitted' } : r;
}, { verb: 'submitted' }));

router.post('/api/timesheets/:id/revoke', ownEdit(async (c, sheet, req) => {
  const r = await TS.transition(c, sheet, 'revoke', req.user.id);
  return r.ok ? { ...r, audit: 'revoked' } : r;
}, { allowFuture: true }));

for (const action of ['approve', 'reject', 'unapprove']) {
  router.post(`/api/timesheets/:id/${action}`, requireRole('owner'), safe(async (req, res) => {
    const pre = await TS.sheetById(db.pool, req.params.id);
    const g = await gate(req, pre);
    if (!g.ok) return fail(res, g);
    const out = await inTx(async c => {
      const sheet = await TS.sheetById(c, pre.id, { forUpdate: true });
      const r = await TS.transition(c, sheet, action, req.user.id, { comment: req.body && req.body.comment });
      if (!r.ok) return r;
      return { ...r, sheet, timesheet: await TS.shaped(c, await TS.sheetById(c, sheet.id)) };
    });
    if (!out.ok) return fail(res, out);
    await audit(req, { approve: 'approved', reject: 'rejected', unapprove: 'unapproved' }[action], out.sheet, { status: out.status });
    res.json({ ok: true, timesheet: out.timesheet });
  }));
}

// ── The Contractor / Full time switch ────────────────────────────────────────

// ACCOUNTS-12 (owner decision, 7 Dec 2026): only a therapist may be a
// Contractor. Every other role (admin, read_only, pre_employee, owner) and a
// deactivated account is refused with 409 contractor_therapists_only. The
// owner is never switched either way (owners have no timesheet). Switching
// anyone else to Full time stays allowed, so a person who is already a
// non-therapist Contractor (set before this rule, or a contractor therapist
// whose role later changed) is left exactly as stored until the owner moves
// them to Full time — nothing is rewritten behind her back.
router.patch('/api/admin/users/:id/employment-type', requireAuth, requireRole('owner'), safe(async (req, res) => {
  const { id } = req.params;
  const type = req.body && req.body.employmentType;
  if (!UUID_RE.test(String(id))) return res.status(404).json({ error: 'User not found' });
  if (!['contractor', 'full_time'].includes(type)) return res.status(400).json({ error: 'employmentType must be contractor or full_time' });
  const orgId = req.user.organisation_id || null;
  const { rows: [target] } = await db.pool.query(
    `SELECT id, role, account_status, is_active FROM users
      WHERE id = $1 AND ($2::uuid IS NULL OR organisation_id = $2)`, [id, orgId]);
  if (!target) return res.status(404).json({ error: 'User not found' });
  const refuse = (code, error) => res.status(409).json({ error, code });
  if (target.role === 'owner') return refuse('owner_has_no_employment_type', 'An owner has no employment type');
  const deactivated = target.account_status === 'deactivated' || target.is_active === false;
  if (type === 'contractor' && (target.role !== 'therapist' || deactivated)) {
    return refuse('contractor_therapists_only', deactivated
      ? 'A deactivated account cannot be made a Contractor'
      : 'Only a therapist can be a Contractor');
  }
  // Re-check the rule in the write itself, so a role change or deactivation
  // racing this request cannot slip a non-therapist through.
  const { rows: [u] } = await db.pool.query(
    `UPDATE users SET employment_type = $1, updated_at = NOW()
      WHERE id = $2 AND role <> 'owner' AND ($3::uuid IS NULL OR organisation_id = $3)
        AND ($1 <> 'contractor' OR (role = 'therapist' AND is_active IS NOT FALSE
             AND account_status IS DISTINCT FROM 'deactivated'))
      RETURNING id, employment_type`, [type, id, orgId]);
  if (!u) return refuse('contractor_therapists_only', 'Only a therapist can be a Contractor');
  await db.logAuditEvent({
    actorUserId: req.user.id, action: 'user.employment_type_changed', targetType: 'user', targetId: id,
    ipAddress: req.ip, metadata: { employmentType: type },
  }).catch(() => {});
  res.json({ ok: true, user: { id: u.id, employmentType: u.employment_type } });
}));

module.exports = router;

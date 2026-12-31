'use strict';

/**
 * CHARGES AN OWNER APPROVES (owner, 31 Dec 2026)
 *
 *   NO_SHOW_CHARGED         A session marked "Did not attend" is billed. An
 *                           owner's own session is flagged only (WARNING); any
 *                           other practitioner's holds its invoice (BLOCKING).
 *   CANCELLED_TRAVEL_CHARGED  Provider travel on a charged cancellation. It
 *                           stays on the invoice and always holds it.
 *
 * A held invoice cannot be finalised, emailed, texted, marked sent or copied to
 * Xero (invoice-lifecycle.js blockingItems / assertNotHeld). Only the owner role
 * approves; the approval is the item closed as DISMISSED, and covers exactly the
 * amount approved: the amount is in the item's key, so another amount asks again.
 *
 * What needs approval is read from the invoice's own lines and the calendar as
 * they are now, so the send guard asks here too and never relies on a run
 * having already raised the item.
 */

const M = require('./money');
const S = require('./session-billing');
const Issues = require('./billing-issues');
const { recordAudit } = require('./billing-audit');

const TYPES = Object.freeze(['NO_SHOW_CHARGED', 'CANCELLED_TRAVEL_CHARGED']);
const TRAVEL_OFF_REASON = 'Travel not charged on this cancellation';

function err(status, message, code) { return Object.assign(new Error(message), { status, code }); }

const money = cents => '$' + M.fromCents(cents);

/** One event's lines on one invoice → the item it needs, or null. Pure. */
function itemFor(r) {
  const cancelled = String(r.event_status || '').toLowerCase() === 'cancelled';
  const who = r.practitioner_name || 'the practitioner';
  const client = r.client_name || 'The client';
  const base = { eventId: r.event_id, clientId: r.client_id, practitionerId: r.practitioner_id, invoiceId: r.invoice_id, serviceDate: r.service_date };
  const when = S.displayDate(r.service_date);
  if (cancelled) {
    const cents = M.toCents(r.travel_amount || 0);
    if (!r.charged || !(cents > 0)) return null;
    return { type: 'CANCELLED_TRAVEL_CHARGED', severity: 'BLOCKING', extraKey: String(cents), ...base,
      message: `${client} is charged ${money(cents)} travel for a session with ${who} that was cancelled on ${when}. `
        + (r.travel_started ? 'It was recorded that travel had started. ' : 'It was not recorded that travel had started. ')
        + 'An owner must approve it before this invoice can go out.',
      fixTarget: { kind: 'owner_approval', eventId: r.event_id, date: r.service_date, amount: M.fromCents(cents), travelStarted: !!r.travel_started } };
  }
  if (r.attendance !== 'DID_NOT_ATTEND') return null;
  const cents = M.toCents(r.session_amount || 0);
  if (!(cents > 0)) return null;
  const own = r.practitioner_role === 'owner';
  return { type: 'NO_SHOW_CHARGED', severity: own ? 'WARNING' : 'BLOCKING', extraKey: `${cents}${own ? '|own' : ''}`, ...base,
    message: `${client} did not attend ${who}’s session on ${when} and is charged ${money(cents)} for it.`
      + (own ? ' Check that this is right.' : ' An owner must approve it before this invoice can go out.'),
    fixTarget: { kind: 'owner_approval', eventId: r.event_id, date: r.service_date, amount: M.fromCents(cents) } };
}

/** Every item the unsent invoices of the organisation (or one invoice) call for now. */
async function wanted(q, { orgId = null, invoiceId = null }) {
  const { UPDATABLE_SQL } = require('./invoice-generation');
  const { rows } = await q.query(
    `SELECT i.id AS invoice_id, i.organisation_id, l.calendar_event_id::text AS event_id, l.client_id,
            to_char(MIN(l.service_date), 'YYYY-MM-DD') AS service_date,
            SUM(l.amount) FILTER (WHERE l.component = 'SESSION') AS session_amount,
            SUM(l.amount) FILTER (WHERE l.component IN ('TRAVEL_LABOUR','TRAVEL_KM')) AS travel_amount,
            e.status AS event_status, ceb.attendance, u.id AS practitioner_id, u.name AS practitioner_name, u.role AS practitioner_role,
            COALESCE(bp.participant_name, i.client_name, e.client_name) AS client_name,
            (e.custom_metadata->'cancellation'->>'charge') = 'true' AS charged,
            (e.custom_metadata->'cancellation'->>'travelStarted') = 'true' AS travel_started
       FROM invoices i
       JOIN invoice_lines l ON l.invoice_id = i.id AND l.line_status = 'ACTIVE' AND l.component IN ('SESSION','TRAVEL_LABOUR','TRAVEL_KM')
       JOIN events e ON e.id = l.calendar_event_id
       JOIN users u ON u.id = e.user_id
       LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
       LEFT JOIN billing_profiles bp ON bp.organisation_id = i.organisation_id AND bp.client_id = l.client_id
      WHERE ${invoiceId ? 'i.id = $1' : 'i.organisation_id = $1'} AND ${UPDATABLE_SQL('i')}
        AND COALESCE(e.is_deleted, FALSE) = FALSE
        AND (ceb.attendance = 'DID_NOT_ATTEND' OR LOWER(COALESCE(e.status, '')) = 'cancelled')
      GROUP BY i.id, e.id, u.id, ceb.attendance, bp.participant_name, l.calendar_event_id, l.client_id`, [invoiceId || orgId]);
  const c = new Issues.IssueCollector();
  let org = orgId;
  for (const r of rows) {
    org = r.organisation_id;
    const it = itemFor(r);
    if (it) { const { type, ...fields } = it; c.raise(type, fields); }
  }
  return { orgId: org, items: c.list() };
}

/** Labels of the charges on this invoice still waiting for an owner. Read only. */
async function waitingOn(q, invoiceId) {
  const { orgId, items } = await wanted(q, { invoiceId });
  const blocking = items.filter(i => i.severity === 'BLOCKING');
  if (!blocking.length) return [];
  const { rows } = await q.query(
    `SELECT dedupe_key FROM billing_issues WHERE organisation_id = $1 AND status = 'DISMISSED' AND dedupe_key = ANY($2::text[])`,
    [orgId, blocking.map(i => i.dedupeKey)]);
  const approved = new Set(rows.map(r => r.dedupe_key));
  return blocking.filter(i => !approved.has(i.dedupeKey)).map(i => i.type);
}

/** Raise what is wanted now, close what no longer is. Runs in the caller's transaction. */
async function sync(tx, orgId, { runId = null } = {}) {
  const { items } = await wanted(tx, { orgId });
  for (const it of items) await Issues.upsertIssue(tx, orgId, runId, it);
  await tx.query(
    `UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(), resolution_note = 'No longer charged at this amount'
      WHERE organisation_id = $1 AND status = 'OPEN' AND issue_type = ANY($2::text[]) AND NOT (dedupe_key = ANY($3::text[]))`,
    [orgId, TYPES, items.map(i => i.dedupeKey)]);
  return items;
}

/** The owner's yes to one open item. The caller has checked the role. */
async function approve(tx, { orgId, userId, issueId }) {
  const { rows: [it] } = await tx.query(
    `UPDATE billing_issues SET status = 'DISMISSED', resolved_at = NOW(), resolved_by_user_id = $3, resolution_note = 'Approved by an owner'
      WHERE id = $1 AND organisation_id = $2 AND status = 'OPEN' AND issue_type = ANY($4::text[])
      RETURNING id, issue_type, invoice_id, calendar_event_id::text AS event_id, fix_target`, [issueId, orgId, userId, TYPES]);
  if (!it) throw err(409, 'This item has changed or is already answered. Reload Needs attention.', 'ALREADY_FIXED');
  await recordAudit(tx, { orgId, actorUserId: userId, action: 'billing.charge_approved', entityType: 'billing_issue', entityId: it.id, invoiceId: it.invoice_id,
    after: { issueType: it.issue_type, eventId: it.event_id, amount: it.fix_target && it.fix_target.amount } });
  return it;
}

/** Take the travel of a charged cancellation off its draft. */
async function removeTravel(tx, { orgId, userId, issue }) {
  const { rows: [inv] } = await tx.query(`SELECT id, status FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [issue.invoice_id, orgId]);
  if (!inv) throw err(404, 'Invoice not found');
  if (!['DRAFT', 'NEEDS_ATTENTION'].includes(inv.status)) throw err(409, 'Revert this invoice to a draft first, then take the travel off', 'INVOICE_LOCKED');
  const { rows } = await tx.query(
    `UPDATE invoice_lines SET line_status = 'REMOVED', removed_reason = '${TRAVEL_OFF_REASON}', removed_by_user_id = $3, removed_at = NOW(), updated_at = NOW()
      WHERE invoice_id = $1 AND calendar_event_id = $2 AND line_status = 'ACTIVE' AND component IN ('TRAVEL_LABOUR','TRAVEL_KM')
      RETURNING id, component, amount`, [inv.id, issue.calendar_event_id, userId]);
  for (const l of rows) {
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: l.id, invoiceId: inv.id,
      before: { status: 'ACTIVE', amount: l.amount, component: l.component }, after: { status: 'REMOVED' }, reason: 'Travel not charged on this cancellation' });
  }
  await require('./quick-fix').refreshTotals(tx, inv.id);
  await sync(tx, orgId);
  return { removed: rows.length };
}

/** Set (or, with null, clear) how a session is marked for billing. Its invoice follows within seconds. */
async function setAttendance(tx, { orgId, userId, eventId, attendance, reason }) {
  const { rows: [before] } = await tx.query(`SELECT attendance, reason FROM calendar_event_billing WHERE event_id = $1 FOR UPDATE`, [eventId]);
  if (attendance == null) await tx.query(`DELETE FROM calendar_event_billing WHERE event_id = $1`, [eventId]);
  else {
    await tx.query(
      `INSERT INTO calendar_event_billing (event_id, organisation_id, attendance, reason, set_by_user_id)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (event_id) DO UPDATE SET attendance = EXCLUDED.attendance,
         reason = EXCLUDED.reason, set_by_user_id = EXCLUDED.set_by_user_id, set_at = NOW()`,
      [eventId, orgId, attendance, reason ? String(reason).slice(0, 1000) : null, userId]);
  }
  // A billed event changing billability flags its drafts / finalised invoices like any source change.
  await tx.query(`SELECT billing_flag_event_change_for($1, 'marked ' || $2)`, [eventId, (attendance || 'unmarked').toLowerCase().replace(/_/g, ' ')]);
  await recordAudit(tx, { orgId, actorUserId: userId, action: 'event.attendance_marked', entityType: 'calendar_event',
    entityId: eventId, before: before || null, after: { attendance: attendance || null }, reason });
}

module.exports = { TRAVEL_OFF_REASON, TYPES, itemFor, wanted, waitingOn, sync, approve, removeTravel, setAttendance };

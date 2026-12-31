'use strict';

/**
 * INVOICE LIFECYCLE + QUERIES
 *
 *   DRAFT / NEEDS_ATTENTION  editable; lines may be overridden (with reason),
 *                            removed, restored or added; may be regenerated.
 *   READY (finalised)        numbers locked; a final PDF is written once and
 *                            never regenerated.
 *   SENT → PART_PAID → PAID  payments recorded; PAID when outstanding = 0.
 *   OVERDUE                  derived for display (sent, past due, owing).
 *   VOID                     lines set VOIDED, which frees their calendar
 *                            claims; "void & reissue" regenerates a fresh
 *                            draft from the same sources.
 * A finalised invoice is never rewritten. Every financial action is audited
 * in the same transaction as the change.
 */

const crypto = require('crypto');
const { pool: defaultPool } = require('../database');
const M = require('./money');
const S = require('./session-billing');
const NIC = require('./ndis-item-codes');
const log = require('../logger').createLogger('invoice-lifecycle');
const BP = require('./billing-profiles');
const { attachTravelSources } = require('./travel-line-source');
const Settings = require('./billing-settings');
const { recordAudit } = require('./billing-audit');
const SB = require('./splose-billing-source');
const PD = require('./payer-directory');
const { renderInvoicePdf } = require('./invoice-pdf');
const storage = require('../storage');
const { ISSUE_EVENT_JOIN, ISSUE_EVENT_COLUMNS } = require('./billing-issues');
const { HELD_LINK } = require('./xero-invoice-push');
const { UPDATABLE_SQL } = require('./invoice-generation');

const EDITABLE_STATUSES = ['DRAFT', 'NEEDS_ATTENTION'];
const FINAL_STATUSES = ['READY', 'SENT', 'PART_PAID', 'PAID'];
/**
 * An invoice is due 7 days after it is issued, always — whatever the client's
 * or payer's payment terms say — and it is issued the day it is first sent
 * (owner, 7 Dec 2026). Drafts show the same: due = issue + 7.
 */
const DUE_DAYS = 7;

function err(status, message, code) { return Object.assign(new Error(message), { status, code }); }
const ymd = v => (v == null ? null : (typeof v === 'string' ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10)));

async function withTx(pool, fn) {
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    const out = await fn(tx);
    await tx.query('COMMIT');
    return out;
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { tx.release(); }
}

/**
 * Wait for an invoicing run of this practice that is saving, and keep the next
 * from saving until this transaction ends. For a change that must reach every
 * open draft: a draft being made at that moment cannot be seen yet. Taken before
 * anything else in the transaction, as a run does, so the two cannot deadlock.
 */
async function holdRuns(tx, orgId) {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext('opal-invoicing:' || $1::text))`, [orgId]);
}

async function lockInvoice(tx, orgId, invoiceId) {
  const { rows: [inv] } = await tx.query(
    `SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
  if (!inv) throw err(404, 'Invoice not found');
  return inv;
}

// ── Queries ────────────────────────────────────────────────────────────────

/**
 * An invoice "needs attention" when its status says so or an open item holds
 * it up — one of its own, or (on an open draft) one for its client not yet
 * tied to an invoice. The card count, the list filter and the "N to fix" pill
 * all use this, so the card's number is what the filter shows (4 Dec 2026).
 */
// The same test as two lookups the indexes can answer (migration 107): its own
// open items, and its client's unattached ones. The two sets never overlap
// (invoice_id = i.id vs invoice_id IS NULL), so counts can simply be added.
const OWN_OPEN = `b.status = 'OPEN' AND b.invoice_id = i.id`;
const CLIENT_OPEN = `b.status = 'OPEN' AND b.invoice_id IS NULL AND b.organisation_id = i.organisation_id AND b.client_id = i.client_id`;
const CLIENT_OPEN_APPLIES = `i.status IN ('DRAFT','NEEDS_ATTENTION') AND i.trip_id IS NULL`;
// An open item about a calendar event whose line sits on an open draft (a
// session whose location or client was removed after it was drafted — audit
// B3, 6 Dec 2026) holds that draft too, even before a run links it. Items the
// client rule above already counts are left out, so the three sets never overlap.
const EVENT_OPEN = `b.status = 'OPEN' AND b.invoice_id IS NULL AND b.organisation_id = i.organisation_id
    AND (i.trip_id IS NOT NULL OR b.client_id IS NULL OR b.client_id <> i.client_id)
    AND b.calendar_event_id IN (SELECT l.calendar_event_id FROM invoice_lines l
                                 WHERE l.invoice_id = i.id AND l.line_status = 'ACTIVE' AND l.calendar_event_id IS NOT NULL)`;
// Every invoice that still follows the calendar — an open draft, or a
// finalised one not sent yet (migration 109) — is held by such an item: a
// session it bills that lost its location is as unbillable on a finalised,
// unsent invoice as on a draft (audit E102).
const EVENT_OPEN_APPLIES = UPDATABLE_SQL('i');
// A client's missing date of birth leaves the item code undecided (early
// intervention by age, owner 7 Dec 2026): it holds every invoice of theirs that
// still follows the calendar — a finalised, unsent one too, never only drafts
// (G3-8: a date cleared after Finalise let a BLOCKING item sit beside a Ready
// invoice that could be sent). Drafts are already counted by CLIENT_OPEN.
const CLIENT_CODE_OPEN = `${CLIENT_OPEN} AND b.issue_type = 'CLIENT_DOB_MISSING'`;
const CLIENT_CODE_APPLIES = `(${UPDATABLE_SQL('i')} AND NOT (${CLIENT_OPEN_APPLIES}))`;
/** Open items on invoice i (own, its client's unattached ones, its lines' events'), optionally only BLOCKING. */
const openItemsSql = (blockingOnly) => {
  const sev = blockingOnly ? ` AND b.severity = 'BLOCKING'` : '';
  return `((SELECT COUNT(*)::int FROM billing_issues b WHERE ${OWN_OPEN}${sev})
    + CASE WHEN ${CLIENT_OPEN_APPLIES} THEN (SELECT COUNT(*)::int FROM billing_issues b WHERE ${CLIENT_OPEN}${sev}) ELSE 0 END
    + CASE WHEN ${EVENT_OPEN_APPLIES} THEN (SELECT COUNT(*)::int FROM billing_issues b WHERE ${EVENT_OPEN}${sev}) ELSE 0 END
    + CASE WHEN ${CLIENT_CODE_APPLIES} THEN (SELECT COUNT(*)::int FROM billing_issues b WHERE ${CLIENT_CODE_OPEN}${sev}) ELSE 0 END)`;
};
/**
 * "Needs attention" is exactly what the pill says (audit B104): an invoice
 * marked so, or one that still follows the calendar (an open draft, or a
 * finalised one not sent and not in Xero) held by an open BLOCKING item. A
 * warning holds nothing; items about a sent invoice, or one Xero may hold,
 * are in the Needs attention list but do not change its pill or this count.
 */
const HELD_SQL = `(${UPDATABLE_SQL('i')} AND ${openItemsSql(true)} > 0)`;
const NEEDS_ATTENTION_SQL = `(i.status = 'NEEDS_ATTENTION' OR ${HELD_SQL})`;
/**
 * The display status: a draft — or a finalised invoice that still follows the
 * calendar — held by an open BLOCKING item is shown and treated as Needs
 * attention everywhere (audit A2/E1/B3/E102): the pill, the greyed Finalise /
 * send, the send list and the server's refusal all agree.
 */
function displayStatusOf(inv, today) {
  if ((inv.status === 'DRAFT' || (inv.status === 'READY' && inv.follows_calendar === true)) && Number(inv.blocking_issues) > 0) return 'NEEDS_ATTENTION';
  return S.displayStatus(inv, today);
}

// Invoice numbers in number order, not text order: INV-10 after INV-9, not beside INV-1 (6 Dec 2026).
const NUMBER_ORDER = "NULLIF(substring(i.invoice_number from '([0-9]+)$'), '')::numeric";
const LIST_SORTS = { number: NUMBER_ORDER, issue: 'i.issue_date', due: 'i.due_date', total: 'i.total', client: 'LOWER(i.client_name)' };

/** A typed search is matched literally: %, _ and backslash are not wildcards (audit E7). */
const likeEscape = s => s.replace(/[\\%_]/g, c => '\\' + c);

async function listInvoices(q, orgId, f = {}, { tz = 'Australia/Perth' } = {}) {
  const params = [orgId];
  const where = ['i.organisation_id = $1'];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  const today = S.todayInTz(tz);
  // Voided invoices leave the list (owner, 3 Dec 2026); the Voided tab asks for status=VOID.
  if (!f.status) where.push(`i.status <> 'VOID'`);
  if (f.status) {
    const statuses = String(f.status).split(',').filter(Boolean);
    const clauses = [];
    for (const st of statuses) {
      if (st === 'OVERDUE') { params.push(today); clauses.push(`(i.status IN ('SENT','PART_PAID') AND i.due_date < $${params.length} AND i.total > i.amount_paid)`); }
      else if (st === 'NEEDS_ATTENTION') clauses.push(NEEDS_ATTENTION_SQL);
      else if (/^[A-Z_]+$/.test(st)) { params.push(st); clauses.push(`i.status = $${params.length}`); }
    }
    if (clauses.length) where.push(`(${clauses.join(' OR ')})`);
  }
  if (f.practitionerId) add(`EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND l.practitioner_user_id = ?::uuid
      AND (l.line_status = 'ACTIVE' OR i.status = 'VOID'))`, f.practitionerId);
  if (f.clientId) add('i.client_id = ?', f.clientId);
  // The invoice(s) carrying a calendar event (the split screen's calendar click, 4 Dec 2026).
  if (f.eventId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(f.eventId))) where.push('FALSE');
    else add(`EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND l.calendar_event_id = ?::uuid AND l.line_status <> 'VOIDED')`, f.eventId);
  }
  if (f.payer) add(`LOWER(i.payer_name) LIKE ? ESCAPE '\\'`, `%${likeEscape(String(f.payer).toLowerCase())}%`);
  if (f.from) add('i.issue_date >= ?::date', f.from);
  if (f.to) add('i.issue_date <= ?::date', f.to);
  // Session date (7 Dec 2026): an invoice with at least one live line for work done in
  // the range — "Prepare selected period" lands on exactly the period it drafted.
  if (f.sessionFrom || f.sessionTo) {
    const conds = [];
    if (f.sessionFrom) { params.push(f.sessionFrom); conds.push(`l.service_date >= $${params.length}::date`); }
    if (f.sessionTo) { params.push(f.sessionTo); conds.push(`l.service_date <= $${params.length}::date`); }
    where.push(`EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND l.line_status = 'ACTIVE' AND ${conds.join(' AND ')})`);
  }
  if (f.dueFrom) add('i.due_date >= ?::date', f.dueFrom);
  if (f.dueTo) add('i.due_date <= ?::date', f.dueTo);
  if (f.payerType && ['PLAN_MANAGER', 'PARTICIPANT', 'NOMINEE', 'OTHER'].includes(f.payerType)) add('i.payer_type = ?', f.payerType);
  // Emailed or not (Sent / Not sent / Send failed).
  if (f.sent === 'sent') where.push(`i.sent_status = 'SENT'`);
  else if (f.sent === 'unsent') where.push(`COALESCE(i.sent_status, '') NOT IN ('SENT', 'SENDING')`);
  else if (f.sent === 'failed') where.push(`i.sent_status = 'FAILED'`);
  // In Xero or not.
  if (f.xero === 'pushed') where.push(`EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = i.id AND xl.state = 'PUSHED')`);
  else if (f.xero === 'failed') where.push(`EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = i.id AND xl.state = 'FAILED')`);
  else if (f.xero === 'none') where.push(`NOT EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = i.id AND xl.state = 'PUSHED')`);
  const minAmt = f.minTotal != null && f.minTotal !== '' ? Number(f.minTotal) : NaN;
  const maxAmt = f.maxTotal != null && f.maxTotal !== '' ? Number(f.maxTotal) : NaN;
  if (Number.isFinite(minAmt)) add('i.total >= ?::numeric', minAmt);
  if (Number.isFinite(maxAmt)) add('i.total <= ?::numeric', maxAmt);
  if (f.trip === 'true' || f.trip === true) where.push('i.trip_id IS NOT NULL');
  if (f.tripId) add('i.trip_id = ?::uuid', f.tripId);
  if (f.mmm) add(`EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND l.mmm_zone = ?::smallint AND l.line_status = 'ACTIVE')`, Number(f.mmm));
  if (f.stale === 'true') where.push('(i.is_stale OR i.source_changed_after_finalise)');
  if (f.q) {
    params.push(`%${likeEscape(String(f.q).toLowerCase().trim())}%`);
    const p = `$${params.length}`;
    where.push(`(LOWER(i.invoice_number) LIKE ${p} ESCAPE '\\' OR LOWER(COALESCE(i.client_name,'')) LIKE ${p} ESCAPE '\\'
                 OR COALESCE(i.ndis_number,'') LIKE ${p} ESCAPE '\\' OR LOWER(COALESCE(i.payer_name,'')) LIKE ${p} ESCAPE '\\')`);
  }
  const sort = LIST_SORTS[f.sort] || 'i.issue_date';
  const dir = f.dir === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.max(1, Math.min(Math.floor(Number(f.limit)) || 200, 1000));
  const offset = Math.max(Number(f.offset) || 0, 0);
  const { rows } = await q.query(
    `SELECT i.id, i.invoice_number, i.client_id, i.client_name, i.ndis_number, i.payer_name, i.payer_type,
            i.practitioner_names, to_char(i.issue_date,'YYYY-MM-DD') AS issue_date, to_char(i.due_date,'YYYY-MM-DD') AS due_date,
            to_char(i.period_start,'YYYY-MM-DD') AS period_start, to_char(i.period_end,'YYYY-MM-DD') AS period_end,
            i.total, i.amount_paid, (i.total - i.amount_paid) AS outstanding, i.status, i.sent_status, i.is_stale,
            i.payer_email, i.email_last_error, i.voided_at, i.void_reason,
            (i.sent_at IS NOT NULL OR i.sms_sent_at IS NOT NULL OR COALESCE(i.email_send_count, 0) > 0
              OR EXISTS (SELECT 1 FROM billing_audit_events a WHERE a.invoice_id = i.id AND a.action = 'invoice.sent')) AS ever_sent,
            (SELECT u.name FROM users u WHERE u.id = i.voided_by_user_id) AS voided_by_name,
            (SELECT r.invoice_number FROM invoices r WHERE r.reissue_of_invoice_id = i.id AND r.status <> 'VOID' ORDER BY r.created_at DESC LIMIT 1) AS replaced_by_number,
            (SELECT xl.state FROM xero_invoice_links xl WHERE xl.invoice_id = i.id) AS xero_state,
            -- The list's Errors column: why a copy failed, and a send or copy that started and never finished.
            (SELECT xl.last_error FROM xero_invoice_links xl WHERE xl.invoice_id = i.id) AS xero_error,
            EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = i.id AND xl.state = 'PENDING' AND xl.updated_at < NOW() - INTERVAL '5 minutes') AS xero_unfinished,
            (i.sent_status = 'SENDING' AND COALESCE(i.email_attempted_at < NOW() - INTERVAL '10 minutes', TRUE)) AS send_unfinished,
            EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = i.id AND ${HELD_LINK('xl')}) AS xero_held,
            i.source_changed_after_finalise, i.trip_id, t.name AS trip_name,
            (SELECT array_agg(DISTINCT l.mmm_zone) FROM invoice_lines l WHERE l.invoice_id = i.id AND l.line_status = 'ACTIVE' AND l.mmm_zone IS NOT NULL) AS mmm_zones,
            ${openItemsSql(false)} AS open_issues, ${openItemsSql(true)} AS blocking_issues, ${UPDATABLE_SQL('i')} AS follows_calendar,
            COUNT(*) OVER() AS total_count
       FROM invoices i LEFT JOIN trips t ON t.id = i.trip_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${sort} ${dir} NULLS LAST, ${NUMBER_ORDER} DESC NULLS LAST, i.invoice_number DESC
      LIMIT ${limit} OFFSET ${offset}`, params);
  // The total is every match, whatever page was asked for (audit E2: an offset past
  // the end used to report 0, so the page could not tell what it was missing).
  let total = rows.length ? Number(rows[0].total_count) : null;
  if (total == null) {
    const { rows: [c] } = await q.query(`SELECT COUNT(*)::int AS n FROM invoices i LEFT JOIN trips t ON t.id = i.trip_id WHERE ${where.join(' AND ')}`, params);
    total = c.n;
  }
  return {
    total, limit, offset,
    invoices: rows.map(r => {
      const { total_count, ...rest } = r;
      return { ...rest, display_status: displayStatusOf(r, today) };
    }),
  };
}

async function invoiceCounts(q, orgId, { tz = 'Australia/Perth' } = {}) {
  const today = S.todayInTz(tz);
  const { rows: [r] } = await q.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'DRAFT')::int AS draft,
            COUNT(*) FILTER (WHERE ${NEEDS_ATTENTION_SQL})::int AS needs_attention,
            COUNT(*) FILTER (WHERE status = 'READY')::int AS ready,
            COUNT(*) FILTER (WHERE status = 'SENT')::int AS sent,
            COUNT(*) FILTER (WHERE status = 'PART_PAID')::int AS part_paid,
            COUNT(*) FILTER (WHERE status = 'PAID')::int AS paid,
            COUNT(*) FILTER (WHERE status = 'VOID')::int AS void,
            COUNT(*) FILTER (WHERE is_stale AND status IN ('DRAFT','NEEDS_ATTENTION'))::int AS stale,
            COUNT(*) FILTER (WHERE status IN ('SENT','PART_PAID') AND due_date < $2 AND total > amount_paid)::int AS overdue,
            COALESCE(SUM(total - amount_paid) FILTER (WHERE status IN ('READY','SENT','PART_PAID')), 0) AS outstanding,
            -- Each figure matches the list its card opens (audit E4, 6 Dec 2026): the Drafts
            -- value is the Draft list's; open_drafts is the Draft + Needs-attention list.
            COALESCE(SUM(total) FILTER (WHERE status = 'DRAFT'), 0) AS draft_value,
            COUNT(*) FILTER (WHERE status IN ('DRAFT','NEEDS_ATTENTION'))::int AS open_drafts,
            -- Every open item the Needs attention list shows, and how many of them block (audit B8).
            (SELECT COUNT(*)::int FROM billing_issues b WHERE b.organisation_id = $1 AND b.status = 'OPEN') AS open_issues,
            (SELECT COUNT(*)::int FROM billing_issues b WHERE b.organisation_id = $1 AND b.status = 'OPEN' AND b.severity = 'BLOCKING') AS blocking_issues
       FROM invoices i WHERE organisation_id = $1`, [orgId, today]);
  return r;
}

async function getInvoiceDetail(q, orgId, invoiceId, { tz = 'Australia/Perth' } = {}) {
  const { rows: [inv] } = await q.query(
    `SELECT i.*, to_char(i.issue_date,'YYYY-MM-DD') AS issue_date, to_char(i.due_date,'YYYY-MM-DD') AS due_date,
            to_char(i.period_start,'YYYY-MM-DD') AS period_start, to_char(i.period_end,'YYYY-MM-DD') AS period_end,
            (i.total - i.amount_paid) AS outstanding, t.name AS trip_name,
            fu.name AS finalised_by_name, vu.name AS voided_by_name,
            ri.invoice_number AS reissue_of_number,
            (SELECT r.invoice_number FROM invoices r WHERE r.reissue_of_invoice_id = i.id ORDER BY r.created_at DESC LIMIT 1) AS reissued_as_number,
            (SELECT r.id FROM invoices r WHERE r.reissue_of_invoice_id = i.id ORDER BY r.created_at DESC LIMIT 1) AS reissued_as_id,
            ${UPDATABLE_SQL('i')} AS follows_calendar,
            xl.state AS xero_state, COALESCE(${HELD_LINK('xl')}, FALSE) AS xero_held, (xl.xero_invoice_id IS NOT NULL) AS xero_copy_known, xl.xero_status, xl.last_error AS xero_error, xl.pushed_at AS xero_pushed_at, xl.payments_synced_at AS xero_payments_synced_at
       FROM invoices i LEFT JOIN trips t ON t.id = i.trip_id
       LEFT JOIN xero_invoice_links xl ON xl.invoice_id = i.id
       LEFT JOIN users fu ON fu.id = i.finalised_by_user_id LEFT JOIN users vu ON vu.id = i.voided_by_user_id
       LEFT JOIN invoices ri ON ri.id = i.reissue_of_invoice_id
      WHERE i.id = $1 AND i.organisation_id = $2`, [invoiceId, orgId]);
  if (!inv) return null;
  // The four reads are independent: run them side by side, not one after another.
  const [{ rows: lines }, { rows: payments }, { rows: documents }, { rows: issues }] = await Promise.all([q.query(
    `SELECT l.*, to_char(l.service_date,'YYYY-MM-DD') AS service_date, u.name AS practitioner_name,
            e.title AS event_title, e.start_time AS event_start, e.end_time AS event_end, e.is_deleted AS event_deleted,
            tba.day_total_minutes, tba.day_total_km, tba.sessions_in_day, tba.allocated_minutes_before_cap,
            tba.cap_minutes, tba.cap_applied, tba.claimable_minutes, tba.travel_rate, tba.allocated_km,
            tba.vehicle_rate_per_km, tba.legs AS travel_legs, tba.return_payable
       FROM invoice_lines l
       LEFT JOIN users u ON u.id = l.practitioner_user_id
       LEFT JOIN events e ON e.id = l.calendar_event_id
       LEFT JOIN travel_billing_allocations tba ON tba.id = l.travel_allocation_id
      WHERE l.invoice_id = $1 ORDER BY ${S.LINE_ORDER_SQL('l')}`, [invoiceId]),
  q.query(
    `SELECT p.id, p.amount, to_char(p.paid_on,'YYYY-MM-DD') AS paid_on, p.method, p.reference, p.created_at, p.reversed_at, p.reverse_reason, u.name AS recorded_by
       FROM invoice_payments p LEFT JOIN users u ON u.id = p.recorded_by_user_id
      WHERE p.invoice_id = $1 ORDER BY p.paid_on, p.created_at`, [invoiceId]),
  q.query(
    `SELECT id, version, is_final, file_name, byte_size, sha256, generated_at FROM invoice_documents
      WHERE invoice_id = $1 ORDER BY version DESC`, [invoiceId]),
  q.query(
    `SELECT b.id, b.issue_type, b.severity, b.message, b.fix_target, b.created_at, b.client_id, b.calendar_event_id,
            to_char(b.service_date,'YYYY-MM-DD') AS service_date, ${ISSUE_EVENT_COLUMNS}
       FROM billing_issues b ${ISSUE_EVENT_JOIN}
      WHERE b.status = 'OPEN' AND (b.invoice_id = $1 OR (b.organisation_id = $2 AND b.client_id = $3
            AND (b.issue_type IN ('CLIENT_MISSING_PAYER','NDIS_NUMBER_MISSING','CLIENT_DOB_MISSING')
                 -- on an open draft, every item for the client not yet tied to an invoice
                 OR ($4::boolean AND b.invoice_id IS NULL)))
            -- on an invoice that follows the calendar, every unattached item about an event one of its lines bills
            OR (EXISTS (SELECT 1 FROM invoices i WHERE i.id = $1 AND ${EVENT_OPEN_APPLIES}) AND b.invoice_id IS NULL AND b.organisation_id = $2
                AND b.calendar_event_id IN (SELECT l.calendar_event_id FROM invoice_lines l
                                             WHERE l.invoice_id = $1 AND l.line_status = 'ACTIVE' AND l.calendar_event_id IS NOT NULL)))
      ORDER BY b.created_at DESC`, [invoiceId, orgId, inv.client_id, ['DRAFT', 'NEEDS_ATTENTION'].includes(inv.status) && !inv.trip_id])]);
  // Travel lines: the drive itself, timed — not the session that carries the claim.
  await attachTravelSources(q, lines);
  // A line whose session an open blocking item holds (no location, a place
  // nobody can find, no client…) is named as held, with the item's words: it is
  // what the calendar said before, not a price the calendar now gives (audit B202).
  const holding = new Map();
  const approvals = new Map();   // event → a charge waiting for an owner, shown on the line it is about (31 Dec 2026)
  for (const b of issues) {
    if (b.severity !== 'BLOCKING' || !b.calendar_event_id) continue;
    const into = require('./owner-approval').TYPES.includes(b.issue_type) ? approvals : holding;
    if (!into.has(String(b.calendar_event_id))) into.set(String(b.calendar_event_id), b);
  }
  for (const l of lines) {
    const a = l.calendar_event_id ? approvals.get(String(l.calendar_event_id)) : null;
    const about = a && (a.issue_type === 'NO_SHOW_CHARGED' ? l.component === 'SESSION' : /^TRAVEL_/.test(l.component)) ? a : null;
    const b = l.line_status === 'ACTIVE' && l.calendar_event_id ? holding.get(String(l.calendar_event_id)) || about : null;
    l.held_by_issue = b ? { id: b.id, type: b.issue_type, message: b.message } : null;
  }
  const today = S.todayInTz(tz);
  const blocking = issues.filter(b => b.severity === 'BLOCKING').length;
  const withCount = { ...inv, open_issues: issues.length, blocking_issues: blocking };
  return { invoice: { ...withCount, display_status: displayStatusOf(withCount, today), hand_changes: handChanges(lines) }, lines, payments, documents, issues };
}

// ── Draft editing ──────────────────────────────────────────────────────────

async function refreshTotals(tx, invoiceId) {
  const { rows: lines } = await tx.query(`SELECT amount, gst_amount, line_status FROM invoice_lines WHERE invoice_id = $1`, [invoiceId]);
  const t = S.invoiceTotals(lines);
  await tx.query(`UPDATE invoices SET subtotal = $2, gst_total = $3, total = $4, updated_at = NOW() WHERE id = $1`,
    [invoiceId, M.fromCents(t.subtotalCents), M.fromCents(t.gstCents), M.fromCents(t.totalCents)]);
  return t;
}

// Upper bounds a typed line may carry (audit A4): a clear refusal, never a database overflow.
const MAX_UNIT_CENTS = 10000000;      // $100,000.00
const MAX_QTY_E4 = 10000000;          // 1,000
function boundLine(qE4, unitCents) {
  if (qE4 != null && qE4 > MAX_QTY_E4) throw err(400, 'Quantity is too large (at most 1,000)', 'TOO_LARGE');
  if (unitCents != null && unitCents > MAX_UNIT_CENTS) throw err(400, 'Unit price is too large (at most $100,000.00)', 'TOO_LARGE');
}

function requireReason(reason) {
  if (!reason || String(reason).trim().length < 3) throw err(400, 'A reason is required for this change');
  return String(reason).trim().slice(0, 1000);
}

/** Override description / quantity / unit price of a draft line. Financial changes need a reason. */
async function editLine({ pool = defaultPool, orgId, userId, invoiceId, lineId, patch }) {
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!EDITABLE_STATUSES.includes(inv.status)) throw err(409, 'Only a draft invoice can be edited', 'INVOICE_LOCKED');
    const { rows: [line] } = await tx.query(`SELECT * FROM invoice_lines WHERE id = $1 AND invoice_id = $2 FOR UPDATE`, [lineId, invoiceId]);
    if (!line) throw err(404, 'Line not found');
    const before = { description: line.description, item_code: line.item_code, quantity: line.quantity, unit_price: line.unit_price, amount: line.amount };
    const next = { ...before };
    // Kept on the audit row (not on the client-facing before/after diff) so
    // Undo can put the line back to following the calendar (audit A201).
    const wasOverridden = !!line.is_overridden;
    // A different support item changes what the NDIS is claimed for, so it is audited like a price change.
    const financial = patch.quantity != null || patch.unitPrice != null || patch.itemCode != null;
    if (patch.itemCode != null) {
      const code = String(patch.itemCode).trim();
      if (!NIC.isKnownItemCode(code)) throw err(400, 'Choose an item code from the list');
      next.item_code = code;
    }
    if (patch.description != null) {
      const d = String(patch.description).trim();
      if (!d) throw err(400, 'Description cannot be empty');
      next.description = d.slice(0, 500);
    }
    if (patch.quantity != null) {
      let qE4; try { qE4 = M.toQtyE4(patch.quantity); } catch (_) { throw err(400, 'Quantity is invalid'); }
      if (!(qE4 > 0)) throw err(400, 'Quantity must be positive');
      boundLine(qE4, null);
      next.quantity = M.qtyToString(qE4);
    }
    if (patch.unitPrice != null) {
      let c; try { c = M.toCents(patch.unitPrice); } catch (_) { throw err(400, 'Unit price is invalid'); }
      if (!(c >= 0)) throw err(400, 'Unit price must not be negative');
      boundLine(null, c);
      next.unit_price = M.fromCents(c);
    }
    const reason = financial ? requireReason(patch.reason) : (patch.reason ? String(patch.reason).slice(0, 1000) : null);
    // A typed quantity or price re-prices the line (typed quantity × price,
    // rounded once). Anything else keeps the amount as it is: an engine line is
    // priced from exact minutes, which its 4 dp quantity only approximates.
    const repriced = patch.quantity != null || patch.unitPrice != null;
    const amountCents = repriced ? M.lineAmount(M.toQtyE4(next.quantity), M.toCents(next.unit_price)) : M.toCents(line.amount);
    next.amount = M.fromCents(amountCents);
    const gst = S.gstFor(amountCents, inv.tax_treatment);
    const calc = line.calculation || {};
    const overrides = Array.isArray(calc.overrides) ? calc.overrides : [];
    overrides.push({ at: new Date().toISOString(), by: userId, reason, from: before, to: next });
    await tx.query(
      `UPDATE invoice_lines SET description = $2, quantity = $3, unit_price = $4, amount = $5, gst_amount = $6,
              is_overridden = is_overridden OR $7, calculation = $8, item_code = $9, updated_at = NOW() WHERE id = $1`,
      [lineId, next.description, next.quantity, next.unit_price, next.amount, M.fromCents(gst.cents), financial,
        JSON.stringify({ ...calc, overrides }), next.item_code]);
    const t = await refreshTotals(tx, invoiceId);
    await require('./owner-approval').sync(tx, orgId);
    await recordAudit(tx, { orgId, actorUserId: userId, action: financial ? 'invoice.line_overridden' : 'invoice.line_edited',
      entityType: 'invoice_line', entityId: lineId, invoiceId, before: { ...before, is_overridden: wasOverridden }, after: next, reason });
    return { total: M.fromCents(t.totalCents) };
  });
}

async function setLineStatus({ pool = defaultPool, orgId, userId, invoiceId, lineId, remove, reason }) {
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!EDITABLE_STATUSES.includes(inv.status)) throw err(409, 'Only a draft invoice can be edited', 'INVOICE_LOCKED');
    const why = requireReason(reason);
    const { rows: [line] } = await tx.query(`SELECT * FROM invoice_lines WHERE id = $1 AND invoice_id = $2 FOR UPDATE`, [lineId, invoiceId]);
    if (!line) throw err(404, 'Line not found');
    if (remove && line.line_status !== 'ACTIVE') throw err(409, 'Line is not active');
    if (!remove && line.line_status !== 'REMOVED') throw err(409, 'Line is not removed');
    await tx.query(
      `UPDATE invoice_lines SET line_status = $2::varchar, removed_reason = $3, removed_by_user_id = $4,
              removed_at = CASE WHEN $2::varchar = 'REMOVED' THEN NOW() ELSE NULL END, updated_at = NOW() WHERE id = $1`,
      [lineId, remove ? 'REMOVED' : 'ACTIVE', remove ? why : null, remove ? userId : null]);
    const t = await refreshTotals(tx, invoiceId);
    await require('./owner-approval').sync(tx, orgId);
    await recordAudit(tx, { orgId, actorUserId: userId, action: remove ? 'invoice.line_removed' : 'invoice.line_restored',
      entityType: 'invoice_line', entityId: lineId, invoiceId,
      before: { status: line.line_status, amount: line.amount, component: line.component },
      after: { status: remove ? 'REMOVED' : 'ACTIVE' }, reason: why });
    return { total: M.fromCents(t.totalCents) };
  });
}

async function addManualLine({ pool = defaultPool, orgId, userId, invoiceId, input }) {
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!EDITABLE_STATUSES.includes(inv.status)) throw err(409, 'Only a draft invoice can be edited', 'INVOICE_LOCKED');
    const why = requireReason(input.reason);
    const description = String(input.description || '').trim();
    if (!description) throw err(400, 'Description is required');
    let qE4, unit;
    try { qE4 = M.toQtyE4(input.quantity ?? 1); unit = M.toCents(input.unitPrice); } catch (_) { throw err(400, 'Quantity or unit price is invalid'); }
    if (!(qE4 > 0) || !(unit >= 0)) throw err(400, 'Quantity must be positive and unit price not negative');
    boundLine(qE4, unit);
    if (input.serviceDate && !S.isYmd(input.serviceDate)) throw err(400, 'Enter a real service date');
    if (input.itemCode && !NIC.isKnownItemCode(String(input.itemCode).trim())) throw err(400, 'Choose an item code from the list');
    const amount = M.lineAmount(qE4, unit);
    const gst = S.gstFor(amount, inv.tax_treatment);
    const { rows: [l] } = await tx.query(
      `INSERT INTO invoice_lines (invoice_id, organisation_id, component, client_id, service_date, item_code, description,
          quantity, unit_price, gst_rate, gst_amount, amount, is_overridden, calculation, sort_order)
       VALUES ($1,$2,'MANUAL',$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,$12,2100000000) RETURNING id`,
      [invoiceId, orgId, inv.client_id, input.serviceDate || null, input.itemCode ? String(input.itemCode).trim() : null,
        description.slice(0, 500), M.qtyToString(qE4), M.fromCents(unit), gst.rate, M.fromCents(gst.cents), M.fromCents(amount),
        JSON.stringify({ method: 'manual', reason: why, by: userId, at: new Date().toISOString() })]);
    const t = await refreshTotals(tx, invoiceId);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_added', entityType: 'invoice_line', entityId: l.id,
      invoiceId, after: { description, quantity: M.qtyToString(qE4), unitPrice: M.fromCents(unit), amount: M.fromCents(amount) }, reason: why });
    return { lineId: l.id, total: M.fromCents(t.totalCents) };
  });
}

// ── Undo (owner, 3 Dec 2026) ───────────────────────────────────────────────
// Every hand edit on a draft is already in the audit trail with its before
// state. Undo reverses the latest one not yet undone, and is itself audited
// (invoice.edit_undone → undoes: <audit id>), so pressing it again walks back
// one more step. Only a draft can be undone; a line the calendar has since
// rewritten is put back exactly as it was before the edit.
const UNDOABLE = ['invoice.line_edited', 'invoice.line_overridden', 'invoice.line_removed', 'invoice.line_restored',
  'invoice.line_added', 'invoice.header_edited', 'invoice.recipient_corrected'];
const UNDO_HEADER_COLS = ['notes', 'due_date', 'issue_date', 'payer_name', 'payer_email', 'payer_reference', 'payer_address', 'payer_type'];

async function lastUndoable(q, invoiceId) {
  const { rows: [ev] } = await q.query(
    `SELECT a.* FROM billing_audit_events a
      WHERE a.invoice_id = $1 AND a.action = ANY($2)
        AND NOT EXISTS (SELECT 1 FROM billing_audit_events u WHERE u.invoice_id = $1 AND u.action = 'invoice.edit_undone'
                         AND u.after_state->>'undoes' = a.id::text)
        -- line changes a later Resync to calendar has already thrown away
        AND NOT (a.entity_type = 'invoice_line' AND EXISTS (SELECT 1 FROM billing_audit_events r
                  WHERE r.invoice_id = $1 AND r.action = 'invoice.calendar_resynced' AND r.created_at >= a.created_at))
      ORDER BY a.created_at DESC, a.id DESC LIMIT 1`, [invoiceId, UNDOABLE]);
  return ev || null;
}

function describeUndo(ev) {
  if (!ev) return null;
  return {
    'invoice.line_edited': 'Undo the line edit', 'invoice.line_overridden': 'Undo the line edit',
    'invoice.line_removed': 'Bring back the removed line', 'invoice.line_restored': 'Take the restored line out again',
    'invoice.line_added': 'Take out the added line', 'invoice.header_edited': 'Undo the invoice detail edit',
    'invoice.recipient_corrected': 'Undo the recipient edit',
  }[ev.action] || 'Undo the last change';
}

async function undoInfo(q, orgId, invoiceId) {
  const { rows: [inv] } = await q.query(`SELECT status FROM invoices WHERE id = $1 AND organisation_id = $2`, [invoiceId, orgId]);
  if (!inv || !EDITABLE_STATUSES.includes(inv.status)) return null;
  const ev = await lastUndoable(q, invoiceId);
  return ev ? { label: describeUndo(ev), at: ev.created_at } : null;
}

/** An override record that changed what is claimed (quantity, price or item) — for edits audited before A201. */
function isFinancialOverride(o) {
  if (!o || !o.from || !o.to) return false;
  return ['quantity', 'unit_price', 'item_code'].some(k => String(o.from[k] ?? '') !== String(o.to[k] ?? ''));
}

async function undoLastEdit({ pool = defaultPool, orgId, userId, invoiceId }) {
  let reprice = null;
  const out = await withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!EDITABLE_STATUSES.includes(inv.status)) throw err(409, 'Only a draft invoice can be undone', 'INVOICE_LOCKED');
    const ev = await lastUndoable(tx, invoiceId);
    if (!ev) throw err(409, 'There is nothing to undo on this invoice', 'NOTHING_TO_UNDO');
    const before = ev.before_state || {};
    if (ev.entity_type === 'invoice_line') {
      const { rows: [line] } = await tx.query(`SELECT * FROM invoice_lines WHERE id = $1 AND invoice_id = $2 FOR UPDATE`, [ev.entity_id, invoiceId]);
      if (!line) throw err(409, 'That line no longer exists, so its change cannot be undone', 'UNDO_GONE');
      if (ev.action === 'invoice.line_edited' || ev.action === 'invoice.line_overridden') {
        // Back exactly as it was — its amount included (an engine line's
        // amount is priced from exact minutes, not from its 4 dp quantity).
        const qty = before.quantity != null ? before.quantity : line.quantity;
        const unit = before.unit_price != null ? before.unit_price : line.unit_price;
        const amountCents = before.amount != null ? M.toCents(before.amount) : M.lineAmount(M.toQtyE4(qty), M.toCents(unit));
        const gst = S.gstFor(amountCents, inv.tax_treatment);
        // The edit's own override record comes off, and the line is only
        // still 'edited' if it was before this edit (audit A201) — otherwise
        // it would be held as edited for good and stop following the calendar.
        const calc = line.calculation || {};
        const overrides = Array.isArray(calc.overrides) ? calc.overrides.slice(0, -1) : [];
        const overridden = 'is_overridden' in before ? !!before.is_overridden : overrides.some(isFinancialOverride);
        await tx.query(
          `UPDATE invoice_lines SET description = $2, quantity = $3, unit_price = $4, amount = $5, gst_amount = $6,
                  item_code = $7, is_overridden = $8, calculation = $9, updated_at = NOW() WHERE id = $1`,
          [line.id, before.description != null ? before.description : line.description, qty, unit, M.fromCents(amountCents),
            M.fromCents(gst.cents), 'item_code' in before ? before.item_code : line.item_code, overridden,
            JSON.stringify({ ...calc, overrides })]);
        // Nothing left edited: the line follows the calendar again, and the edit's
        // "before" values may be from an older calendar (a session moved since —
        // fix12 G1-2). It is re-priced from the calendar straight after this
        // Undo; until then the draft is stale, so Finalise refuses it.
        // A remaining description-only edit (C303) still follows the calendar for
        // quantity and price, so it is re-priced too (master review of fix12 G1-2).
        if (!overridden && line.calendar_event_id) {
          await tx.query(`UPDATE invoices SET is_stale = TRUE, stale_reason = $2, updated_at = NOW() WHERE id = $1`,
            [invoiceId, 'An undone edit is being re-priced from the calendar']);
          const { rows: [e] } = await tx.query(
            `SELECT to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Perth')::date, 'YYYY-MM-DD') AS d FROM events e WHERE e.id = $1`,
            [line.calendar_event_id]);
          reprice = { clientId: inv.client_id, tripId: inv.trip_id || null,
            from: [String(inv.period_start ? ymdOf(inv.period_start) : ''), e && e.d].filter(Boolean).sort()[0] || null,
            to: [String(inv.period_end ? ymdOf(inv.period_end) : ''), e && e.d].filter(Boolean).sort().pop() || null };
        }
      } else {
        // removed -> bring back; restored or added -> take out again.
        const takeOut = ev.action !== 'invoice.line_removed';
        await tx.query(
          `UPDATE invoice_lines SET line_status = $2::varchar, removed_reason = $3, removed_by_user_id = $4,
                  removed_at = CASE WHEN $2::varchar = 'REMOVED' THEN NOW() ELSE NULL END, updated_at = NOW() WHERE id = $1`,
          [line.id, takeOut ? 'REMOVED' : 'ACTIVE', takeOut ? 'Undone' : null, takeOut ? userId : null]);
      }
    } else {
      const sets = []; const params = [invoiceId];
      for (const col of UNDO_HEADER_COLS) {
        if (!(col in before)) continue;
        let v = before[col];
        if ((col === 'due_date' || col === 'issue_date') && v) v = String(v).slice(0, 10);
        params.push(v); sets.push(`${col} = $${params.length}`);
      }
      if (sets.length) await tx.query(`UPDATE invoices SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, params);
      if (ev.action === 'invoice.recipient_corrected' && before._profile && inv.client_id) await undoRememberedRecipient(tx, { orgId, userId, inv, before });
    }
    const t = await refreshTotals(tx, invoiceId);
    await require('./owner-approval').sync(tx, orgId);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.edit_undone', entityType: ev.entity_type, entityId: ev.entity_id,
      invoiceId, before: ev.after_state, after: { undoes: ev.id, undoneAction: ev.action, restored: before }, reason: 'Undo' });
    const next = await lastUndoable(tx, invoiceId);
    return { total: M.fromCents(t.totalCents), undone: describeUndo(ev), next: next ? describeUndo(next) : null };
  });
  if (reprice) {
    // The same request re-prices it from the calendar as it is now (like Update from calendar).
    // Should that fail, the Undo stands and the draft stays stale: Finalise refuses it
    // until Update from calendar succeeds — never the old values finalised.
    await repriceFromCalendar({ pool, orgId, userId, invoiceId, reprice, out });
  }
  return out;
}

async function repriceFromCalendar({ pool, orgId, userId, invoiceId, reprice, out }) {
  try {
    if (reprice.tripId) await require('./trips').generateTripInvoices({ pool, orgId, userId, tripId: reprice.tripId });
    else if (reprice.from && reprice.to && reprice.clientId) {
      await require('./invoice-generation').runInvoicing({ pool, orgId, userId, from: reprice.from, to: reprice.to, clientIds: [reprice.clientId], kind: 'NORMAL' });
    }
  } catch (e) {
    log.warn('re-price from the calendar failed; the draft stays stale', { invoiceId, error: e && e.message });
  }
  const { rows: [now] } = await pool.query(`SELECT total, is_stale FROM invoices WHERE id = $1`, [invoiceId]);
  if (now) { out.total = M.fromCents(M.toCents(now.total)); out.repriced = !now.is_stale; }
}

// ── Resync to calendar (owner, 31 Dec 2026) ────────────────────────────────
// Throws away every line change made by hand on one draft and re-prices it from
// the calendar. Recipient, notes and dates are not the calendar's, so they stay.
// Travel an owner took off a charged cancellation is a decision, not an edit: it stays off.
const overridesOf = l => (l.calculation && Array.isArray(l.calculation.overrides) ? l.calculation.overrides : []);
const isEditedLine = l => l.component !== 'MANUAL' && (!!l.is_overridden || overridesOf(l).length > 0);
const isRemovedByHand = l => l.component !== 'MANUAL' && l.line_status === 'REMOVED' && !!l.removed_by_user_id
  && l.removed_reason !== require('./owner-approval').TRAVEL_OFF_REASON;

function handChanges(lines) {
  const n = { edited: 0, removed: 0, added: 0 };
  for (const l of lines) {
    if (isRemovedByHand(l)) n.removed++;
    else if (l.line_status !== 'ACTIVE') continue;
    else if (l.component === 'MANUAL') n.added++;
    else if (isEditedLine(l)) n.edited++;
  }
  return n;
}

async function resyncToCalendar({ pool = defaultPool, orgId, userId, invoiceId }) {
  let reprice = null;
  const out = await withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!EDITABLE_STATUSES.includes(inv.status)) throw err(409, 'Only a draft can be resynced. Revert it to a draft first', 'INVOICE_LOCKED');
    const { rows: lines } = await tx.query(
      `SELECT l.*, to_char(l.service_date, 'YYYY-MM-DD') AS service_ymd,
              to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Perth')::date, 'YYYY-MM-DD') AS event_ymd
         FROM invoice_lines l LEFT JOIN events e ON e.id = l.calendar_event_id
        WHERE l.invoice_id = $1 FOR UPDATE OF l`, [invoiceId]);
    const undone = handChanges(lines);
    if (!(undone.edited + undone.removed + undone.added)) throw err(409, 'This invoice has no manual changes to replace', 'NOTHING_TO_RESYNC');
    const changed = [];
    for (const l of lines) {
      if (l.component === 'MANUAL') {
        if (l.line_status !== 'ACTIVE') continue;
        await tx.query(`UPDATE invoice_lines SET line_status = 'REMOVED', removed_reason = 'Resynced to calendar', removed_by_user_id = $2,
                               removed_at = NOW(), updated_at = NOW() WHERE id = $1`, [l.id, userId]);
      } else {
        const edited = isEditedLine(l);
        const back = isRemovedByHand(l);
        if (!edited && !back) continue;
        // Back to what it was before the first edit, so nothing typed can stay on a
        // line this run cannot price (e.g. the day's route is unavailable).
        const was = (overridesOf(l)[0] || {}).from || {};
        const pick = k => (was[k] != null ? was[k] : l[k]);
        const amount = M.toCents(pick('amount'));
        const calc = { ...(l.calculation || {}) };
        delete calc.overrides; delete calc.descriptionEdited;
        await tx.query(
          `UPDATE invoice_lines SET description = $2, item_code = $3, quantity = $4, unit_price = $5, amount = $6, gst_amount = $7,
                  is_overridden = FALSE, calculation = $8, updated_at = NOW() WHERE id = $1`,
          [l.id, pick('description'), pick('item_code'), pick('quantity'), pick('unit_price'), M.fromCents(amount),
            M.fromCents(S.gstFor(amount, inv.tax_treatment).cents), JSON.stringify(calc)]);
        if (back) {
          await tx.query(`UPDATE invoice_lines SET line_status = 'ACTIVE', removed_reason = NULL, removed_by_user_id = NULL, removed_at = NULL WHERE id = $1`, [l.id]);
        }
      }
      changed.push(l);
    }
    await tx.query(`UPDATE invoices SET is_stale = TRUE, stale_reason = $2, updated_at = NOW() WHERE id = $1`,
      [invoiceId, 'This invoice is being resynced to the calendar']);
    const t = await refreshTotals(tx, invoiceId);
    await require('./owner-approval').sync(tx, orgId);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.calendar_resynced', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { total: inv.total, lines: changed.map(l => ({ id: l.id, component: l.component, status: l.line_status, description: l.description,
        item_code: l.item_code, quantity: l.quantity, unit_price: l.unit_price, amount: l.amount })) },
      after: { replaced: undone }, reason: 'Resync to calendar' });
    const days = [inv.period_start && ymdOf(inv.period_start), inv.period_end && ymdOf(inv.period_end),
      ...changed.filter(l => l.calendar_event_id).flatMap(l => [l.service_ymd, l.event_ymd])].filter(Boolean).sort();
    reprice = { clientId: inv.client_id, tripId: inv.trip_id || null, from: days[0] || null, to: days[days.length - 1] || null };
    return { total: M.fromCents(t.totalCents), replaced: undone, repriced: false };
  });
  await repriceFromCalendar({ pool, orgId, userId, invoiceId, reprice, out });
  return out;
}

/** A DATE column as YYYY-MM-DD (node-postgres may hand it back as a local Date). */
function ymdOf(v) {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v).slice(0, 10);
}

/** Header fields of a draft: notes, due date, and (audited) recipient correction. */
async function updateDraftHeader({ pool = defaultPool, orgId, userId, invoiceId, patch }) {
  return withTx(pool, tx => updateDraftHeaderTx(tx, { orgId, userId, invoiceId, patch }));
}

/**
 * The same, inside the caller's transaction. `profileBefore` (a recipient edit
 * remembered on the client — audit A3): the client's billing profile as it was,
 * kept on this edit's audit row so one Undo puts back the invoice AND the profile.
 */
async function updateDraftHeaderTx(tx, { orgId, userId, invoiceId, patch, profileBefore = null }) {
  {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    const notesOnly = Object.keys(patch).every(k => k === 'notes');
    if (!EDITABLE_STATUSES.includes(inv.status) && !notesOnly) throw err(409, 'Only a draft invoice can be edited', 'INVOICE_LOCKED');
    if (!EDITABLE_STATUSES.includes(inv.status) && notesOnly) throw err(409, 'A finalised invoice is locked', 'INVOICE_LOCKED');
    const sets = []; const params = [invoiceId];
    const before = {}; const after = {};
    const set = (col, v) => { params.push(v); sets.push(`${col} = $${params.length}`); before[col] = inv[col]; after[col] = v; };
    if ('notes' in patch) set('notes', patch.notes ? String(patch.notes).slice(0, 2000) : null);
    // Real days only (audit A4/A9): a clear refusal, nothing saved. The due date is
    // never typed: it is always 7 days after the issue date (owner, 7 Dec 2026).
    if ('issueDate' in patch) {
      if (!patch.issueDate) throw err(400, 'Enter an issue date — an invoice always has one', 'DATE_REQUIRED');
      if (!S.isYmd(patch.issueDate)) throw err(400, 'Enter a real issue date', 'BAD_DATE');
    }
    if ('dueDate' in patch) {
      if (!patch.dueDate) throw err(400, 'Enter a due date — an invoice always has one', 'DATE_REQUIRED');
      if (!S.isYmd(patch.dueDate)) throw err(400, 'Enter a real due date', 'BAD_DATE');
    }
    if ('dueDate' in patch || 'issueDate' in patch) {
      // The saved dates as text (a DATE read through a JS Date can shift a day outside UTC).
      const { rows: [cur] } = await tx.query(`SELECT to_char(issue_date,'YYYY-MM-DD') AS i, to_char(due_date,'YYYY-MM-DD') AS d FROM invoices WHERE id = $1`, [invoiceId]);
      const issue = 'issueDate' in patch ? patch.issueDate : cur.i;
      const due = S.addDays(issue, DUE_DAYS);
      if ('dueDate' in patch && patch.dueDate !== due) {
        throw err(400, `An invoice is always due 7 days after its issue date (${S.displayDate(due)}) — change the issue date instead`, 'DUE_FIXED');
      }
      if ('issueDate' in patch) set('issue_date', issue);
      if (cur.d !== due) set('due_date', due);
    }
    const recipientKeys = ['payerName', 'payerEmail', 'payerReference', 'payerAddress', 'payerType'];
    let reason = null;
    if (recipientKeys.some(k => k in patch)) {
      reason = requireReason(patch.reason);
      if ('payerType' in patch && !BP.PAYER_TYPES.includes(patch.payerType)) throw err(400, 'payerType is invalid');
      const clean = v => (v == null ? '' : String(v).trim());
      if ('payerEmail' in patch && clean(patch.payerEmail) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean(patch.payerEmail))) throw err(400, 'Enter a valid email address', 'BAD_EMAIL');
      if ('payerName' in patch) set('payer_name', clean(patch.payerName) ? clean(patch.payerName).slice(0, 255) : null);
      if ('payerEmail' in patch) set('payer_email', clean(patch.payerEmail) ? clean(patch.payerEmail).slice(0, 255) : null);
      if ('payerReference' in patch) set('payer_reference', patch.payerReference ? String(patch.payerReference).slice(0, 255) : null);
      if ('payerAddress' in patch) set('payer_address', patch.payerAddress ? String(patch.payerAddress).slice(0, 2000) : null);
      if ('payerType' in patch) set('payer_type', patch.payerType);
    }
    if (!sets.length) return { ok: true };
    await tx.query(`UPDATE invoices SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, params);
    if (profileBefore) { before.status = inv.status; before._profile = profileBefore; }
    await recordAudit(tx, { orgId, actorUserId: userId, action: reason ? 'invoice.recipient_corrected' : 'invoice.header_edited',
      entityType: 'invoice', entityId: invoiceId, invoiceId, before, after, reason });
    return { ok: true };
  }
}

// The client-profile columns a remembered recipient edit may change, put back by Undo (audit A3).
const PROFILE_UNDO_COLS = ['payer_type', 'payer_name', 'payer_email', 'payer_reference', 'payer_address', 'payer_id', 'payer_source', 'payer_source_detail'];
const profileSnapshot = p => Object.fromEntries(PROFILE_UNDO_COLS.map(c => [c, p ? (p[c] ?? null) : null]));

/**
 * Undo of a recipient edit that was remembered on the client: the profile goes
 * back, the client's other drafts follow it, this invoice gets its own fields
 * and status back, and a recipient the profile no longer has is asked for again.
 */
async function undoRememberedRecipient(tx, { orgId, userId, inv, before }) {
  const sets = PROFILE_UNDO_COLS.map((c, i) => `${c} = $${i + 3}`);
  const { rows: [p] } = await tx.query(
    `UPDATE billing_profiles SET ${sets.join(', ')}, updated_by_user_id = $${PROFILE_UNDO_COLS.length + 3}, updated_at = NOW()
      WHERE organisation_id = $1 AND client_id = $2 RETURNING *`,
    [orgId, inv.client_id, ...PROFILE_UNDO_COLS.map(c => before._profile[c] ?? null), userId || null]);
  await recordAudit(tx, { orgId, actorUserId: userId, action: 'billing_profile.updated', entityType: 'billing_profile', entityId: inv.client_id,
    after: profileSnapshot(p), reason: 'Undo of a recipient edit on ' + inv.invoice_number });
  await require('./quick-fix').applyProfileToDrafts(tx, { orgId, userId, clientId: inv.client_id, exceptInvoiceId: inv.id });
  const missing = [];
  if (!BP.resolvePayer(p)) missing.push('CLIENT_MISSING_PAYER');
  if (BP.ndisNumberRequired(p) && !(p && p.ndis_number)) missing.push('NDIS_NUMBER_MISSING');
  if (missing.length) {
    const Issues = require('./billing-issues');
    const { issueMessage } = require('./invoice-generation');
    for (const type of missing) {
      await Issues.upsertIssue(tx, orgId, null, { type, severity: Issues.ISSUE_TYPES[type].severity, clientId: inv.client_id, invoiceId: inv.id,
        dedupeKey: [type, inv.client_id, '', '', '', ''].join('|'), message: issueMessage(type, { client_name: inv.client_name }, p),
        fixTarget: { kind: 'client', clientId: inv.client_id } });
    }
  }
  const status = missing.length ? 'NEEDS_ATTENTION' : (before.status === 'NEEDS_ATTENTION' ? 'NEEDS_ATTENTION' : 'DRAFT');
  await tx.query(`UPDATE invoices SET status = $2, updated_at = NOW() WHERE id = $1 AND status IN ('DRAFT','NEEDS_ATTENTION')`, [inv.id, status]);
}

// ── PDFs ───────────────────────────────────────────────────────────────────

async function pdfViewModel(q, orgId, invoiceId) {
  const detail = await getInvoiceDetail(q, orgId, invoiceId);
  if (!detail) throw err(404, 'Invoice not found');
  const business = await Settings.businessProfile(q, orgId);
  const inv = detail.invoice;
  return {
    detail,
    vm: {
      business,
      draft: EDITABLE_STATUSES.includes(inv.status),
      invoice: {
        invoiceNumber: inv.invoice_number, status: inv.status,
        issueDate: S.displayDate(inv.issue_date), dueDate: inv.due_date ? S.displayDate(inv.due_date) : null,
        clientName: inv.client_name, ndisNumber: inv.ndis_number, payerName: inv.payer_name,
        payerReference: inv.payer_reference, payerAddress: inv.payer_address, practitionerNames: inv.practitioner_names,
        subtotal: inv.subtotal, gstTotal: inv.gst_total, total: inv.total, amountPaid: inv.amount_paid,
        outstanding: M.fromCents(M.toCents(inv.total) - M.toCents(inv.amount_paid)), taxTreatment: inv.tax_treatment,
        notes: inv.notes,
      },
      lines: detail.lines.filter(l => l.line_status === 'ACTIVE').map(l => ({
        itemCode: l.item_code, description: l.description, unitPrice: l.unit_price, quantity: l.quantity,
        gstRate: l.gst_rate, amount: l.amount,
      })),
    },
  };
}

async function storeDocument(tx, orgId, userId, inv, bytes, isFinal) {
  const { rows: [{ v }] } = await tx.query(
    `SELECT COALESCE(MAX(version), 0) + 1 AS v FROM invoice_documents WHERE invoice_id = $1`, [inv.id]);
  const fileName = `${inv.invoice_number}${isFinal ? '' : `-draft-v${v}`}.pdf`.replace(/[^A-Za-z0-9._-]/g, '_');
  const docId = crypto.randomUUID();
  const backend = storage.getBackend(storage.getBackendName());
  const put = await backend.put({ userId: `invoices-${orgId}`, docId, fileName, mime: 'application/pdf', base64: bytes.toString('base64') });
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  await tx.query(
    `INSERT INTO invoice_documents (id, invoice_id, organisation_id, version, is_final, file_name, byte_size, sha256,
        storage_backend, storage_key, file_data, generated_by_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [docId, inv.id, orgId, v, isFinal, fileName, bytes.length, sha, put.backend, put.storageKey || null, put.inlineData || null, userId || null]);
  return { id: docId, version: v, fileName, sha256: sha };
}

async function readDocument(q, orgId, docId) {
  const { rows: [d] } = await q.query(
    `SELECT * FROM invoice_documents WHERE id = $1 AND organisation_id = $2`, [docId, orgId]);
  if (!d) return null;
  const got = await storage.getBackend(d.storage_backend).get({ backend: d.storage_backend, storageKey: d.storage_key, fileData: d.file_data });
  return { doc: d, bytes: Buffer.from(got.base64 || '', 'base64') };
}

/**
 * The PDF to show for an invoice: the immutable final document when one
 * exists, otherwise a freshly rendered draft (stored as a new draft version).
 */
async function currentPdf({ pool = defaultPool, orgId, userId, invoiceId, store = true }) {
  let { rows: [finalDoc] } = await pool.query(
    `SELECT id FROM invoice_documents WHERE invoice_id = $1 AND organisation_id = $2 AND is_final`, [invoiceId, orgId]);
  // A finalised invoice whose final PDF was retired by a calendar update (and not yet remade): make it now.
  if (!finalDoc) {
    const made = await ensureFinalPdf({ pool, orgId, userId, invoiceId });
    if (made) finalDoc = { id: made.id };
  }
  if (finalDoc) {
    const r = await readDocument(pool, orgId, finalDoc.id);
    return { bytes: r.bytes, fileName: r.doc.file_name, final: true };
  }
  const { vm, detail } = await pdfViewModel(pool, orgId, invoiceId);
  const bytes = await renderInvoicePdf(vm);
  if (!store) return { bytes, fileName: `${detail.invoice.invoice_number}-draft.pdf`, final: false };
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    const doc = await storeDocument(tx, orgId, userId, inv, bytes, false);
    return { bytes, fileName: doc.fileName, final: false };
  });
}

// ── Lifecycle transitions ──────────────────────────────────────────────────

/**
 * A draft's number was allocated when the draft was made; Splose may have
 * issued that number since. Check Splose (fresh) and, if it is taken there,
 * give the draft the next free number before it is finalised. Splose
 * connected but unreadable → refuse: the number cannot be shown to be unique.
 */
async function clearNumberOfSplose(pool, orgId, userId, invoiceId) {
  const { rows: [inv] } = await pool.query(
    `SELECT invoice_number, status FROM invoices WHERE id = $1 AND organisation_id = $2`, [invoiceId, orgId]);
  if (!inv || !EDITABLE_STATUSES.includes(inv.status)) return;
  const settings = await Settings.ensureSettings(pool, orgId);
  if (settings.sploseInvoiceCheck === false) return;   // Splose invoicing is no longer looked at (owner switch)
  const chk = await SB.checkNumber(pool, orgId, inv.invoice_number, settings.invoicePrefix);
  if (chk.status === 'UNAVAILABLE') {
    throw err(409, 'Splose could not be read to confirm this invoice number is not already used there. Try again shortly.', 'SPLOSE_UNAVAILABLE');
  }
  if (chk.status !== 'TAKEN') return;
  await withTx(pool, async tx => {
    const locked = await lockInvoice(tx, orgId, invoiceId);
    if (!EDITABLE_STATUSES.includes(locked.status) || locked.invoice_number !== inv.invoice_number) return;
    const number = await Settings.allocateInvoiceNumber(tx, orgId);
    await tx.query(`UPDATE invoices SET invoice_number = $2, updated_at = NOW() WHERE id = $1`, [invoiceId, number]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.renumbered', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { invoiceNumber: inv.invoice_number }, after: { invoiceNumber: number }, reason: 'Number already used in Splose' });
  });
}

/**
 * Finalise failures that are not a known refusal (409) name the step that
 * failed, in words the owner can pass on, instead of a bare "Internal error"
 * (3 Dec 2026). The underlying error is still logged by the route.
 */
const FINALISE_STEPS = {
  splose: 'checking the invoice number against Splose',
  read: 'reading the invoice',
  pdf: 'making the final PDF',
  store: 'saving the final PDF',
  save: 'saving the finalised invoice',
};
async function finaliseStep(step, fn) {
  try { return await fn(); } catch (e) {
    if (e && e.status && e.status < 500) throw e;
    if (isRetryablePg(e)) throw e;   // a deadlock is retried by finalise (audit A302)
    const out = err(500, `Finalise failed while ${FINALISE_STEPS[step]}. Nothing was changed — the invoice is still a draft. Try again; if it fails again, tell support: finalise step "${step}".`, 'FINALISE_FAILED');
    out.cause = e; out.finaliseStep = step;
    log.error('finalise failed', { step, error: e });
    throw out;
  }
}

/**
 * The final PDF of a finalised invoice that has none — after the calendar
 * updated a finalised, unsent invoice (owner, 5 Dec 2026), its earlier final
 * PDF is kept as history and this makes the new one from the current lines.
 * Rendered outside the lock, stored under it only if nothing moved meanwhile.
 * Returns the stored document, or null when there is nothing to make.
 */
async function ensureFinalPdf({ pool = defaultPool, orgId, userId, invoiceId, reason = 'The calendar updated this finalised, unsent invoice' }) {
  const { rows: [pre] } = await pool.query(
    `SELECT i.status, i.total, EXISTS (SELECT 1 FROM invoice_documents d WHERE d.invoice_id = i.id AND d.is_final) AS has_final
       FROM invoices i WHERE i.id = $1 AND i.organisation_id = $2`, [invoiceId, orgId]);
  if (!pre || pre.has_final || !FINAL_STATUSES.includes(pre.status)) return null;
  const { vm } = await pdfViewModel(pool, orgId, invoiceId);
  vm.draft = false;
  const bytes = await renderInvoicePdf(vm);
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!FINAL_STATUSES.includes(inv.status) || inv.total !== pre.total) return null;
    const { rows: [has] } = await tx.query(`SELECT 1 FROM invoice_documents WHERE invoice_id = $1 AND is_final`, [invoiceId]);
    if (has) return null;
    const doc = await storeDocument(tx, orgId, userId, inv, bytes, true);
    await recordAudit(tx, { orgId, actorUserId: userId || null, action: 'invoice.final_pdf_remade', entityType: 'invoice', entityId: invoiceId, invoiceId,
      after: { total: inv.total, documentSha256: doc.sha256, version: doc.version }, reason });
    return doc;
  });
}

/**
 * The first send of a finalised invoice — email, SMS or Mark sent — issues it
 * that day (practice timezone) and makes it due 7 days later (owner, 7 Dec
 * 2026). Done BEFORE its Xero copy is made, so Xero carries the same dates,
 * and its final PDF is retired so it is made again with them. Only an invoice
 * that has not gone out and that Xero does not (and may not) hold: a resend,
 * or a copy Xero already has with its dates, keeps them. Audited.
 * Returns { changed, issueDate, dueDate } (changed false: nothing to do).
 */
async function stampSendDatesTx(tx, { orgId, userId, invoiceId, via }) {
  const { rows: [inv] } = await tx.query(
    `SELECT i.id, i.status, to_char(i.issue_date,'YYYY-MM-DD') AS issue, to_char(i.due_date,'YYYY-MM-DD') AS due,
            ${UPDATABLE_SQL('i')} AS unsent, COALESCE(bs.timezone, 'Australia/Perth') AS tz
       FROM invoices i LEFT JOIN billing_settings bs ON bs.organisation_id = i.organisation_id
      WHERE i.id = $1 AND i.organisation_id = $2 FOR UPDATE OF i`, [invoiceId, orgId]);
  if (!inv || inv.status !== 'READY' || !inv.unsent) return { changed: false };
  const issue = S.todayInTz(inv.tz);
  const due = S.addDays(issue, DUE_DAYS);
  if (inv.issue === issue && inv.due === due) return { changed: false, issueDate: issue, dueDate: due };
  await tx.query(`UPDATE invoices SET issue_date = $2::date, due_date = $3::date, updated_at = NOW() WHERE id = $1`, [invoiceId, issue, due]);
  // The final PDF shows the old dates: kept as history, made again (ensureFinalPdf).
  await tx.query(`UPDATE invoice_documents SET is_final = FALSE WHERE invoice_id = $1 AND is_final`, [invoiceId]);
  await recordAudit(tx, { orgId, actorUserId: userId || null, action: 'invoice.send_dates_set', entityType: 'invoice', entityId: invoiceId, invoiceId,
    before: { issueDate: inv.issue, dueDate: inv.due }, after: { issueDate: issue, dueDate: due, via: via || 'manual' },
    reason: 'Issued the day it is first sent; due 7 days later' });
  return { changed: true, issueDate: issue, dueDate: due };
}

/** The same in its own transaction, then the final PDF made again with the new dates. */
async function stampSendDates({ pool = defaultPool, orgId, userId, invoiceId, via }) {
  const out = await withTx(pool, tx => stampSendDatesTx(tx, { orgId, userId, invoiceId, via }));
  if (out.changed) await ensureFinalPdf({ pool, orgId, userId, invoiceId, reason: 'Issued the day it was sent: made again with its issue and due dates' });
  return out;
}

/** Labels of the open BLOCKING items that hold an unsent invoice (the same three sets as NEEDS_ATTENTION_SQL). */
async function blockingItems(q, inv) {
  if (!['DRAFT', 'NEEDS_ATTENTION', 'READY'].includes(inv.status)) return [];
  const { rows } = await q.query(
    `SELECT DISTINCT b.issue_type FROM invoices i JOIN billing_issues b
         ON (${OWN_OPEN}) OR (${CLIENT_OPEN_APPLIES} AND ${CLIENT_OPEN}) OR (${EVENT_OPEN_APPLIES} AND ${EVENT_OPEN})
            OR (${CLIENT_CODE_APPLIES} AND ${CLIENT_CODE_OPEN})
      WHERE i.id = $1 AND b.severity = 'BLOCKING' AND ${UPDATABLE_SQL('i')} ORDER BY 1`, [inv.id]);
  const T = require('./billing-issues').ISSUE_TYPES;
  // Charges waiting for an owner are read from the lines themselves: a session marked
  // a moment ago holds its invoice before any run has raised the item (31 Dec 2026).
  const types = new Set([...rows.map(r => r.issue_type), ...await require('./owner-approval').waitingOn(q, inv.id)]);
  return [...types].map(t => (T[t] || {}).label || t);
}

/**
 * A finalised invoice that still follows the calendar, held by an open
 * BLOCKING item, is never sent or copied to Xero (audit E102). One Xero may
 * already hold is not held here: finishing or voiding that copy comes first.
 */
async function assertNotHeld(q, inv) {
  if (inv.status !== 'READY') return;
  const held = await blockingItems(q, inv);
  if (held.length) throw err(409, `Fix what holds this invoice first (Needs attention): ${held.join('; ')}`, 'NEEDS_ATTENTION');
}

/**
 * Finalise and a background calendar re-price can each hold a lock the other
 * needs (Postgres then aborts one with a deadlock, 40P01) — finalise then said
 * "Internal error" (audit A302). Both take the invoice row first where they
 * can, but the calendar trigger and the run touch several rows, so the order
 * cannot be fixed everywhere: a deadlock (or a serialisation failure) is
 * retried from the start — nothing was saved — and, if it still happens, it
 * is a clear 409 saying nothing changed and to try again.
 */
const RETRYABLE_PG = new Set(['40P01', '40001']);
const isRetryablePg = e => !!e && (RETRYABLE_PG.has(e.code) || (e.cause && RETRYABLE_PG.has(e.cause.code)));
const FINALISE_ATTEMPTS = 3;
async function finalise(args) {
  for (let attempt = 1; ; attempt++) {
    try { return await finaliseOnce(args); } catch (e) {
      if (!isRetryablePg(e)) throw e;
      log.warn('finalise met a concurrent calendar update; retrying', { attempt, code: (e.cause && e.cause.code) || e.code });
      if (attempt >= FINALISE_ATTEMPTS) {
        throw err(409, 'The calendar was updating this invoice at the same moment, so it was not finalised. Nothing was changed — press Finalise again.', 'FINALISE_BUSY');
      }
      await new Promise(r => setTimeout(r, 100 * attempt + Math.floor(Math.random() * 100)));
    }
  }
}

async function finaliseOnce({ pool = defaultPool, orgId, userId, invoiceId }) {
  await finaliseStep('splose', () => clearNumberOfSplose(pool, orgId, userId, invoiceId));
  // Render outside the lock from current data, then re-check under the lock that nothing moved.
  const { vm } = await finaliseStep('read', () => pdfViewModel(pool, orgId, invoiceId));
  vm.draft = false;
  vm.invoice.status = 'READY';
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!EDITABLE_STATUSES.includes(inv.status)) throw err(409, 'Invoice is not a draft', 'INVOICE_LOCKED');
    if (inv.status === 'NEEDS_ATTENTION') throw err(409, 'Resolve the attention items (recipient / NDIS number) first', 'NEEDS_ATTENTION');
    const held = await blockingItems(tx, inv);
    if (held.length) throw err(409, `Fix what holds this invoice first (Needs attention): ${held.join('; ')}`, 'NEEDS_ATTENTION');
    if (inv.is_stale) throw err(409, 'A source calendar event changed — press Update from calendar on the invoice, then finalise', 'STALE');
    if (!inv.payer_name) throw err(409, 'The invoice has no recipient', 'NO_RECIPIENT');
    const business = await Settings.businessProfile(tx, orgId);
    if (!business.abn) throw err(409, 'Set the business ABN in Billing Settings before finalising a tax invoice', 'NO_ABN');
    const { rows: [{ n, total }] } = await tx.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0) AS total FROM invoice_lines WHERE invoice_id = $1 AND line_status = 'ACTIVE'`, [invoiceId]);
    if (!n) throw err(409, 'The invoice has no active lines', 'EMPTY');
    if (M.toCents(total) !== M.toCents(inv.subtotal)) throw err(409, 'Invoice totals are out of date — regenerate first', 'TOTALS_MISMATCH');
    if (vm.invoice.total !== inv.total || vm.lines.length !== n) throw err(409, 'The invoice changed while finalising — try again', 'CHANGED');
    const bytes = await finaliseStep('pdf', () => renderInvoicePdf(vm));
    await finaliseStep('save', () => tx.query(
      `UPDATE invoices SET status = 'READY', finalised_at = NOW(), finalised_by_user_id = $2, updated_at = NOW() WHERE id = $1`,
      [invoiceId, userId]));
    const doc = await finaliseStep('store', () => storeDocument(tx, orgId, userId, { ...inv, status: 'READY' }, bytes, true));
    // The payer directory remembers where this client's invoice went (migration 083).
    // A bookkeeping extra: it never stops an invoice being finalised.
    await tx.query('SAVEPOINT payer_directory');
    try { await PD.recordOpalInvoice(tx, orgId, inv, userId); await tx.query('RELEASE SAVEPOINT payer_directory'); }
    catch (e) { await tx.query('ROLLBACK TO SAVEPOINT payer_directory'); log.warn('payer directory not updated on finalise', { code: e && e.code }); }
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.finalised', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { status: inv.status }, after: { status: 'READY', total: inv.total, documentSha256: doc.sha256 } });
    return { status: 'READY', documentId: doc.id };
  });
}

function statusForPaid(inv, paidCents) {
  const totalCents = M.toCents(inv.total);
  if (paidCents >= totalCents) return 'PAID';
  if (paidCents > 0) return 'PART_PAID';
  return inv.sent_status === 'SENT' ? 'SENT' : 'READY';
}

async function recordPayment({ pool = defaultPool, orgId, userId, invoiceId, input }) {
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!['READY', 'SENT', 'PART_PAID'].includes(inv.status)) throw err(409, 'Payments can be recorded only on a finalised, unpaid invoice', 'INVALID_STATE');
    let cents; try { cents = M.toCents(input.amount); } catch (_) { throw err(400, 'Amount is invalid'); }
    if (!(cents > 0)) throw err(400, 'Amount must be positive');
    const outstanding = M.toCents(inv.total) - M.toCents(inv.amount_paid);
    if (cents > outstanding) throw err(400, `Amount exceeds the outstanding ${M.formatAud(outstanding)}`, 'OVERPAYMENT');
    if (!S.isYmd(input.paidOn)) throw err(400, 'Enter the real day it was paid');
    const { rows: [p] } = await tx.query(
      `INSERT INTO invoice_payments (invoice_id, organisation_id, amount, paid_on, method, reference, recorded_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [invoiceId, orgId, M.fromCents(cents), input.paidOn, input.method ? String(input.method).slice(0, 40) : null,
        input.reference ? String(input.reference).slice(0, 255) : null, userId]);
    const paid = M.toCents(inv.amount_paid) + cents;
    const status = statusForPaid(inv, paid);
    await tx.query(`UPDATE invoices SET amount_paid = $2, status = $3, updated_at = NOW() WHERE id = $1`, [invoiceId, M.fromCents(paid), status]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.payment_recorded', entityType: 'invoice_payment', entityId: p.id, invoiceId,
      before: { status: inv.status, amountPaid: inv.amount_paid }, after: { status, amountPaid: M.fromCents(paid), payment: M.fromCents(cents), paidOn: input.paidOn } });
    return { status, amountPaid: M.fromCents(paid), outstanding: M.fromCents(M.toCents(inv.total) - paid) };
  });
}

async function markSent({ pool = defaultPool, orgId, userId, invoiceId, sentTo, via }) {
  const out = await withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!['READY', 'SENT', 'PART_PAID', 'PAID'].includes(inv.status)) throw err(409, 'Finalise the invoice before sending it', 'NOT_FINAL');
    const status = inv.status === 'READY' ? 'SENT' : inv.status;
    const firstVia = String(via || 'manual').startsWith('email') ? 'email' : (via === 'sms' ? 'sms' : 'manual');
    // Marked sent by hand: held like email, SMS and the Xero copy (audit B303). An email or SMS that has
    // already gone out is recorded whatever happened since its claim.
    let stamped = { changed: false };
    if (firstVia === 'manual' && inv.status === 'READY') {
      await assertNotHeld(tx, inv);
      stamped = await stampSendDatesTx(tx, { orgId, userId, invoiceId, via: 'manual' });
    }
    await tx.query(`UPDATE invoices SET sent_status = 'SENT', sent_at = COALESCE(CASE WHEN sent_status = 'SENT' THEN sent_at END, NOW()), sent_to = $2, status = $3,
                           sent_via = COALESCE(sent_via, $4), updated_at = NOW() WHERE id = $1`,
      [invoiceId, sentTo ? String(sentTo).slice(0, 255) : null, status, firstVia]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.sent', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { status: inv.status, sentStatus: inv.sent_status }, after: { status, sentStatus: 'SENT', via: via || 'manual', sentTo: sentTo || null } });
    return { status, stamped: stamped.changed };
  });
  if (out.stamped) await ensureFinalPdf({ pool, orgId, userId, invoiceId, reason: 'Issued the day it was sent: made again with its issue and due dates' });
  return { status: out.status };
}

/**
 * Claim the right to email an invoice (migration 091), under its row lock:
 * a double click, a retry or a second user can never send it twice. A sent
 * invoice is resent only when `resend` is asked for explicitly; an attempt
 * still in flight (SENDING, under 10 minutes old) is refused.
 */
const SENDING_STALE_MS = 10 * 60 * 1000;
/** An email send claimed under SENDING_STALE_MS ago — still in flight. Older, it never finished. */
function sendInFlight(inv) {
  return inv.sent_status === 'SENDING' && !!inv.email_attempted_at
    && Date.now() - new Date(inv.email_attempted_at).getTime() < SENDING_STALE_MS;
}
async function claimSend({ pool, orgId, invoiceId, resend = false, batchId = null }) {
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (!FINAL_STATUSES.includes(inv.status)) throw err(409, 'Finalise the invoice before emailing it', 'NOT_FINAL');
    if (inv.sent_status === 'SENDING') {
      if (sendInFlight(inv)) {
        throw err(409, 'This invoice is being sent right now', 'SEND_IN_PROGRESS');
      }
      // An attempt that never finished: the email may have gone. Only a deliberate resend sends it.
      if (!resend) throw err(409, 'An earlier send of this invoice did not finish, so it may already have been emailed. Check with the payer, then use Email invoice to resend.', 'SEND_OUTCOME_UNKNOWN');
    }
    if (inv.sms_status === 'SENDING') throw err(409, 'This invoice is being sent by SMS right now', 'SEND_IN_PROGRESS');
    if ((inv.sent_status === 'SENT' || inv.sms_status === 'SENT') && !resend) throw err(409, 'This invoice has already been sent', 'ALREADY_SENT');
    await assertNotHeld(tx, inv);
    await tx.query(`UPDATE invoices SET sent_status = 'SENDING', email_attempted_at = NOW(), email_last_error = NULL,
                           email_batch_id = COALESCE($2, email_batch_id), updated_at = NOW() WHERE id = $1`, [invoiceId, batchId]);
    return inv;
  });
}

async function sendFailed({ pool, orgId, userId, invoiceId, reason, previous }) {
  const msg = String(reason || 'Sending failed').slice(0, 300);
  await withTx(pool, async tx => {
    await lockInvoice(tx, orgId, invoiceId);
    // A resend that fails leaves an earlier successful send standing.
    await tx.query(`UPDATE invoices SET sent_status = CASE WHEN $3 = 'SENT' THEN 'SENT' ELSE 'FAILED' END,
                           email_last_error = $2, updated_at = NOW() WHERE id = $1`, [invoiceId, msg, previous || null]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.email_failed', entityType: 'invoice', entityId: invoiceId, invoiceId,
      after: { reason: msg } });
  });
}

/** A failure the owner can read — never a stack, an address or the mail body. */
function inv_smsSent(inv) { return inv.sms_status === 'SENT'; }

function sendErrorText(e) {
  if (e && e.code === 'EMAIL_NOT_CONFIGURED') return 'Email is not set up for this portal';
  const status = e && (e.status || e.statusCode);
  if (status === 403) return 'The mailbox refused to send (Mail.Send permission)';
  if (status === 404) return 'The sending mailbox was not found';
  if (status === 429) return 'Microsoft 365 is limiting sending; try again shortly';
  return 'The email could not be sent';
}

/** Email the final PDF through the shared mail transport, exactly once unless `resend`. */
async function emailInvoice({ pool = defaultPool, orgId, userId, invoiceId, to, subject = null, body = null, mailer, resend = false, batchId = null, hooks = {} }) {
  const email = mailer || require('../email');
  const { rows: [pre] } = await pool.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2`, [invoiceId, orgId]);
  if (!pre) throw err(404, 'Invoice not found');
  if (!FINAL_STATUSES.includes(pre.status)) throw err(409, 'Finalise the invoice before emailing it', 'NOT_FINAL');
  const recipient = to || pre.payer_email;
  if (inv_smsSent(pre) && !resend) throw err(409, 'This invoice has already been sent', 'ALREADY_SENT');
  if (!recipient || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) throw err(400, 'No valid recipient email address', 'NO_EMAIL');
  if (typeof email.isEmailConfigured === 'function' && !email.isEmailConfigured()) return { sent: false, reason: 'EMAIL_NOT_CONFIGURED' };
  await assertNotHeld(pool, pre);   // before Xero is given a copy
  await stampSendDates({ pool, orgId, userId, invoiceId, via: 'email' });   // before Xero is given a copy
  if (hooks.beforeEmail) await hooks.beforeEmail({ pool, orgId, userId, invoiceId });
  const inv = await claimSend({ pool, orgId, invoiceId, resend, batchId });
  let result;
  try {
    const pdf = await currentPdf({ pool, orgId, userId, invoiceId });
    const business = await Settings.businessProfile(pool, orgId);
    // A short message with the PDF attached, no web link (owner, 31 Dec 2026). The owner may edit it.
    const D = require('./invoice-delivery');
    const draft = D.defaultEmail(inv, business);
    const m = D.renderEmail({ subject: subject || draft.subject, body: body || draft.body }, email.escapeHtml, business);
    result = await email.sendTemplated({ to: recipient, subject: m.subject, html: m.html, text: m.text,
      fromName: business.name, replyTo: business.email,
      attachments: [{ filename: pdf.fileName, content: pdf.bytes, contentType: 'application/pdf' }, require('./invoice-email-signature').logoAttachment()] });
  } catch (e) {
    await sendFailed({ pool, orgId, userId, invoiceId, reason: sendErrorText(e), previous: inv.sent_status });
    throw err(502, sendErrorText(e), 'SEND_FAILED');
  }
  if (result && result.skipped) {
    await sendFailed({ pool, orgId, userId, invoiceId, reason: 'Email is not set up for this portal', previous: inv.sent_status });
    return { sent: false, reason: 'EMAIL_NOT_CONFIGURED' };
  }
  // The email has gone: record it. A failure here must not look like "not sent".
  await withTx(pool, async tx => {
    await lockInvoice(tx, orgId, invoiceId);
    await tx.query(`UPDATE invoices SET email_send_count = email_send_count + 1 WHERE id = $1`, [invoiceId]);
  }).catch(() => {});
  await markSent({ pool, orgId, userId, invoiceId, sentTo: recipient, via: resend ? 'email (resend)' : 'email' });
  return { sent: true, to: recipient };
}

/**
 * "Send selected": for each ticked invoice, in order — finalise a draft,
 * copy it to Xero when that is switched on (hooks.beforeEmail), then email
 * it to its payer. One at a time with a short pause (Microsoft 365 allows
 * about 30 messages a minute). Every invoice gets its own outcome; nothing
 * already sent is sent again. One batch per organisation at a time.
 */
const BATCH_MAX = 100;
const runningBatches = new Set();
async function sendBatch({ pool = defaultPool, orgId, userId, ids, mailer, pauseMs = 2200, hooks = {} }) {
  const email = mailer || require('../email');
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))];
  if (!list.length) throw err(400, 'Choose at least one invoice', 'NO_INVOICES');
  if (list.length > BATCH_MAX) throw err(400, `Send at most ${BATCH_MAX} invoices at a time`, 'TOO_MANY');
  if (typeof email.isEmailConfigured === 'function' && !email.isEmailConfigured()) {
    throw err(409, 'Email is not set up for this portal, so nothing was sent', 'EMAIL_NOT_CONFIGURED');
  }
  if (runningBatches.has(orgId)) throw err(409, 'Another send is already running', 'BATCH_RUNNING');
  runningBatches.add(orgId);
  const batchId = require('crypto').randomUUID();
  const results = [];
  try {
    for (let i = 0; i < list.length; i++) {
      const id = list[i];
      const { rows: [inv] } = await pool.query(
        `SELECT id, invoice_number, status, sent_status, sms_status, payer_email, client_name, total FROM invoices WHERE id = $1 AND organisation_id = $2`, [id, orgId]);
      const base = { id, number: inv && inv.invoice_number, client: inv && inv.client_name, to: inv && inv.payer_email };
      if (!inv) { results.push({ ...base, outcome: 'skipped', code: 'NOT_FOUND', message: 'Invoice not found' }); continue; }
      if (inv.status === 'VOID') { results.push({ ...base, outcome: 'skipped', code: 'VOID', message: 'Voided' }); continue; }
      if (inv.sent_status === 'SENT' || inv.sms_status === 'SENT') { results.push({ ...base, outcome: 'skipped', code: 'ALREADY_SENT', message: 'Already sent' }); continue; }
      if (inv.sent_status === 'SENDING') { results.push({ ...base, outcome: 'skipped', code: 'SEND_OUTCOME_UNKNOWN', message: 'An earlier send did not finish — check, then resend it from the invoice' }); continue; }
      if (inv.status === 'NEEDS_ATTENTION' || (await blockingItems(pool, inv)).length) { results.push({ ...base, outcome: 'skipped', code: 'NEEDS_ATTENTION', message: 'Needs attention first' }); continue; }
      if (!inv.payer_email) { results.push({ ...base, outcome: 'skipped', code: 'NO_EMAIL', message: 'No email address for the payer' }); continue; }
      try {
        if (EDITABLE_STATUSES.includes(inv.status)) await finalise({ pool, orgId, userId, invoiceId: id });
        await stampSendDates({ pool, orgId, userId, invoiceId: id, via: 'email' });   // before the Xero copy
        if (hooks.beforeEmail) await hooks.beforeEmail({ pool, orgId, userId, invoiceId: id });
        const r = await emailInvoice({ pool, orgId, userId, invoiceId: id, mailer: email, batchId });
        if (!r.sent) results.push({ ...base, outcome: 'failed', code: r.reason, message: 'Email is not set up' });
        else results.push({ ...base, outcome: 'sent', to: r.to });
      } catch (e) {
        // Every Xero refusal is the owner's to act on (e.g. "the Xero copy could NOT be voided — void it in Xero"),
        // passed through as the single Email route does (audit D4).
        results.push({ ...base, outcome: 'failed', code: e.code || 'ERROR', message: (e.status && e.status < 500) || e.code === 'SEND_FAILED' || /^XERO_/.test(String(e.code || '')) ? e.message : 'Could not send' });
      }
      if (pauseMs && i < list.length - 1 && results[results.length - 1].outcome === 'sent') await new Promise(r => setTimeout(r, pauseMs));
    }
  } finally { runningBatches.delete(orgId); }
  const count = k => results.filter(r => r.outcome === k).length;
  return { batchId, sent: count('sent'), skipped: count('skipped'), failed: count('failed'), results };
}

/** Every reason voidInvoice would refuse, checked BEFORE anything is voided in Xero. */
function voidRefusal(inv) {
  if (inv.status === 'VOID') return err(409, 'Invoice is already void');
  if (M.toCents(inv.amount_paid) > 0) return err(409, 'Refund or reverse the recorded payments before voiding', 'HAS_PAYMENTS');
  // Only an attempt still in flight blocks a void. One older than SENDING_STALE_MS never finishes (the process
  // stopped, or markSent failed after the mail went): claimSend treats it as finished with an unknown outcome, and
  // so does void — otherwise the invoice could never be corrected.
  if (sendInFlight(inv)) return err(409, 'This invoice is being emailed; void it once that has finished', 'SEND_IN_PROGRESS');
  return null;
}
async function assertVoidable({ pool = defaultPool, orgId, invoiceId, reason }) {
  requireReason(reason);
  const { rows: [inv] } = await pool.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2`, [invoiceId, orgId]);
  if (!inv) throw err(404, 'Invoice not found');
  const r = voidRefusal(inv);
  if (r) throw r;
}

async function voidInvoice({ pool = defaultPool, orgId, userId, invoiceId, reason }) {
  const why = requireReason(reason);
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    const refusal = voidRefusal(inv);
    if (refusal) throw refusal;
    // An invoice copied to Xero is voided there first (xero-invoice-push beforeVoid); never leave a live Xero copy behind.
    const { rows: [xl] } = await tx.query(`SELECT state, may_be_in_xero FROM xero_invoice_links WHERE invoice_id = $1 FOR UPDATE`, [invoiceId]);
    if (require('./xero-invoice-push').linkHeld(xl)) throw err(409, 'This invoice is in Xero; void it through Opal so Xero is voided too', 'XERO_LINKED');
    await tx.query(`UPDATE invoice_view_links SET revoked_at = NOW() WHERE invoice_id = $1 AND revoked_at IS NULL`, [invoiceId]);
    await tx.query(`UPDATE invoices SET status = 'VOID', voided_at = NOW(), voided_by_user_id = $2, void_reason = $3, updated_at = NOW() WHERE id = $1`,
      [invoiceId, userId, why]);
    // Freeing the claims is what lets a corrected invoice be issued for the same events.
    await tx.query(`UPDATE invoice_lines SET line_status = 'VOIDED', updated_at = NOW() WHERE invoice_id = $1 AND line_status IN ('ACTIVE','REMOVED')`, [invoiceId]);
    await tx.query(`UPDATE trip_allocations SET is_current = FALSE WHERE id IN (SELECT trip_allocation_id FROM invoice_lines WHERE invoice_id = $1 AND trip_allocation_id IS NOT NULL)`, [invoiceId]);
    await tx.query(`UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(), resolved_by_user_id = $2, resolution_note = 'Invoice voided'
                     WHERE invoice_id = $1 AND status = 'OPEN'`, [invoiceId, userId]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.voided', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { status: inv.status, total: inv.total }, after: { status: 'VOID' }, reason: why });
    // Its work is not re-drafted here (one-click Restore stays possible): say which
    // weeks are not on a draft yet, here and in Needs attention (owner, audit A101).
    // A voided invoice whose work had been re-drafted onto this one: its item names those weeks again (audit A301).
    const VR = require('./voided-redraft');
    const others = (await VR.voidedSharingWork(tx, orgId, invoiceId)).filter(id => id !== invoiceId);
    const left = (await VR.sync(tx, orgId, { invoiceIds: [invoiceId, ...others], userId })).get(invoiceId) || null;
    return { status: 'VOID', invoice: inv, notOnDraft: left };
  });
}

/**
 * Restore a voided invoice (owner, 3 Dec 2026): it comes back as a DRAFT with
 * its own lines, to be checked and finalised again. Refused when its work has
 * since been billed on another invoice (the claims were freed by the void) —
 * that invoice must be voided or deleted first — and for rural-trip invoices,
 * which are reissued from the trip. An invoice that was emailed (owner, 31 Dec
 * 2026), or had a Xero copy (voided there; Xero keeps the number), takes a new number.
 */
async function restoreVoided({ pool = defaultPool, orgId, userId, invoiceId, reason }) {
  return withTx(pool, async tx => {
    const inv = await lockInvoice(tx, orgId, invoiceId);
    if (inv.status !== 'VOID') throw err(409, 'Only a voided invoice can be restored', 'NOT_VOID');
    if (inv.trip_id) throw err(409, 'A rural trip invoice is reissued from its trip, not restored', 'TRIP_INVOICE');
    const { rows: clash } = await tx.query(
      `SELECT DISTINCT o.invoice_number
         FROM invoice_lines l
         JOIN invoice_lines ol ON ol.invoice_id <> l.invoice_id AND ol.line_status IN ('ACTIVE','REMOVED') AND (
               (l.calendar_event_id IS NOT NULL AND ol.calendar_event_id = l.calendar_event_id AND ol.component = l.component
                 AND (l.component <> 'NF2F' OR ol.client_id IS NOT DISTINCT FROM l.client_id))
            OR (l.splose_activity_id IS NOT NULL AND ol.splose_activity_id = l.splose_activity_id))
         JOIN invoices o ON o.id = ol.invoice_id
        WHERE l.invoice_id = $1 AND l.line_status = 'VOIDED'
        ORDER BY o.invoice_number`, [invoiceId]);
    if (clash.length) {
      const nums = clash.map(r => r.invoice_number).join(', ');
      throw err(409, `This work is now billed on ${nums}. Void or delete ${clash.length > 1 ? 'those' : 'that'} first, then restore.`, 'RESTORE_CLAIMED');
    }
    // A Xero copy was voided in Xero, and Xero keeps that number: a new one here.
    const { rows: [xl] } = await tx.query(`SELECT * FROM xero_invoice_links WHERE invoice_id = $1`, [invoiceId]);
    let number = inv.invoice_number;
    if (xl || require('./invoice-delivery').wasEmailed(inv)) {
      number = await Settings.allocateInvoiceNumber(tx, orgId);
      if (xl) await tx.query(`DELETE FROM xero_invoice_links WHERE invoice_id = $1`, [invoiceId]);
      // The new number has never been emailed (sent_at stays, so it is still never deleted — audit A11).
      await tx.query(`UPDATE invoices SET email_send_count = 0 WHERE id = $1`, [invoiceId]);
    }
    await tx.query(
      `UPDATE invoice_lines SET line_status = CASE WHEN removed_at IS NOT NULL THEN 'REMOVED' ELSE 'ACTIVE' END, updated_at = NOW()
        WHERE invoice_id = $1 AND line_status = 'VOIDED'`, [invoiceId]);
    await tx.query(
      `UPDATE invoices SET status = 'DRAFT', invoice_number = $2, voided_at = NULL, voided_by_user_id = NULL, void_reason = NULL,
              finalised_at = NULL, finalised_by_user_id = NULL, sent_status = 'NOT_SENT', email_last_error = NULL,
              sms_status = 'NOT_SENT', sms_last_error = NULL,
              -- A draft is due 7 days after its issue date, always (owner, 7 Dec 2026) — an
              -- invoice voided under the old payment terms comes back on the rule (G1-3).
              due_date = issue_date + $3::int,
              updated_at = NOW() WHERE id = $1`, [invoiceId, number, DUE_DAYS]);
    // An old final PDF stays as history; finalising again stores a new one.
    await tx.query(`UPDATE invoice_documents SET is_final = FALSE WHERE invoice_id = $1 AND is_final`, [invoiceId]);
    const t = await refreshTotals(tx, invoiceId);
    await require('./voided-redraft').sync(tx, orgId, { invoiceIds: [invoiceId], userId });   // its "not on a draft yet" item closes
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.restored', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { status: 'VOID', invoiceNumber: inv.invoice_number, voidReason: inv.void_reason, dueDate: ymdOf(inv.due_date), xeroLink: xl ? { state: xl.state, xeroInvoiceId: xl.xero_invoice_id || null } : null },
      after: { status: 'DRAFT', invoiceNumber: number, dueDate: S.addDays(ymdOf(inv.issue_date), DUE_DAYS) }, reason: reason ? String(reason).slice(0, 500) : 'Restored from Voided' });
    return { status: 'DRAFT', invoiceNumber: number, total: M.fromCents(t.totalCents) };
  });
}

/**
 * Void & reissue: void the invoice (freeing its claims) and regenerate a new
 * draft from the same sources with today's calendar and profile data. The new
 * draft records which invoice it replaces. The void stands on its own: if the
 * new draft cannot be made, the error says so and how to make it.
 */
async function voidAndReissue({ pool = defaultPool, orgId, userId, invoiceId, reason }) {
  const { invoice: inv } = await voidInvoice({ pool, orgId, userId, invoiceId, reason });
  const Gen = require('./invoice-generation');
  let result, outOfDate = null;
  const notMade = (e) => {
    const why = e.code === 'CHANGED_DURING_RUN' ? 'the calendar or billing details kept changing'
      : e.status && e.status < 500 ? String(e.message).replace(/[.\s]+$/, '') : 'something went wrong';
    const from = ymd(inv.period_start), to = ymd(inv.period_end);
    const long = (Date.parse(to) - Date.parse(from)) / 86400e3 > 90;   // a run takes at most three months
    return err(409, `Invoice ${inv.invoice_number} is now void, but its new draft could not be made (${why}). `
      + (inv.trip_id ? 'Open the trip and press Generate Trip Invoices to make it.'
        : `To make it, open Complete invoicing, choose ${S.displayDate(from)} to ${S.displayDate(to)}${long ? ', up to three months at a time,' : ''} and press Prepare selected period.`), 'VOIDED_NOT_REISSUED');
  };
  try {
    if (inv.trip_id) {
      result = await require('./trips').generateTripInvoices({ pool, orgId, userId, tripId: inv.trip_id });
    } else {
      result = await Gen.runInvoicing({ pool, orgId, userId, kind: 'REISSUE', clientIds: [inv.client_id],
        from: ymd(inv.period_start), to: ymd(inv.period_end) });
    }
  } catch (e) {
    if (!(e.status && e.status < 500)) log.error('reissue: the invoice was voided but its run failed', { invoiceId, error: e });
    if (!e.summary) throw notMade(e);
    outOfDate = e; result = e;   // saved, but edited again as it was: still the replacement, so link it, then say so
  }
  const { rows } = await pool.query(
    `UPDATE invoices SET reissue_of_invoice_id = $2, updated_at = NOW()
      WHERE id = ANY($3::uuid[]) AND client_id = $4 AND organisation_id = $1 AND status IN ('DRAFT','NEEDS_ATTENTION')
      RETURNING id, invoice_number`, [orgId, invoiceId, result.summary.invoiceIds || [], inv.client_id]);
  if (rows[0]) {
    await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.reissued', entityType: 'invoice', entityId: rows[0].id,
      invoiceId: rows[0].id, before: { voidedInvoice: inv.invoice_number }, after: { newInvoice: rows[0].invoice_number }, reason });
  }
  if (outOfDate) {
    if (!rows[0]) throw notMade(outOfDate);
    throw err(409, `Invoice ${inv.invoice_number} is void and new draft ${rows[0].invoice_number} replaces it, but things were still changing as it was saved. Press Update from calendar on ${rows[0].invoice_number} before you finalise it.`, 'CHANGED_DURING_RUN');
  }
  return { voided: inv.invoice_number, reissued: rows[0] || null, summary: result.summary };
}

module.exports = {
  holdRuns, voidAndReissue, ensureFinalPdf, NUMBER_ORDER, HELD_SQL, assertNotHeld, blockingItems,
  EDITABLE_STATUSES, FINAL_STATUSES, withTx, listInvoices, invoiceCounts, getInvoiceDetail, editLine, setLineStatus,
  addManualLine, updateDraftHeader, updateDraftHeaderTx, profileSnapshot, currentPdf, readDocument, finalise, recordPayment, markSent, emailInvoice, sendBatch, claimSend, assertVoidable,
  voidInvoice, statusForPaid, pdfViewModel, undoLastEdit, resyncToCalendar, handChanges, undoInfo, restoreVoided, stampSendDates, stampSendDatesTx, DUE_DAYS,
};

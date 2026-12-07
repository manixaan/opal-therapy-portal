'use strict';

/**
 * VOIDED WORK NOT ON A DRAFT YET (owner decision, 6 Dec 2026 — audit A101).
 *
 * Voiding an invoice frees its calendar work but does not re-draft it: the
 * whole period is NOT re-drafted on Void, so one-click Restore stays possible.
 * The live re-price re-drafts only the practitioner-week a calendar change
 * touches, so a multi-week voided invoice can come back as a partial draft that
 * looks complete. So the void says which weeks of its period are not on a draft
 * yet, and a Needs attention item (WARNING, tied to the client, linked to the
 * voided invoice) says the same, pointing at Complete invoicing over the voided
 * period. The item follows what is true: it updates as weeks are re-drafted and
 * closes once every voided session is on an invoice again (or its calendar
 * event is gone), or when the invoice is restored.
 */

const S = require('./session-billing');
const Issues = require('./billing-issues');

const TYPE = 'VOIDED_WORK_NOT_REDRAFTED';

const ymd = v => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));
function mondayOf(d) {
  const t = Date.parse(`${ymd(d)}T00:00:00Z`);
  const dow = new Date(t).getUTCDay();
  return new Date(t - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
}
const shortDate = d => S.displayDate(d).replace(/ \d{4}$/, '');

/**
 * For one voided invoice: the weeks (Mondays) whose calendar work is not on
 * an invoice again. Work counts as back on an invoice when the same event's
 * line (same component; same client for non-face-to-face) is on any invoice
 * that is not void — and as settled when its calendar event no longer exists.
 */
async function weeksNotRedrafted(q, invoiceId) {
  const { rows: [inv] } = await q.query(
    `SELECT id, organisation_id, client_id, invoice_number, status, trip_id,
            to_char(period_start,'YYYY-MM-DD') AS ps, to_char(period_end,'YYYY-MM-DD') AS pe
       FROM invoices WHERE id = $1`, [invoiceId]);
  if (!inv || inv.status !== 'VOID' || inv.trip_id) return { inv, weeks: [] };
  const { rows } = await q.query(
    `SELECT DISTINCT to_char(l.service_date,'YYYY-MM-DD') AS sd
       FROM invoice_lines l
       JOIN events e ON e.id = l.calendar_event_id AND COALESCE(e.is_deleted, FALSE) = FALSE
      WHERE l.invoice_id = $1 AND l.line_status = 'VOIDED' AND l.component IN ('SESSION','NF2F')
        -- Work before the invoicing start date is never re-drafted, so never missing (migration 121).
        AND NOT EXISTS (SELECT 1 FROM billing_settings bs WHERE bs.organisation_id = $2
                         AND bs.invoicing_starts_from IS NOT NULL AND l.service_date < bs.invoicing_starts_from)
        AND NOT EXISTS (SELECT 1 FROM invoice_lines o JOIN invoices oi ON oi.id = o.invoice_id
                         WHERE o.calendar_event_id = l.calendar_event_id AND o.component = l.component
                           AND (l.component <> 'NF2F' OR o.client_id IS NOT DISTINCT FROM l.client_id)
                           AND o.line_status IN ('ACTIVE','REMOVED') AND oi.status <> 'VOID')`, [invoiceId, inv.organisation_id]);
  const weeks = [...new Set(rows.map(r => mondayOf(r.sd)))].sort();
  return { inv, weeks };
}

function describe(inv, weeks) {
  const from = inv.ps, to = inv.pe;
  const list = weeks.map(w => `the week of ${shortDate(w)}`);
  const which = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  const message = `Work from voided invoice ${inv.invoice_number} in ${which} is not on a draft yet — run Complete invoicing for ${shortDate(from)}–${S.displayDate(to)} to draft it again (or Restore ${inv.invoice_number}).`;
  return { message, from, to, weeks };
}

/**
 * Bring the item for these voided invoices (default: every voided invoice that
 * has one open) up to date: raised or updated while weeks are missing, resolved
 * once none are. Returns, per invoice id, what is still missing (or null).
 */
async function sync(q, orgId, { invoiceIds = null, userId = null } = {}) {
  let ids = invoiceIds;
  if (!ids) {
    const { rows } = await q.query(
      `SELECT DISTINCT invoice_id FROM billing_issues WHERE organisation_id = $1 AND issue_type = $2 AND status = 'OPEN' AND invoice_id IS NOT NULL`,
      [orgId, TYPE]);
    ids = rows.map(r => r.invoice_id);
  }
  const out = new Map();
  for (const id of ids) {
    const { inv, weeks } = await weeksNotRedrafted(q, id);
    if (!inv || inv.organisation_id !== orgId) continue;
    const c = new Issues.IssueCollector();
    const key = c.raise(TYPE, { clientId: inv.client_id, extraKey: inv.id, invoiceId: inv.id, message: '',
      fixTarget: { kind: 'complete_run', from: inv.ps, to: inv.pe, invoiceId: inv.id } });
    if (weeks.length) {
      const d = describe(inv, weeks);
      const it = c.list()[0];
      it.message = d.message;
      await Issues.upsertIssue(q, orgId, null, it);
      out.set(id, d);
    } else {
      await q.query(
        `UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(), resolved_by_user_id = $3,
                resolution_note = $4
          WHERE organisation_id = $1 AND dedupe_key = $2 AND status = 'OPEN'`,
        [orgId, key, userId, inv.status === 'VOID' ? 'All of its work is on an invoice again' : 'Invoice restored']);
      out.set(id, null);
    }
  }
  return out;
}

/**
 * The voided invoices whose work is (or was) on this invoice — the partial
 * re-draft of a multi-week void. When that invoice is deleted or voided their
 * work is off a draft again, so their item must say so again, with every week
 * it now misses (audit A301). Call BEFORE a delete (the lines go with it).
 */
async function voidedSharingWork(q, orgId, invoiceId) {
  const { rows } = await q.query(
    `SELECT DISTINCT v.id
       FROM invoice_lines x
       JOIN invoice_lines l ON l.calendar_event_id = x.calendar_event_id AND l.component = x.component
                           AND (x.component <> 'NF2F' OR l.client_id IS NOT DISTINCT FROM x.client_id)
                           AND l.line_status = 'VOIDED' AND l.invoice_id <> x.invoice_id
       JOIN invoices v ON v.id = l.invoice_id AND v.status = 'VOID' AND v.organisation_id = $2 AND v.trip_id IS NULL
      WHERE x.invoice_id = $1 AND x.calendar_event_id IS NOT NULL AND x.component IN ('SESSION','NF2F')`, [invoiceId, orgId]);
  return rows.map(r => r.id);
}

module.exports = { TYPE, sync, weeksNotRedrafted, mondayOf, voidedSharingWork };

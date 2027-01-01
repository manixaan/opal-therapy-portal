'use strict';

/**
 * QUICK FIX — one Needs-attention item, fixed from a small pop-up, without a
 * full invoicing run (a run reads all of Splose and takes a minute or more).
 *
 * Remembering: a client fix is saved on the client's billing profile (and a
 * payer in the payer directory) by PUT /api/invoicing/clients/:id before this
 * is called, so every later run uses it. Here it is applied to the client's
 * open drafts straight away. A payer's email entered once is reused for every
 * client invoiced to that payer (the payer directory).
 *
 * Case noting: a session with no case noting in the calendar gets a case-noting
 * line priced like its session, placed straight after it on the draft.
 */

const M = require('./money');
const S = require('./session-billing');
const BP = require('./billing-profiles');
const SO = require('./splose-origin-work');
const { recordAudit } = require('./billing-audit');

const EDITABLE = ['DRAFT', 'NEEDS_ATTENTION'];
const RECIPIENT_ISSUES = ['CLIENT_MISSING_PAYER', 'NDIS_NUMBER_MISSING'];

function err(status, message, code) { return Object.assign(new Error(message), { status, code }); }

async function refreshTotals(tx, invoiceId) {
  const { rows } = await tx.query(`SELECT amount, gst_amount, line_status FROM invoice_lines WHERE invoice_id = $1`, [invoiceId]);
  const t = S.invoiceTotals(rows);
  await tx.query(`UPDATE invoices SET subtotal = $2, gst_total = $3, total = $4, updated_at = NOW() WHERE id = $1`,
    [invoiceId, M.fromCents(t.subtotalCents), M.fromCents(t.gstCents), M.fromCents(t.totalCents)]);
  return t;
}

/**
 * Copy the client's saved profile (payer, NDIS number) onto every open draft of
 * theirs, and close the recipient items it answers. Returns what changed.
 */
async function applyProfileToDrafts(tx, { orgId, userId, clientId, exceptInvoiceId = null }) {
  const p = await BP.getProfile(tx, orgId, clientId);
  if (!p) throw err(404, 'Client billing profile not found');
  const payer = BP.resolvePayer(p);
  const missing = [];
  if (!payer) missing.push('CLIENT_MISSING_PAYER');
  if (BP.ndisNumberRequired(p) && !p.ndis_number) missing.push('NDIS_NUMBER_MISSING');
  const { rows: drafts } = await tx.query(
    `SELECT * FROM invoices WHERE organisation_id = $1 AND client_id = $2 AND status = ANY($3::text[]) ORDER BY id FOR UPDATE`,
    [orgId, clientId, EDITABLE]);
  for (const inv of drafts) {
    if (exceptInvoiceId && inv.id === exceptInvoiceId) continue;   // the caller sets that one itself
    // Another BLOCKING item on this draft keeps it in Needs attention.
    const { rows: [other] } = await tx.query(
      `SELECT 1 FROM billing_issues WHERE organisation_id = $1 AND status = 'OPEN' AND severity = 'BLOCKING'
          AND invoice_id = $2 AND NOT (issue_type = ANY($3::text[])) LIMIT 1`, [orgId, inv.id, RECIPIENT_ISSUES]);
    const status = missing.length || other ? 'NEEDS_ATTENTION' : 'DRAFT';
    await tx.query(
      `UPDATE invoices SET ndis_number = $2, management_type = $3, payer_type = $4, payer_name = $5, payer_email = $6,
              payer_reference = $7, payer_address = $8, payer_key = $9, client_name = COALESCE($10, client_name),
              status = $11, updated_at = NOW()
        WHERE id = $1`,
      [inv.id, p.ndis_number || null, p.management_type || null, payer ? payer.type : null, payer ? payer.name : null,
        payer ? payer.email : null, payer ? payer.reference : null, payer ? payer.address : null, BP.payerKey(payer),
        p.participant_name || null, status]);
    // Not an undoable hand edit of this invoice (audit A3): it follows the client's profile,
    // and undoing the edit that changed the profile puts it back.
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.recipient_from_profile', entityType: 'invoice', entityId: inv.id,
      invoiceId: inv.id, before: { payer_name: inv.payer_name, payer_email: inv.payer_email, ndis_number: inv.ndis_number, status: inv.status },
      after: { payer_name: payer ? payer.name : null, payer_email: payer ? payer.email : null, ndis_number: p.ndis_number || null, status },
      reason: 'Quick fix from the client billing profile' });
  }
  // What is still missing holds the drafts, so it is said too: the item is raised
  // (or kept) and tied to the client's draft — the same item a run raises — never
  // a held draft with nothing to explain it (audit E201: a profile save that
  // clears the NDIS number or payer).
  const open = drafts.filter(d => !d.trip_id).sort((a, b) => new Date(a.created_at) - new Date(b.created_at))[0] || drafts[0];
  if (missing.length && open) {
    const Issues = require('./billing-issues');
    const { issueMessage } = require('./invoice-generation');
    const c = new Issues.IssueCollector();
    for (const type of missing) {
      c.raise(type, { clientId, invoiceId: open.id, message: issueMessage(type, null, p), fixTarget: { kind: 'client', clientId } });
    }
    for (const it of c.list()) await Issues.upsertIssue(tx, orgId, null, it);
  }
  const fixed = RECIPIENT_ISSUES.filter(t => !missing.includes(t));
  const { rowCount: resolved } = await tx.query(
    `UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(), resolved_by_user_id = $3, resolution_note = 'Quick fix'
      WHERE organisation_id = $1 AND client_id = $2 AND status = 'OPEN' AND issue_type = ANY($4::text[])`,
    [orgId, clientId, userId || null, fixed]);
  return { draftsUpdated: drafts.length, issuesResolved: resolved, stillMissing: missing, heldBy: open && missing.length ? open.id : null };
}

/** Case-noting minutes for a session that has none: a line after the session, priced like it. */
async function decideEvent(tx, { orgId, userId, eventId, decision }) {
  if (!['BILL', 'NOT_BILLABLE'].includes(decision)) throw err(400, 'Choose an answer');
  const { rows: [ev] } = await tx.query(
    `SELECT e.id FROM events e JOIN users u ON u.id = e.user_id WHERE e.id = $1 AND u.organisation_id = $2`, [eventId, orgId]);
  if (!ev) throw err(404, 'Calendar block not found');
  await tx.query(
    `INSERT INTO billing_event_decisions (event_id, organisation_id, decision, set_by_user_id) VALUES ($1,$2,$3,$4)
     ON CONFLICT (event_id) DO UPDATE SET decision = EXCLUDED.decision, set_by_user_id = EXCLUDED.set_by_user_id, set_at = NOW()`,
    [eventId, orgId, decision, userId || null]);
  await recordAudit(tx, { orgId, actorUserId: userId, action: 'billing.event_decided', entityType: 'event', entityId: eventId,
    after: { decision }, reason: 'Quick fix' });
  await tx.query(
    `UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(), resolved_by_user_id = $3, resolution_note = $4
      WHERE organisation_id = $1 AND calendar_event_id = $2 AND status = 'OPEN'
        AND issue_type IN ('REPORT_NOT_BILLED','TRAVEL_BLOCK_NOT_INVOICED','TRAVEL_BLOCK_NO_CLIENT','FLIGHT_NO_TRIP')`,
    [orgId, eventId, userId || null, 'Answered: ' + decision.toLowerCase().replace('_', ' ')]);
  return { ok: true, decision };
}

/**
 * A travel block for a client that is not one of the day's travel legs: bill its
 * minutes at the provider-travel rate for the client's zone, on the client's open draft.
 */
async function deleteDraft(tx, { orgId, userId, invoiceId }) {
  const { rows: [inv] } = await tx.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
  if (!inv) throw err(404, 'Invoice not found');
  if (!EDITABLE.includes(inv.status) || inv.finalised_at) throw err(409, 'Only a draft can be deleted. Void a finalised invoice instead.', 'INVOICE_LOCKED');
  const { rows: [x] } = await tx.query(`SELECT 1 FROM xero_invoice_links WHERE invoice_id = $1`, [invoiceId]);
  if (x) throw err(409, 'This invoice is linked to Xero; void it instead.', 'INVOICE_LOCKED');
  // A number that has ever gone to a payer (emailed, texted or marked sent — then
  // voided and restored, or reverted) is never hard-deleted with its sent PDF (audit A11).
  const { rows: [sent] } = await tx.query(
    `SELECT 1 FROM invoices i WHERE i.id = $1 AND (i.sent_at IS NOT NULL OR i.sms_sent_at IS NOT NULL OR COALESCE(i.email_send_count, 0) > 0
        OR EXISTS (SELECT 1 FROM billing_audit_events a WHERE a.invoice_id = i.id AND a.action = 'invoice.sent'))`, [invoiceId]);
  if (sent) throw err(409, `${inv.invoice_number} has already been sent to a payer, so it cannot be deleted. Void it instead.`, 'ALREADY_SENT');
  await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.draft_deleted', entityType: 'invoice', entityId: invoiceId, invoiceId,
    before: { invoice_number: inv.invoice_number, client_id: inv.client_id, total: inv.total, status: inv.status }, reason: 'Draft deleted' });
  // A travel block billed onto this draft goes back to being asked about.
  await tx.query(
    `DELETE FROM billing_event_decisions d USING invoice_lines l
      WHERE l.invoice_id = $1 AND d.organisation_id = $2 AND d.decision = 'BILL'
        AND d.event_id::text = l.calculation->>'travelBlock'`, [invoiceId, orgId]);
  // A voided invoice whose work was re-drafted onto this draft: that work is off a draft again (audit A301).
  const VR = require('./voided-redraft');
  const voided = await VR.voidedSharingWork(tx, orgId, invoiceId);
  await tx.query(`DELETE FROM invoices WHERE id = $1`, [invoiceId]);
  if (voided.length) await VR.sync(tx, orgId, { invoiceIds: voided, userId });
  return { ok: true, invoiceNumber: inv.invoice_number };
}

/**
 * The answer to a likely duplicate (LIKELY_DUPLICATE, billing/splose-origin-work.js):
 *   BOTH          two pieces of work: the held block bills too. Remembered for
 *                 this pair and client only; another look-alike asks again.
 *   NOT_BILLABLE  the same work: the held block never bills. It stays on the calendar.
 */
async function answerDuplicate(tx, { orgId, userId, issue, decision }) {
  const t = issue.fix_target || {};
  if (!['BOTH', 'NOT_BILLABLE'].includes(decision)) throw err(400, 'Choose an answer');
  // "Not billable" is kept for the whole block, so it would also drop the other clients' shares.
  if (decision === 'NOT_BILLABLE') {
    const { rows: [ev] } = await tx.query('SELECT custom_metadata FROM events WHERE id = $1', [issue.calendar_event_id]);
    if (ev && SO.clientsOf(ev).length > 1) {
      throw err(409, 'This block is for several clients. Open it on the calendar and take this client off it instead.', 'SEVERAL_CLIENTS');
    }
    await decideEvent(tx, { orgId, userId, eventId: issue.calendar_event_id, decision });
  } else {
    await SO.markDistinct(tx, { orgId, clientId: issue.client_id, pairs: Array.isArray(t.pairs) ? t.pairs : [] });
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'billing.duplicate_answered', entityType: 'event', entityId: issue.calendar_event_id,
      after: { decision, others: (t.pairs || []).length }, reason: 'Quick fix' });
  }
  await tx.query(
    `UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(), resolved_by_user_id = $3, resolution_note = $4
      WHERE id = $1 AND organisation_id = $2 AND status = 'OPEN'`,
    [issue.id, orgId, userId || null, decision === 'BOTH' ? 'Answered: both are real work' : 'Answered: the same work, not billed twice']);
  return { ok: true, decision };
}

module.exports = { applyProfileToDrafts, decideEvent, answerDuplicate, deleteDraft, refreshTotals, RECIPIENT_ISSUES };

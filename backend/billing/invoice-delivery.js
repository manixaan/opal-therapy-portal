'use strict';

/**
 * Invoice delivery + payment overrides (migration 098).
 *
 *   revertToDraft    READY → DRAFT, never once it has been emailed or is in Xero
 *   view links       in an SMS (and emails sent before 31 Dec 2026): random token, SHA-256 stored, 90 days
 *   email template   Splose-style wording; owner may edit to/subject/body
 *   sendSms          behind INVOICE_SMS_ENABLED (off) AND a configured provider (none yet)
 *   markPaid / cancelPayment  manual overrides, reason required, audited
 *
 * Payment precedence (Xero is primary):
 *   - Invoice NOT in Xero: Opal's own payment rows are the record. Mark as paid
 *     records a payment of the outstanding amount; Cancel payment reverses the
 *     payment rows (kept, stamped reversed_*).
 *   - Invoice in Xero: the Xero sync sets amount_paid. A manual override stores
 *     Xero's paid figure at that moment; the sync leaves the override alone while
 *     Xero still reports that same figure, and supersedes it — with an audit
 *     event `invoice.payment_override_superseded_by_xero` — as soon as Xero
 *     reports a different figure (new information wins, never silently).
 */

const crypto = require('crypto');
const M = require('./money');
const S = require('./session-billing');
const Settings = require('./billing-settings');
const { recordAudit } = require('./billing-audit');

function err(status, message, code) { return Object.assign(new Error(message), { status, code }); }
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
// A DATE column arrives as local midnight; toISOString() would shift it a day
// back in Perth (+8), which made the email's due date a day early (3 Dec 2026).
const ymd = v => {
  if (v == null) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = new Date(v);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function Life() { return require('./invoice-lifecycle'); }

async function isInXero(q, invoiceId) {
  // A failed copy that may have reached Xero counts too (audit D1, migration 112).
  return require('./xero-invoice-push').isLinked(q, invoiceId);
}

// ── Revert ────────────────────────────────────────────────────────────────

/**
 * Revert a finalised invoice to a draft. Once it has been EMAILED the only way
 * back is Void, then Restore under a new number (owner, 31 Dec 2026; replaces
 * the 9 Dec 2026 rule). One only marked as sent can still be reverted. Refused —
 * always with the reason — for:
 *   • an invoice that has been emailed;
 *   • money against it (paid, part paid, a manual "paid", any recorded payment);
 *   • a send still in flight;
 *   • a copy in Xero (pushed, in flight, or a failed copy that may be there):
 *     Xero never reuses a voided invoice's number, so the corrected invoice
 *     could not be copied to Xero again under its number. Void is the way.
 * A reverted invoice that had gone out keeps its email/SMS count and its
 * "sent" audit event and when it was first sent (sent_at), so its number is
 * never deleted (audit A11); the old view links stop working; the send state
 * is cleared so it can be sent again (the next send records its own time).
 */
function revertRefusal(inv) {
  if (inv.status === 'PAID' || inv.status === 'PART_PAID' || M.toCents(inv.amount_paid) > 0 || inv.payment_override === 'PAID') {
    return err(409, `${inv.invoice_number} has been paid${inv.status === 'PART_PAID' ? ' in part' : ''}, so it cannot go back to a draft. Reverse the payment first (in Xero, or Cancel payment), or correct it with Void.`, 'HAS_PAYMENTS');
  }
  if (inv.status === 'VOID') return err(409, 'A voided invoice is brought back with Restore, not Revert', 'NOT_REVERTIBLE');
  if (inv.status === 'DRAFT' || inv.status === 'NEEDS_ATTENTION') return err(409, 'This invoice is already a draft', 'NOT_REVERTIBLE');
  if (!['READY', 'SENT'].includes(inv.status)) return err(409, 'Only a finalised invoice can be reverted', 'NOT_REVERTIBLE');
  const inFlight = inv.sent_status === 'SENDING' && inv.email_attempted_at && Date.now() - new Date(inv.email_attempted_at).getTime() < 10 * 60 * 1000;
  if (inFlight || inv.sms_status === 'SENDING') return err(409, 'This invoice is being sent right now; revert it once that has finished', 'SEND_IN_PROGRESS');
  // An email whose outcome is unknown may have gone without being recorded: never turned back into a draft
  // (its number could then be deleted, audit A11). Resend it from Email invoice, or Void it.
  if (inv.sent_status === 'SENDING') return err(409, 'An earlier send of this invoice did not finish, so it may already have been emailed. Check with the payer, then use Email invoice to resend it, or Void it.', 'SEND_OUTCOME_UNKNOWN');
  if (wasEmailed(inv)) return err(409, `${inv.invoice_number} has been emailed, so it cannot go back to a draft. If only the address was wrong, use Email again. To change the invoice, Void it, then press Restore in Voided: its work comes back as a draft with a new number.`, 'EMAILED');
  return null;
}

/** The payer has (or had) this number by email. */
function wasEmailed(inv) {
  return Number(inv.email_send_count) > 0 || (inv.sent_status === 'SENT' && /^email/.test(String(inv.sent_via || '')));
}

async function revertToDraft({ pool, orgId, userId, invoiceId, reason }) {
  return Life().withTx(pool, async tx => {
    const { rows: [inv] } = await tx.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
    if (!inv) throw err(404, 'Invoice not found');
    const refusal = revertRefusal(inv);
    if (refusal) throw refusal;
    const { rows: [paid] } = await tx.query(`SELECT 1 FROM invoice_payments WHERE invoice_id = $1 LIMIT 1`, [invoiceId]);
    if (paid) throw err(409, `${inv.invoice_number} has payments recorded against it, so it cannot go back to a draft. Correct it with Void.`, 'HAS_PAYMENTS');
    if (await isInXero(tx, invoiceId)) {
      throw err(409, `${inv.invoice_number} is (or may already be) in Xero. Xero never reuses a voided invoice's number, so a reverted copy could not go back to Xero under ${inv.invoice_number} — it cannot be reverted. To send it to a corrected address, use Email again. To change the invoice, Void it (Xero's copy is voided too), then press Restore in Voided (or run Complete invoicing) to put its work back on a draft with a new number.`, 'IN_XERO');
    }
    const wasSent = inv.sent_status === 'SENT' || inv.sms_status === 'SENT' || inv.status === 'SENT' || !!inv.sent_at;
    await tx.query(`UPDATE invoices SET status = 'DRAFT', finalised_at = NULL, finalised_by_user_id = NULL, sent_status = 'NOT_SENT',
                           sent_to = NULL, sent_via = NULL,
                           email_last_error = NULL, sms_status = 'NOT_SENT', sms_last_error = NULL, updated_at = NOW() WHERE id = $1`, [invoiceId]);
    await tx.query(`UPDATE invoice_view_links SET revoked_at = NOW() WHERE invoice_id = $1 AND revoked_at IS NULL`, [invoiceId]);
    // The final PDF is kept as history but is no longer "the" final: re-finalising stores a new one.
    await tx.query(`UPDATE invoice_documents SET is_final = FALSE WHERE invoice_id = $1 AND is_final`, [invoiceId]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.reverted_to_draft', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { status: inv.status, finalisedAt: inv.finalised_at, sentStatus: inv.sent_status, sentAt: inv.sent_at, sentTo: inv.sent_to,
        sentVia: inv.sent_via, smsStatus: inv.sms_status, emailSendCount: inv.email_send_count },
      after: { status: 'DRAFT', wasSent }, reason: reason ? String(reason).slice(0, 500) : (wasSent ? 'Reverted after it was sent, to correct and send again' : null) });
    return { status: 'DRAFT', wasSent };
  });
}

// ── View links ────────────────────────────────────────────────────────────

const VIEW_LINK_DAYS = 90;
async function createViewLink(q, { orgId, userId, invoiceId }) {
  const token = crypto.randomBytes(32).toString('base64url');
  await q.query(`INSERT INTO invoice_view_links (token_hash, invoice_id, organisation_id, created_by_user_id, expires_at)
                 VALUES ($1,$2,$3,$4, NOW() + ($5 || ' days')::interval)`, [sha(token), invoiceId, orgId, userId || null, String(VIEW_LINK_DAYS)]);
  return { token, url: `${require('../email').getBaseUrl()}/invoice/view/${token}` };
}

/** The invoice behind a view token, or null (unknown, expired, revoked, void, not final). */
async function resolveViewLink(q, token) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(String(token || ''))) return null;
  const { rows: [r] } = await q.query(
    `SELECT l.invoice_id, l.organisation_id, i.status FROM invoice_view_links l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.token_hash = $1 AND l.revoked_at IS NULL AND l.expires_at > NOW()`, [sha(token)]);
  if (!r || !Life().FINAL_STATUSES.includes(r.status)) return null;
  await q.query(`UPDATE invoice_view_links SET last_viewed_at = NOW(), view_count = view_count + 1 WHERE token_hash = $1`, [sha(token)]);
  return { invoiceId: r.invoice_id, orgId: r.organisation_id };
}

async function revokeViewLinks(q, invoiceId) {
  await q.query(`UPDATE invoice_view_links SET revoked_at = NOW() WHERE invoice_id = $1 AND revoked_at IS NULL`, [invoiceId]);
}

// ── Email template ────────────────────────────────────────────────────────

const LINK_TOKEN = '{link}';   // the view link in an SMS

/* A person is greeted by first name; a plan manager or other organisation by its whole name (never "Hi My,"). */
function firstName(inv) {
  const payer = String(inv.payer_name || '').trim();
  if (payer && !['PARTICIPANT', 'NOMINEE'].includes(inv.payer_type)) return payer;
  const n = payer || String(inv.client_name || '').trim();
  return n ? n.split(/\s+/)[0] : 'there';
}
function templateVars(inv, business) {
  const outstanding = M.toCents(inv.total) - M.toCents(inv.amount_paid);
  return {
    first: firstName(inv), number: inv.invoice_number, total: M.formatAud(M.toCents(inv.total)),
    outstanding: M.formatAud(outstanding), due: inv.due_date ? S.displayDate(ymd(inv.due_date)) : 'receipt',
    business: (business && business.name) || 'Opal Therapy',
  };
}
function defaultEmail(inv, business) {
  const v = templateVars(inv, business);
  return {
    to: inv.payer_email || '',
    subject: `Invoice ${v.number} from ${v.business}`,
    body: `Hi ${v.first},\n\nHere is invoice ${v.number} for ${v.total}.\n\nThe amount outstanding of ${v.outstanding} is due on ${v.due}.\n\n` +
      `The invoice is attached as a PDF.\n\nPlease reply to this email if you have any questions.`,
  };
}

/**
 * Owner-edited (or default) text → { subject, text, html }. No web link: the
 * invoice is attached as a PDF (owner, 31 Dec 2026). A line still carrying the
 * old {link} mark (a page opened before the change) is left out. The Opal Therapy Pty Ltd
 * signature closes every one, so a typed sign-off at the end is dropped.
 */
function renderEmail({ subject, body }, escapeHtml, business) {
  const Sig = require('./invoice-email-signature');
  const esc = escapeHtml || (s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const kept = String(body || '').slice(0, 5000).split(/\r?\n/).filter(l => !l.includes('{link}')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const text = require('../onboarding-email-layout').stripTrailingSignOff(kept);
  return { subject: String(subject || '').replace(/[\r\n]+/g, ' ').slice(0, 200),
    text: `${text}\n\nKind regards,\n\n${Sig.signatureText(business)}\n`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:21px;color:#000000;">${esc(text).replace(/\n/g, '<br>')}<br><br>Kind regards,<br><br></div>${Sig.signatureHtml(business)}` };
}

async function emailDraft(q, orgId, invoiceId) {
  const { rows: [inv] } = await q.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2`, [invoiceId, orgId]);
  if (!inv) throw err(404, 'Invoice not found');
  const business = await Settings.businessProfile(q, orgId);
  return defaultEmail(inv, business);
}

// ── SMS ───────────────────────────────────────────────────────────────────

let smsProvider = null;   // { send({ to, text }) } — none in production yet; tests inject one.
function setSmsProvider(p) { smsProvider = p; }
function smsEnabled() { return process.env.INVOICE_SMS_ENABLED === 'true'; }
function smsAvailable() { return smsEnabled() && !!smsProvider; }
const PHONE_RE = /^\+?[0-9 ()-]{8,20}$/;

async function sendSms({ pool, orgId, userId, invoiceId, to, text, hooks = {} }) {
  if (!smsEnabled()) throw err(409, 'Sending invoices by SMS is switched off', 'SMS_DISABLED');
  if (!smsProvider) throw err(409, 'No SMS provider is set up', 'SMS_NOT_CONFIGURED');
  const phone = String(to || '').trim();
  if (!PHONE_RE.test(phone)) throw err(400, 'Enter a valid mobile number', 'NO_PHONE');
  {
    const { rows: [pre] } = await pool.query(`SELECT status, sent_status, sms_status FROM invoices WHERE id = $1 AND organisation_id = $2`, [invoiceId, orgId]);
    if (!pre) throw err(404, 'Invoice not found');
    if (!Life().FINAL_STATUSES.includes(pre.status)) throw err(409, 'Finalise the invoice before sending it', 'NOT_FINAL');
    if (pre.sent_status === 'SENT' || pre.sms_status === 'SENT') throw err(409, 'This invoice has already been sent', 'ALREADY_SENT');
    await Life().assertNotHeld(pool, { id: invoiceId, status: pre.status });
  }
  // Issued the day it is first sent, due 7 days later — before Xero is given its copy (owner, 7 Dec 2026).
  await Life().stampSendDates({ pool, orgId, userId, invoiceId, via: 'sms' });
  // Every sent invoice is copied to Xero once, whichever way it goes out (audit D8):
  // the same hook as email, before anything is sent; Xero refusing stops the SMS.
  if (hooks.beforeEmail) await hooks.beforeEmail({ pool, orgId, userId, invoiceId });
  const inv = await Life().withTx(pool, async tx => {
    const { rows: [i] } = await tx.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
    if (!i) throw err(404, 'Invoice not found');
    if (!Life().FINAL_STATUSES.includes(i.status)) throw err(409, 'Finalise the invoice before sending it', 'NOT_FINAL');
    if (i.sent_status === 'SENT' || i.sms_status === 'SENT') throw err(409, 'This invoice has already been sent', 'ALREADY_SENT');
    if (i.sms_status === 'SENDING' || i.sent_status === 'SENDING') throw err(409, 'This invoice is being sent, or an earlier send did not finish', 'SEND_IN_PROGRESS');
    await tx.query(`UPDATE invoices SET sms_status = 'SENDING', sms_attempted_at = NOW(), sms_last_error = NULL WHERE id = $1`, [invoiceId]);
    return i;
  });
  const link = await createViewLink(pool, { orgId, userId, invoiceId });
  const business = await Settings.businessProfile(pool, orgId);
  const v = templateVars(inv, business);
  const msg = (text ? String(text).slice(0, 600) : `Hi ${v.first}, here is invoice ${v.number} for ${v.total}, due ${v.due}. View it at ${LINK_TOKEN} — ${v.business}`)
    .split(LINK_TOKEN).join(link.url);
  try {
    await smsProvider.send({ to: phone, text: msg });
  } catch (_) {
    await pool.query(`UPDATE invoices SET sms_status = 'FAILED', sms_last_error = 'The SMS could not be sent' WHERE id = $1`, [invoiceId]);
    await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.sms_failed', entityType: 'invoice', entityId: invoiceId, invoiceId });
    throw err(502, 'The SMS could not be sent', 'SEND_FAILED');
  }
  await pool.query(`UPDATE invoices SET sms_status = 'SENT', sms_sent_at = NOW(), sms_sent_to = $2 WHERE id = $1`, [invoiceId, phone.slice(0, 40)]);
  await Life().markSent({ pool, orgId, userId, invoiceId, sentTo: phone, via: 'sms' });
  return { sent: true, to: phone };
}

// ── Manual payment overrides ──────────────────────────────────────────────

function needReason(reason) {
  const r = String(reason || '').trim();
  if (r.length < 3) throw err(400, 'A reason is required', 'REASON_REQUIRED');
  return r.slice(0, 500);
}

async function markPaid({ pool, orgId, userId, invoiceId, reason, paidOn }) {
  const why = needReason(reason);
  return Life().withTx(pool, async tx => {
    const { rows: [inv] } = await tx.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
    if (!inv) throw err(404, 'Invoice not found');
    if (!['SENT', 'PART_PAID'].includes(inv.status)) throw err(409, 'Only a sent, unpaid invoice can be marked as paid', 'INVALID_STATE');
    const outstanding = M.toCents(inv.total) - M.toCents(inv.amount_paid);
    const { rows: [lk] } = await tx.query(`SELECT state, xero_amount_paid FROM xero_invoice_links WHERE invoice_id = $1 FOR UPDATE`, [invoiceId]);
    const inXero = lk && ['PUSHED', 'PENDING'].includes(lk.state);
    if (paidOn != null && paidOn !== '' && !S.isYmd(paidOn)) throw err(400, 'Enter the real day it was paid', 'BAD_DATE');
    const day = paidOn ? paidOn : new Date().toISOString().slice(0, 10);
    if (!inXero && outstanding > 0) {
      await tx.query(`INSERT INTO invoice_payments (invoice_id, organisation_id, amount, paid_on, method, reference, recorded_by_user_id)
                      VALUES ($1,$2,$3,$4,'Manual','Marked as paid',$5)`, [invoiceId, orgId, M.fromCents(outstanding), day, userId]);
    }
    await tx.query(`UPDATE invoices SET amount_paid = total, status = 'PAID', payment_override = $2, payment_override_at = NOW(),
                           payment_override_by_user_id = $3, payment_override_reason = $4, payment_override_xero_paid = $5, updated_at = NOW() WHERE id = $1`,
      [invoiceId, inXero ? 'PAID' : null, userId, why, inXero ? (lk.xero_amount_paid || '0') : null]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.marked_paid', entityType: 'invoice', entityId: invoiceId, invoiceId, reason: why,
      before: { status: inv.status, amountPaid: inv.amount_paid }, after: { status: 'PAID', amountPaid: inv.total, inXero: !!inXero, paidOn: day } });
    return { status: 'PAID', override: !!inXero };
  });
}

async function cancelPayment({ pool, orgId, userId, invoiceId, reason }) {
  const why = needReason(reason);
  return Life().withTx(pool, async tx => {
    const { rows: [inv] } = await tx.query(`SELECT * FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
    if (!inv) throw err(404, 'Invoice not found');
    if (!['PAID', 'PART_PAID'].includes(inv.status)) throw err(409, 'There is no payment to cancel', 'INVALID_STATE');
    const { rows: [lk] } = await tx.query(`SELECT state, xero_amount_paid FROM xero_invoice_links WHERE invoice_id = $1 FOR UPDATE`, [invoiceId]);
    const inXero = lk && ['PUSHED', 'PENDING'].includes(lk.state);
    if (!inXero) {
      await tx.query(`UPDATE invoice_payments SET reversed_at = NOW(), reversed_by_user_id = $2, reverse_reason = $3
                       WHERE invoice_id = $1 AND reversed_at IS NULL`, [invoiceId, userId, why]);
    }
    const status = inv.sent_status === 'SENT' ? 'SENT' : 'READY';
    await tx.query(`UPDATE invoices SET amount_paid = 0, status = $2, payment_override = $3, payment_override_at = NOW(),
                           payment_override_by_user_id = $4, payment_override_reason = $5, payment_override_xero_paid = $6, updated_at = NOW() WHERE id = $1`,
      [invoiceId, status, inXero ? 'CANCELLED' : null, userId, why, inXero ? (lk.xero_amount_paid || '0') : null]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.payment_cancelled', entityType: 'invoice', entityId: invoiceId, invoiceId, reason: why,
      before: { status: inv.status, amountPaid: inv.amount_paid }, after: { status, amountPaid: '0.00', inXero: !!inXero } });
    return { status, override: !!inXero };
  });
}

/**
 * Called by the Xero payment sync for an invoice carrying a manual override.
 * Returns true when the override still stands (Xero has said nothing new).
 */
function overrideStands(inv, xeroPaidCents) {
  if (!inv.payment_override) return false;
  return M.toCents(inv.payment_override_xero_paid || 0) === xeroPaidCents;
}

// ── Calendar: billing status per event ────────────────────────────────────

function statusWord(s) {
  if (s === 'DRAFT' || s === 'NEEDS_ATTENTION') return 'draft';
  if (s === 'READY') return 'finalised';
  if (s === 'SENT' || s === 'PART_PAID') return 'sent';
  if (s === 'PAID') return 'paid';
  return 'none';
}

/** Bulk send: every finalised invoice not yet sent, in number order (INV-9 before INV-10), as the invoice list sorts. */
async function unsentFinal(q, orgId) {
  const { rows } = await q.query(
    `SELECT id, invoice_number, client_name, payer_name, payer_email, total, sent_status, email_last_error,
            to_char(due_date,'YYYY-MM-DD') AS due_date, ${Life().HELD_SQL} AS held
       FROM invoices i WHERE organisation_id = $1 AND status = 'READY' AND sent_status IN ('NOT_SENT', 'FAILED') AND sms_status <> 'SENT'
      -- Number order, as the invoice list (INV-2 before INV-11 — audit E6).
      ORDER BY ${Life().NUMBER_ORDER} NULLS LAST, invoice_number`, [orgId]);
  return rows;
}

module.exports = {
  wasEmailed,
  revertRefusal,
  revertToDraft, createViewLink, resolveViewLink, revokeViewLinks, defaultEmail, renderEmail, emailDraft,
  setSmsProvider, smsEnabled, smsAvailable, sendSms, markPaid, cancelPayment, overrideStands, statusWord, unsentFinal,
  VIEW_LINK_DAYS,
};

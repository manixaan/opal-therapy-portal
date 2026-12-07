-- 118 — an invoice is due 7 days after it is issued, always (owner, 7 Dec 2026).
--
-- New drafts are made due = issue + 7, and the first send (email, SMS, Mark
-- sent) re-issues the invoice that day with due = issue + 7, whatever the
-- client's or payer's payment terms say (billing/invoice-lifecycle.js
-- stampSendDates). This brings the invoices that have not gone out yet into
-- line: open drafts, and finalised invoices not sent, not paid and not (possibly)
-- in Xero — billing_invoice_follows_calendar (migration 114) is exactly that
-- set. A finalised one's final PDF shows the old due date, so it is kept as
-- history and made again when next viewed or sent (ensureFinalPdf). Each
-- change is audited. Sent invoices are never touched. Re-runnable: a second run
-- finds nothing to change.

WITH old AS (
  SELECT i.id, i.organisation_id, i.status, i.issue_date, i.due_date
    FROM invoices i
   WHERE i.issue_date IS NOT NULL
     AND i.due_date IS DISTINCT FROM i.issue_date + 7
     AND billing_invoice_follows_calendar(i.id)
     FOR UPDATE
), upd AS (
  UPDATE invoices i SET due_date = old.issue_date + 7, updated_at = NOW()
    FROM old WHERE i.id = old.id
  RETURNING i.id
), docs AS (
  UPDATE invoice_documents d SET is_final = FALSE
    FROM old WHERE d.invoice_id = old.id AND old.status = 'READY' AND d.is_final
  RETURNING d.id
)
INSERT INTO billing_audit_events (organisation_id, actor_user_id, action, entity_type, entity_id, invoice_id, before_state, after_state, reason)
SELECT old.organisation_id, NULL, 'invoice.due_date_rule', 'invoice', old.id::text, old.id,
       jsonb_build_object('dueDate', to_char(old.due_date, 'YYYY-MM-DD')),
       jsonb_build_object('dueDate', to_char(old.issue_date + 7, 'YYYY-MM-DD'),
                          'finalPdfRemade', old.status = 'READY',
                          'updated', (SELECT COUNT(*) FROM upd) > 0,
                          'documentsRetired', (SELECT COUNT(*) FROM docs)),
       'Due 7 days after issue, always (owner, 7 Dec 2026)'
  FROM old;

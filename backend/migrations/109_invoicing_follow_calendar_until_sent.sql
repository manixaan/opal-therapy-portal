-- 109 — an invoice follows the calendar until it has gone out (owner, 5 Dec 2026).
--
-- The invoicing run now updates a finalised (Ready) invoice that has not been
-- emailed, SMSed, copied to Xero or paid exactly like a draft
-- (billing/invoice-generation.js UPDATABLE_SQL), and a hand-edited line is held
-- as edited without asking. Only an invoice that has gone out is held, and only
-- then does a calendar change raise an item.
--
-- 1. The source-change trigger no longer flags such an invoice "changed after
--    finalisation": the dirty-event worker (migration 105) re-prices it within
--    seconds instead.
-- 2. Items already open on those invoices — "Source event changed after
--    finalisation", "Invoiced line no longer matches the calendar" — are closed,
--    and their flag cleared: the invoice will follow the calendar.
-- 3. One catch-up: every calendar event on such an invoice is queued for the
--    worker, so each one is brought in line with today's calendar once.

CREATE OR REPLACE FUNCTION billing_invoice_follows_calendar(p_invoice_id UUID) RETURNS boolean AS $$
  SELECT i.status IN ('DRAFT', 'NEEDS_ATTENTION')
      OR (i.status = 'READY'
          AND (i.sent_status = 'NOT_SENT' OR (i.sent_status = 'FAILED' AND COALESCE(i.email_send_count, 0) = 0))
          AND COALESCE(i.sms_status, 'NOT_SENT') NOT IN ('SENT', 'SENDING')
          AND COALESCE(i.amount_paid, 0) = 0
          AND NOT EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = i.id AND xl.state IN ('PUSHED', 'PENDING')))
    FROM invoices i WHERE i.id = p_invoice_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION billing_flag_event_change_for(p_event_id UUID, p_what TEXT) RETURNS void AS $$
BEGIN
  UPDATE invoices i
     SET is_stale = TRUE,
         stale_reason = 'A source calendar event was ' || p_what || ' after this draft was calculated',
         updated_at = NOW()
   WHERE i.status IN ('DRAFT', 'NEEDS_ATTENTION')
     AND EXISTS (SELECT 1 FROM invoice_lines l
                  WHERE l.invoice_id = i.id AND l.calendar_event_id = p_event_id
                    AND l.line_status IN ('ACTIVE', 'REMOVED'));

  -- Only an invoice that has gone out is held; a finalised, unsent one follows the calendar.
  WITH flagged AS (
    UPDATE invoices i
       SET source_changed_after_finalise = TRUE, updated_at = NOW()
     WHERE i.status IN ('READY', 'SENT', 'PART_PAID', 'PAID')
       AND NOT billing_invoice_follows_calendar(i.id)
       AND EXISTS (SELECT 1 FROM invoice_lines l
                    WHERE l.invoice_id = i.id AND l.calendar_event_id = p_event_id
                      AND l.line_status = 'ACTIVE')
    RETURNING i.id, i.organisation_id, i.client_id, i.invoice_number
  )
  INSERT INTO billing_issues (organisation_id, issue_type, severity, client_id,
                              invoice_id, message, fix_target, dedupe_key)
  SELECT f.organisation_id, 'SOURCE_CHANGED_AFTER_FINALISE', 'BLOCKING', f.client_id, f.id,
         'Source calendar event was ' || p_what || ' after invoice ' || f.invoice_number
           || ' was sent. Void and reissue it, or dismiss if no correction is needed.',
         jsonb_build_object('kind', 'invoice', 'invoiceId', f.id, 'eventId', p_event_id),
         'SOURCE_CHANGED_AFTER_FINALISE|' || f.id || '|' || p_event_id
    FROM flagged f
  ON CONFLICT (organisation_id, dedupe_key) WHERE status = 'OPEN' DO NOTHING;
END;
$$ LANGUAGE plpgsql;

UPDATE billing_issues b
   SET status = 'RESOLVED', resolved_at = NOW(),
       resolution_note = 'The invoice was not sent: it follows the calendar (migration 109)'
 WHERE b.status = 'OPEN'
   AND b.issue_type IN ('SOURCE_CHANGED_AFTER_FINALISE', 'INVOICED_LINE_DIFFERS', 'CALENDAR_CHANGED_SINCE_EDIT')
   AND b.invoice_id IS NOT NULL
   AND billing_invoice_follows_calendar(b.invoice_id);

UPDATE invoices i
   SET source_changed_after_finalise = FALSE, updated_at = NOW()
 WHERE i.source_changed_after_finalise AND billing_invoice_follows_calendar(i.id);

-- Catch-up: the worker re-prices each queued event's week for its practitioner.
INSERT INTO invoicing_dirty_events (event_id, user_id, start_time, changed_at)
SELECT DISTINCT e.id, e.user_id, e.start_time, NOW()
  FROM invoices i
  JOIN invoice_lines l ON l.invoice_id = i.id AND l.line_status = 'ACTIVE' AND l.calendar_event_id IS NOT NULL
  JOIN events e ON e.id = l.calendar_event_id
 WHERE i.status = 'READY' AND billing_invoice_follows_calendar(i.id)
ON CONFLICT (event_id) DO UPDATE SET changed_at = NOW(), attempts = 0, last_error = NULL;

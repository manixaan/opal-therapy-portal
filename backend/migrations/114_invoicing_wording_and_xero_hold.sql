-- 114 — the calendar trigger agrees with the app (audit A12 + D1, 6 Dec 2026).
--
-- 1. An invoice whose Xero copy may exist (a failed copy that reached Xero —
--    xero_invoice_links.may_be_in_xero, migration 112) does not follow the
--    calendar: the trigger flags a change on it instead of treating it as unsent.
-- 2. The item a change to a sent invoice raises names what the page offers:
--    Void (its work goes back on a draft to correct and send), or Dismiss.
--    There has been no "Void & reissue" button since 1 Dec 2026.

CREATE OR REPLACE FUNCTION billing_invoice_follows_calendar(p_invoice_id UUID) RETURNS boolean AS $$
  SELECT i.status IN ('DRAFT', 'NEEDS_ATTENTION')
      OR (i.status = 'READY'
          AND (i.sent_status = 'NOT_SENT' OR (i.sent_status = 'FAILED' AND COALESCE(i.email_send_count, 0) = 0))
          AND COALESCE(i.sms_status, 'NOT_SENT') NOT IN ('SENT', 'SENDING')
          AND COALESCE(i.amount_paid, 0) = 0
          AND NOT EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = i.id
                            AND (xl.state IN ('PUSHED', 'PENDING') OR (xl.state = 'FAILED' AND xl.may_be_in_xero))))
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
           || ' went out. It was not changed. To correct it, Void it (its work goes back on a draft to correct and send); or dismiss this if no correction is needed.',
         jsonb_build_object('kind', 'invoice', 'invoiceId', f.id, 'eventId', p_event_id),
         'SOURCE_CHANGED_AFTER_FINALISE|' || f.id || '|' || p_event_id
    FROM flagged f
  ON CONFLICT (organisation_id, dedupe_key) WHERE status = 'OPEN' DO NOTHING;
END;
$$ LANGUAGE plpgsql;

UPDATE billing_issues
   SET message = replace(replace(message,
         ' was sent. Void and reissue it, or dismiss if no correction is needed.',
         ' went out. It was not changed. To correct it, Void it (its work goes back on a draft to correct and send); or dismiss this if no correction is needed.'),
         ' was finalised. Void and reissue it, or dismiss if no correction is needed.',
         ' was finalised. It was not changed. To correct it, Void it (its work goes back on a draft to correct and send); or dismiss this if no correction is needed.')
 WHERE status = 'OPEN' AND issue_type = 'SOURCE_CHANGED_AFTER_FINALISE' AND message LIKE '%Void and reissue it%';

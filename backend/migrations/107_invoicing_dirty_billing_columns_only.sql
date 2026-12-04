-- 107 — only a billing change re-prices (4 Dec 2026, production load fix).
--
-- 105's UPDATE trigger fired on ANY column change, so sync bookkeeping —
-- Outlook delta sync stamping synced_at/updated_at every 90 s, the push sweep's
-- attempt counters, Splose's last_synced_to_splose — queued every touched event
-- and re-priced its practitioner's week again and again. In production that
-- kept the database busy and ran the pool out of connections (slow pages,
-- 502s, "Internal error"). Now the bookkeeping columns are left out of the
-- comparison: anything else that changes is still a change.
--
-- 106's triggers on the related tables get the same treatment for their own
-- timestamps (a block-review re-classify that guesses the same thing is not a
-- change).
--
-- Plus the indexes the Needs attention / list / calendar-sync queries look up by.

DROP TRIGGER IF EXISTS trg_events_invoicing_dirty_upd ON events;
CREATE TRIGGER trg_events_invoicing_dirty_upd
  AFTER UPDATE ON events
  FOR EACH ROW WHEN (
    (to_jsonb(OLD) - ARRAY['updated_at', 'synced_at', 'last_synced_to_outlook', 'last_synced_to_splose',
                           'sync_status', 'last_modified_at', 'last_modified_by', 'outlook_change_key',
                           'outlook_last_modified_at', 'write_error', 'last_write_attempt_at',
                           'outlook_push_attempts', 'outlook_push_next_at', 'outlook_push_notified',
                           'sync_correlation_id', 'splose_sync_ignored_at', 'splose_sync_ignored_by',
                           'outlook_id', 'outlook_ical_uid', 'teams_meeting_id', 'created_at', 'deleted_at'])
    IS DISTINCT FROM
    (to_jsonb(NEW) - ARRAY['updated_at', 'synced_at', 'last_synced_to_outlook', 'last_synced_to_splose',
                           'sync_status', 'last_modified_at', 'last_modified_by', 'outlook_change_key',
                           'outlook_last_modified_at', 'write_error', 'last_write_attempt_at',
                           'outlook_push_attempts', 'outlook_push_next_at', 'outlook_push_notified',
                           'sync_correlation_id', 'splose_sync_ignored_at', 'splose_sync_ignored_by',
                           'outlook_id', 'outlook_ical_uid', 'teams_meeting_id', 'created_at', 'deleted_at'])
  )
  EXECUTE FUNCTION invoicing_mark_event_dirty();

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['event_billing_timers', 'calendar_event_billing', 'event_block_reviews', 'billing_event_decisions'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = t AND column_name = 'event_id') THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_invoicing_dirty ON %I', t, t);
      EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_invoicing_dirty_upd ON %I', t, t);
      EXECUTE format('CREATE TRIGGER trg_%s_invoicing_dirty AFTER INSERT OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION invoicing_mark_related_dirty()', t, t);
      EXECUTE format('CREATE TRIGGER trg_%s_invoicing_dirty_upd AFTER UPDATE ON %I FOR EACH ROW WHEN ('
        || '(to_jsonb(OLD) - ARRAY[''updated_at'', ''classified_at'', ''set_at'']) IS DISTINCT FROM '
        || '(to_jsonb(NEW) - ARRAY[''updated_at'', ''classified_at'', ''set_at''])) '
        || 'EXECUTE FUNCTION invoicing_mark_related_dirty()', t, t);
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_issues_open_invoice ON billing_issues (invoice_id) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS idx_billing_issues_open_client ON billing_issues (organisation_id, client_id) WHERE status = 'OPEN' AND invoice_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_billing_issues_event ON billing_issues (calendar_event_id);
CREATE INDEX IF NOT EXISTS idx_invoices_reissue_of ON invoices (reissue_of_invoice_id) WHERE reissue_of_invoice_id IS NOT NULL;

-- Rows that failed five times are never retried: clear them out.
DELETE FROM invoicing_dirty_events WHERE attempts >= 5;

-- 106 — Adjust travel, and fixes that clear Needs attention at once (owner, 4 Dec 2026).
--
-- 1. travel_day_adjustments: the owner's own split of one practitioner-day's
--    billable travel across its clients (Invoicing › Adjust travel), e.g. off
--    a client whose funding is running low. Every later run prices the day's
--    travel lines from it (billing/travel-billing.js allocateDay manualSplit),
--    so a re-sync never puts the rule book's split back. It applies only
--    while it still fits the day (same clients, each within its cap each way,
--    no more than the day's billable pool); otherwise the day is flagged
--    TRAVEL_SPLIT_OUTDATED. One row per practitioner and day; deleting it
--    returns the day to the rule book.
-- 2. The calendar → invoicing queue (migration 105) also hears the changes a
--    Needs attention fix makes outside the events table: a non-face-to-face
--    timer or its allocation, a session's attendance, a block review answer.
--    Each re-prices that event's week within seconds, so the item clears.

CREATE TABLE IF NOT EXISTS travel_day_adjustments (
  organisation_id      UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  practitioner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_date         DATE NOT NULL,
  client_minutes       JSONB NOT NULL,            -- { "<clientId>": minutes, ... }
  pool_minutes         NUMERIC(10,2),             -- the day's billable pool when saved
  reason               TEXT,
  updated_by_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organisation_id, practitioner_user_id, service_date)
);

CREATE OR REPLACE FUNCTION invoicing_mark_related_dirty() RETURNS trigger AS $$
DECLARE
  ev_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN ev_id := OLD.event_id; ELSE ev_id := NEW.event_id; END IF;
  INSERT INTO invoicing_dirty_events (event_id, user_id, start_time, changed_at)
  SELECT e.id, e.user_id, e.start_time, NOW() FROM events e WHERE e.id = ev_id
  ON CONFLICT (event_id) DO UPDATE SET changed_at = NOW(), attempts = 0, last_error = NULL;
  IF FOUND THEN PERFORM pg_notify('invoicing_dirty', ev_id::text); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['event_billing_timers', 'calendar_event_billing', 'event_block_reviews', 'billing_event_decisions'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = t AND column_name = 'event_id') THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_invoicing_dirty ON %I', t, t);
      EXECUTE format('CREATE TRIGGER trg_%s_invoicing_dirty AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION invoicing_mark_related_dirty()', t, t);
    END IF;
  END LOOP;
END $$;

-- 105 — calendar → invoicing, at once (owner, 4 Dec 2026).
--
-- Every write to a calendar event — portal, Outlook sync, Splose sync, the
-- phone app, a script — queues the event here and wakes the invoicing worker
-- (NOTIFY invoicing_dirty). The worker (billing/run-jobs.js dirtyTick) waits a
-- few seconds for edits to settle, re-prices the week(s) the event was and is
-- in for its practitioner, and pushes the changed invoices to the screens.
-- Being a trigger, no write path can miss it. The 3-minute live pass stays as
-- a safety net.
--
-- One row per event (a burst of edits is one row). old_start_time keeps the
-- start before a move, so the week it left is re-priced too.

CREATE TABLE IF NOT EXISTS invoicing_dirty_events (
  event_id        UUID PRIMARY KEY,
  user_id         UUID NOT NULL,
  start_time      TIMESTAMP,
  old_start_time  TIMESTAMP,
  changed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoicing_dirty_changed ON invoicing_dirty_events (changed_at);

CREATE OR REPLACE FUNCTION invoicing_mark_event_dirty() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO invoicing_dirty_events (event_id, user_id, start_time, changed_at)
    VALUES (OLD.id, OLD.user_id, OLD.start_time, NOW())
    ON CONFLICT (event_id) DO UPDATE SET changed_at = NOW(), attempts = 0, last_error = NULL;
    PERFORM pg_notify('invoicing_dirty', OLD.user_id::text);
    RETURN OLD;
  END IF;
  INSERT INTO invoicing_dirty_events (event_id, user_id, start_time, old_start_time, changed_at)
  VALUES (NEW.id, NEW.user_id, NEW.start_time,
          CASE WHEN TG_OP = 'UPDATE' AND OLD.start_time IS DISTINCT FROM NEW.start_time THEN OLD.start_time END, NOW())
  ON CONFLICT (event_id) DO UPDATE
     SET user_id = EXCLUDED.user_id, start_time = EXCLUDED.start_time,
         old_start_time = COALESCE(invoicing_dirty_events.old_start_time, EXCLUDED.old_start_time),
         changed_at = NOW(), attempts = 0, last_error = NULL;
  PERFORM pg_notify('invoicing_dirty', NEW.user_id::text);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_events_invoicing_dirty ON events;
CREATE TRIGGER trg_events_invoicing_dirty
  AFTER INSERT OR DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION invoicing_mark_event_dirty();

-- An update that changes nothing (a sync re-saving the same row) is no change.
DROP TRIGGER IF EXISTS trg_events_invoicing_dirty_upd ON events;
CREATE TRIGGER trg_events_invoicing_dirty_upd
  AFTER UPDATE ON events
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION invoicing_mark_event_dirty();

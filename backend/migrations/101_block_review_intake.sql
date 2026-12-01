-- ═══════════════════════════════════════════════════════════════════════════
-- 101 — Block review intake (1 Dec 2026)
--
-- Outlook-made blocks are classified on every sync (not only when the review
-- tab opens) and bill only once a person confirms them. What intake needs:
--
--   events.outlook_series_master_id  the recurring series an occurrence
--                                    belongs to ("apply to every occurrence")
--   events.outlook_show_as           free / busy / tentative / oof / …
--   events.outlook_is_all_day        all-day events are not appointments
--   events.outlook_response          the mailbox owner's response
--                                    (organizer / accepted / tentativelyAccepted
--                                     / declined / notResponded / none)
--   events.outlook_is_organizer      the owner organised it (vs. invited)
--   events.online_recheck            Teams/online facts unknown for this row:
--                                    the next full Outlook read fills them
--   events.teams_join_link           widened to TEXT (Teams join URLs are
--                                    routinely longer than 255 characters)
--
--   event_block_reviews.status       + 'client_pending': a client not yet on
--                                    the caseload ("client to be added") — held
--                                    out of invoicing, listed in To check
--   event_block_reviews.reason       why a row was auto-dismissed at intake
--                                    (all_day / free / declined / invitee)
--
-- Backfill without Graph: rows whose stored join link or place already says
-- Teams are marked online; future Outlook rows with no online facts are
-- marked for re-check on the next full sync. Idempotent: re-runnable.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_series_master_id TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_show_as TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_is_all_day BOOLEAN;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_response TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_is_organizer BOOLEAN;
ALTER TABLE events ADD COLUMN IF NOT EXISTS online_recheck BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE events ALTER COLUMN teams_join_link TYPE TEXT;

CREATE INDEX IF NOT EXISTS idx_events_outlook_series
  ON events (user_id, outlook_series_master_id)
  WHERE outlook_series_master_id IS NOT NULL;

ALTER TABLE event_block_reviews ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE event_block_reviews DROP CONSTRAINT IF EXISTS event_block_reviews_status_check;
ALTER TABLE event_block_reviews ADD CONSTRAINT event_block_reviews_status_check
  CHECK (status IN ('guessed', 'needs_input', 'client_pending', 'confirmed', 'dismissed'));

-- Backfill from stored data only (no Graph call).
UPDATE events SET is_teams_meeting = TRUE
 WHERE COALESCE(created_by_source, source) = 'outlook'
   AND COALESCE(is_teams_meeting, FALSE) = FALSE
   AND (teams_join_link IS NOT NULL
        OR location ~* '(microsoft teams meeting|teams\.microsoft\.com|zoom\.us/j/)');

UPDATE events SET online_recheck = TRUE
 WHERE COALESCE(created_by_source, source) = 'outlook'
   AND COALESCE(is_teams_meeting, FALSE) = FALSE
   AND teams_join_link IS NULL
   AND COALESCE(is_deleted, FALSE) = FALSE
   AND start_time >= NOW() - INTERVAL '30 days';

-- 120 — Splose support activities ride the draft queue (splose-activity-sync.js).
-- First written as 095 on branch splose-billable-activities (26 Nov 2026);
-- revived 7 Dec 2026 as records only, behind ENABLE_SPLOSE_SUPPORT_ACTIVITIES.
--
-- 058 allowed one live queue row per event. An appointment still has exactly
-- one; a non-face-to-face block becomes one support activity PER CLIENT, so
-- its live rows are unique per (event, client) instead. Appointment rows key
-- on '' and so keep the old one-per-event rule.

DROP INDEX IF EXISTS uniq_splose_sync_queue_live_event;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_splose_sync_queue_live_event_target
  ON splose_sync_queue (
    event_id,
    (CASE WHEN payload->>'target' = 'activity' THEN COALESCE(payload->>'patientId', '') ELSE '' END)
  )
  WHERE status IN ('pending', 'publishing', 'failed');

-- Splose's API cannot move or remove a support activity: the user changes it
-- in Splose by hand and presses "Done in Splose", which closes the row as
-- resolution 'by_hand' (no Splose write).
ALTER TABLE splose_sync_queue DROP CONSTRAINT IF EXISTS splose_sync_queue_resolution_chk;
ALTER TABLE splose_sync_queue
  ADD CONSTRAINT splose_sync_queue_resolution_chk
  CHECK (resolution IS NULL OR resolution IN ('linked', 'ignored', 'by_hand'));

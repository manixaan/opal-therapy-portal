-- ═══════════════════════════════════════════════════════════════════════════
-- 100 — Outlook push retry (portal → Outlook reliability, 1 Dec 2026)
--
-- The portal holds the master copy. A portal-made event whose Outlook create
-- or update failed (or was held) is retried by the server-side sweep
-- (outlook-push-sweep.js) with per-event exponential backoff:
--   outlook_push_attempts   failed sweep attempts so far
--   outlook_push_next_at    not retried before this time (NULL = due now)
--   outlook_push_notified   the "still not in Outlook" notice has been sent
-- Idempotent DDL: re-runnable after a partial failure.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_push_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_push_next_at TIMESTAMPTZ;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outlook_push_notified BOOLEAN NOT NULL DEFAULT FALSE;

-- The sweep's candidate scan: portal-made rows waiting for Outlook.
CREATE INDEX IF NOT EXISTS idx_events_outlook_push_due
  ON events (user_id, outlook_push_next_at)
  WHERE source = 'app' AND sync_status IN ('pending', 'error');

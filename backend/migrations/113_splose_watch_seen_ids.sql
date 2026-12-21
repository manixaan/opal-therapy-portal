-- 113 — the Splose watch remembers which issued Splose invoices it has handled (audit D5/D6, 6 Dec 2026).
--
-- The watch used a watermark (the highest issued id seen). A Splose invoice
-- still a draft on one look and issued later has a lower id than the
-- watermark, so it was never handled; and the watermark moved on even when
-- re-pricing that invoice's work failed. The watch now keeps the ids it has
-- handled; an issued id not in the set is new, and one whose re-pricing failed
-- stays out of the set so the next look tries again.

ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS splose_watch_seen_ids JSONB;

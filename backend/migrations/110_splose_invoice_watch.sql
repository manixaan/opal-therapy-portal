-- 110 — watch Splose invoicing while both systems invoice (owner, 6 Dec 2026).
--
-- billing_settings.splose_invoice_check (migration 104) is now the one switch
-- for everything the portal reads from Splose's invoicing. On: every few
-- minutes the portal reads Splose's invoice list, renumbers any open invoice
-- whose number Splose has since used, and re-prices the work on any new Splose
-- invoice so it leaves the portal's drafts. Off (once the migration to the
-- portal is complete): the portal never reads Splose's invoicing at all.
--
-- These columns remember where the watch got to, so a restart does not redo it.

ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS splose_watch_last_invoice_id BIGINT;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS splose_watch_last_at TIMESTAMPTZ;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS splose_watch_last_result JSONB;

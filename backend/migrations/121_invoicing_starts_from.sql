-- 121 — "Invoicing starts from" (owner, 7 Dec 2026; billing/invoicing-start.js).
--
-- Work dated before this day (sessions, non-face-to-face, reports, travel) is
-- never drafted, re-priced or flagged by any invoicing path: it was invoiced in
-- Splose before the portal took over. NULL = no start date (every date is
-- invoiced, the behaviour before this migration). Owner-only to change.

ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS invoicing_starts_from DATE;

COMMENT ON COLUMN billing_settings.invoicing_starts_from IS
  'Work dated before this day is never drafted, re-priced or flagged (owner setting, 121). NULL = no start date.';

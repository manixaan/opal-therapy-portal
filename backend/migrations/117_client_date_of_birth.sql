-- 117 — early intervention decided by age (owner, 7 Dec 2026).
--
-- A client aged 9 or under on the session date is billed under the Early
-- Childhood item codes (billing/early-intervention.js). The portal had no
-- client date of birth: it is filled from Splose's patient record (blanks
-- only, never over an owner's entry) or entered on the billing profile.
-- `date_of_birth_source` says which. An unknown date of birth is never
-- guessed: invoicing raises CLIENT_DOB_MISSING, which holds the client's
-- drafts until it is entered.
--
-- The per-event, per-client override lives on the event
-- (custom_metadata.eiOverrides) — no column needed.

ALTER TABLE billing_profiles ADD COLUMN IF NOT EXISTS date_of_birth DATE;
ALTER TABLE billing_profiles ADD COLUMN IF NOT EXISTS date_of_birth_source VARCHAR(12);
ALTER TABLE billing_profiles DROP CONSTRAINT IF EXISTS billing_profiles_dob_source_check;
ALTER TABLE billing_profiles ADD CONSTRAINT billing_profiles_dob_source_check
  CHECK (date_of_birth_source IS NULL OR date_of_birth_source IN ('SPLOSE', 'OWNER'));

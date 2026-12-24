-- 129: waitlist referrer columns (smart import).
--
-- A referral usually names two people: the client waiting for first contact
-- (contact_name / contact_phone / contact_email, unchanged) and the person who
-- referred them. These three nullable columns hold the referrer. Existing rows
-- keep their values and get NULLs here; nothing is backfilled or inferred.
-- Contact fields only: the same no-therapy-data screen applies in the API.

ALTER TABLE waitlist_entries ADD COLUMN IF NOT EXISTS referrer_name    VARCHAR(120);
ALTER TABLE waitlist_entries ADD COLUMN IF NOT EXISTS referrer_company VARCHAR(160);
ALTER TABLE waitlist_entries ADD COLUMN IF NOT EXISTS referrer_email   VARCHAR(200);

-- 137 — Quick marks on a referral contact: favourite, tags, not relevant.
-- Added columns with defaults only; no existing row's details change. The
-- trash is the archive from migration 130, so it needs nothing here.
ALTER TABLE referral_profiles ADD COLUMN IF NOT EXISTS favourite BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE referral_profiles ADD COLUMN IF NOT EXISTS not_relevant BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE referral_profiles ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';

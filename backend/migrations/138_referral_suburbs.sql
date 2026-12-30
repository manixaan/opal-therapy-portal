-- 138: the suburbs a referral contact's office is in, and the suburbs they cover.
--
-- Two separate facts, never worked out from each other. Nothing is filled in
-- here: every existing contact starts with no suburbs, and keeps the broad
-- areas it already has (office_regions, coverage_regions). An office does not
-- say what is covered, and a broad area does not say which suburbs.
--
-- 'confirmed' needs how it is known, and when. 'to_check' is somebody's note
-- that this suburb may be right. suburb_code is the ABS 2021 suburb code from
-- data/wa-suburbs.json; the route refuses any other.
CREATE TABLE IF NOT EXISTS referral_profile_suburbs (
  profile_id     UUID         NOT NULL REFERENCES referral_profiles(id) ON DELETE CASCADE,
  kind           VARCHAR(10)  NOT NULL CHECK (kind IN ('office', 'coverage')),
  suburb_code    VARCHAR(10)  NOT NULL,
  state          VARCHAR(10)  NOT NULL CHECK (state IN ('confirmed', 'to_check')),
  how_known      VARCHAR(300),
  source_url     VARCHAR(1000),
  confirmed_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at   TIMESTAMPTZ,
  added_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  added_at       TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (profile_id, kind, suburb_code),
  CONSTRAINT referral_profile_suburbs_confirmed_ck CHECK (
    state = 'to_check' OR (how_known IS NOT NULL AND confirmed_at IS NOT NULL))
);

-- What they say they cover, in their words: "All of WA", "Perth metro".
ALTER TABLE referral_profiles ADD COLUMN IF NOT EXISTS coverage_note VARCHAR(300);

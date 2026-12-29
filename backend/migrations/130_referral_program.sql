-- ═══════════════════════════════════════════════════════════════════════════
-- 130 — Referral program
--
-- ONE set of people and organisations (referral_profiles), seen through three
-- overlapping views: people who reached out via the waitlist, existing
-- relationships, and new avenues. A profile may be in several at once.
--
-- What is deliberately NOT here:
--   * no participant, client or waitlisted person. A profile is a business
--     contact. There is no column in which to put a client link.
--   * no client-derived zones, open-case counts or dormant signals. Those are
--     computed from Splose on request for the Owner and never written down.
--     referral_locality_regions holds only the Owner's own decision that a
--     named locality belongs to a named region.
--
-- Everything found by a machine or imported from a list waits in
-- referral_candidates until a person accepts it. Nothing merges by itself.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS referral_profiles (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id   UUID REFERENCES organisations(id),
  kind              VARCHAR(20)  NOT NULL CHECK (kind IN ('person', 'organisation')),
  views             TEXT[]       NOT NULL,
  name              VARCHAR(200) NOT NULL,
  role_type         VARCHAR(40)  NOT NULL DEFAULT 'other',
  parent_id         UUID REFERENCES referral_profiles(id) ON DELETE SET NULL,
  affiliation       VARCHAR(200),
  branch            VARCHAR(200),
  specialty         VARCHAR(300),
  blurb             TEXT,
  business_email    VARCHAR(255),
  business_phone    VARCHAR(40),
  website           VARCHAR(500),
  -- Empty means unknown / unmapped. Office and coverage are separate facts.
  office_regions    TEXT[]       NOT NULL DEFAULT '{}',
  coverage_regions  TEXT[]       NOT NULL DEFAULT '{}',
  ot_status         VARCHAR(20)  NOT NULL DEFAULT 'unknown'
                      CHECK (ot_status IN ('reported_none', 'offered', 'unknown')),
  ot_evidence       TEXT,
  ot_source_url     VARCHAR(1000),
  ot_checked_on     DATE,
  status            VARCHAR(30)  NOT NULL DEFAULT 'new',
  next_action       VARCHAR(500),
  next_action_due   DATE,
  last_verified_on  DATE,
  version           INTEGER      NOT NULL DEFAULT 1,
  archived_at       TIMESTAMPTZ,
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT referral_profiles_views_ck CHECK (
    cardinality(views) > 0 AND views <@ ARRAY['waitlist', 'existing', 'prospect']::TEXT[]),
  CONSTRAINT referral_profiles_office_ck CHECK (office_regions <@ ARRAY[
    'north_of_river', 'south_of_river', 'central_perth', 'kununurra', 'halls_creek',
    'derby', 'broome', 'fitzroy_crossing', 'wheatbelt', 'peel']::TEXT[]),
  CONSTRAINT referral_profiles_coverage_ck CHECK (coverage_regions <@ ARRAY[
    'north_of_river', 'south_of_river', 'central_perth', 'kununurra', 'halls_creek',
    'derby', 'broome', 'fitzroy_crossing', 'wheatbelt', 'peel']::TEXT[]),
  -- A claim about in-house OT, either way, needs evidence and a date.
  CONSTRAINT referral_profiles_ot_evidence_ck CHECK (
    ot_status = 'unknown' OR (ot_evidence IS NOT NULL AND ot_checked_on IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_referral_profiles_org
  ON referral_profiles (organisation_id, archived_at);
CREATE INDEX IF NOT EXISTS idx_referral_profiles_parent
  ON referral_profiles (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS referral_discovery_runs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id  UUID REFERENCES organisations(id),
  brief            JSONB        NOT NULL,
  status           VARCHAR(20)  NOT NULL DEFAULT 'running'
                     CHECK (status IN ('running', 'completed', 'failed')),
  report           JSONB        NOT NULL DEFAULT '{}'::jsonb,
  started_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at       TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_referral_runs_org
  ON referral_discovery_runs (organisation_id, started_at DESC);

CREATE TABLE IF NOT EXISTS referral_candidates (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id      UUID REFERENCES organisations(id),
  run_id               UUID REFERENCES referral_discovery_runs(id) ON DELETE SET NULL,
  -- 'splose' rows are Owner only, and 'waitlist' rows owner/admin only, at every
  -- route: the same roles that can open those sources. Neither names a client.
  origin               VARCHAR(20)   NOT NULL
                         CHECK (origin IN ('discovery', 'waitlist', 'waitlist_import', 'list_import', 'splose')),
  proposed             JSONB         NOT NULL,
  evidence             JSONB         NOT NULL DEFAULT '[]'::jsonb,
  source_label         VARCHAR(200)  NOT NULL,
  source_url           VARCHAR(1000),
  source_ref           VARCHAR(200),
  source_date          DATE,
  source_quality       VARCHAR(30)   NOT NULL,
  collected_at         TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  collected_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  dedupe_key           VARCHAR(300)  NOT NULL,
  content_hash         VARCHAR(64)   NOT NULL,
  state                VARCHAR(20)   NOT NULL DEFAULT 'pending'
                         CHECK (state IN ('pending', 'accepted', 'rejected')),
  decision_note        VARCHAR(500),
  decided_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at           TIMESTAMPTZ,
  accepted_profile_id  UUID REFERENCES referral_profiles(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_candidates_pending
  ON referral_candidates (
    COALESCE(organisation_id, '00000000-0000-0000-0000-000000000000'::uuid), origin, dedupe_key)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_referral_candidates_queue
  ON referral_candidates (organisation_id, state, collected_at DESC);

-- Provenance: append-only from the application. One row per source that
-- supports a profile, kept when a second source is attached later.
CREATE TABLE IF NOT EXISTS referral_profile_sources (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id      UUID NOT NULL REFERENCES referral_profiles(id) ON DELETE CASCADE,
  candidate_id    UUID REFERENCES referral_candidates(id) ON DELETE SET NULL,
  origin          VARCHAR(20)   NOT NULL
                    CHECK (origin IN ('manual', 'discovery', 'waitlist', 'waitlist_import', 'list_import', 'splose')),
  source_label    VARCHAR(200)  NOT NULL,
  source_url      VARCHAR(1000),
  source_ref      VARCHAR(200),
  source_date     DATE,
  source_quality  VARCHAR(30)   NOT NULL,
  evidence        JSONB         NOT NULL DEFAULT '[]'::jsonb,
  collected_at    TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_referral_sources_profile
  ON referral_profile_sources (profile_id, created_at DESC);

CREATE TABLE IF NOT EXISTS referral_locality_regions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id  UUID REFERENCES organisations(id),
  locality         VARCHAR(100) NOT NULL,
  region           VARCHAR(30)  NOT NULL CHECK (region IN (
    'north_of_river', 'south_of_river', 'central_perth', 'kununurra', 'halls_creek',
    'derby', 'broome', 'fitzroy_crossing', 'wheatbelt', 'peel')),
  approved_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at      TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_locality
  ON referral_locality_regions (
    COALESCE(organisation_id, '00000000-0000-0000-0000-000000000000'::uuid), locality);

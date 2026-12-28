-- ═══════════════════════════════════════════════════════════════════════════
--  131 — Offline Opa: a record that AI was used while the portal was away
-- ═══════════════════════════════════════════════════════════════════════════
-- Numbered 131, not the next free number here, because `main` already uses 054
-- to 129 and the referral programme uses 130. Check again when merging: two
-- files with one number stop EVERY database update (see
-- tests/migration-numbers.test.js).
--
-- Offline Opa (offline-assist/) runs on a clinician's Mac, outside the AI
-- gateway, so it writes no ai_interactions row. This table holds what the Mac
-- reports once it is back: when, which kind of task, and how it ended.
--
-- NO CONTENT LIVES HERE, and there is no column that could hold any: every
-- field is an id, a time or one of a few fixed words.
--
-- Separate from ai_interactions on purpose. Those rows are written by the
-- server that made the call. These are a laptop's own account of what it did,
-- and a reader must be able to tell the two apart.
--
-- `id` is chosen by the Mac before the model runs. It is the primary key, so
-- sending the same record twice, by anyone, can never count it twice.

CREATE TABLE IF NOT EXISTS opa_offline_usage (
  id                   UUID PRIMARY KEY,
  -- Whose signed-in session delivered it. Offline there is no sign-in, so this
  -- is who REPORTED the use, not proof of who was at the keyboard.
  reported_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  organisation_id      UUID REFERENCES organisations(id),
  used_at              TIMESTAMPTZ NOT NULL,   -- the Mac's clock, to the minute
  task                 VARCHAR(16) NOT NULL CHECK (task IN ('ask', 'rephrase', 'case_note')),
  -- 'started' means the model was asked and the Mac never learned the result
  -- (it crashed or lost power).
  outcome              VARCHAR(16) NOT NULL CHECK (outcome IN ('started', 'answered', 'stopped', 'failed')),
  received_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opa_offline_usage_user
  ON opa_offline_usage (reported_by_user_id, used_at DESC);
CREATE INDEX IF NOT EXISTS idx_opa_offline_usage_org
  ON opa_offline_usage (organisation_id, used_at DESC);

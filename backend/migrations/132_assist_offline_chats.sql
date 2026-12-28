-- ═══════════════════════════════════════════════════════════════════════════
--  132 — Offline copy of Opal Assist chats
-- ═══════════════════════════════════════════════════════════════════════════
-- A clinician's Mac may keep an encrypted copy of their own Assist chats and
-- add to it while the portal is away (backend/assist-offline-routes.js).
-- Additive only: nothing existing changes.

-- One linked Mac. The Mac makes its own secret; only a SHA-256 of it is here.
CREATE TABLE IF NOT EXISTS assist_offline_devices (
  id               UUID PRIMARY KEY,
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organisation_id  UUID REFERENCES organisations(id) ON DELETE SET NULL,
  token_hash       CHAR(64) NOT NULL,
  label            VARCHAR(60),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at     TIMESTAMPTZ,
  revoked_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assist_offline_devices_user_idx ON assist_offline_devices (user_id);

-- A receipt for each offline turn, so sending one twice never adds it twice,
-- even if its chat has since been deleted. An id and a time; no content.
CREATE TABLE IF NOT EXISTS assist_offline_turns (
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id           UUID NOT NULL,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, id)
);

-- When it was really written. Set only for offline turns; threads sort by it.
ALTER TABLE assist_messages ADD COLUMN IF NOT EXISTS written_offline_at TIMESTAMPTZ;

-- offline_id: the Mac's own id for a chat begun offline, or the id of a chat
-- that was deleted here while it was being added to there.
-- offline_tokens: [{token, ref, role}] so names can be put back for display.
-- References only, never a name.
ALTER TABLE assist_conversations ADD COLUMN IF NOT EXISTS offline_id UUID;
ALTER TABLE assist_conversations ADD COLUMN IF NOT EXISTS offline_tokens JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS assist_conversations_offline_idx
  ON assist_conversations (user_id, offline_id) WHERE offline_id IS NOT NULL;

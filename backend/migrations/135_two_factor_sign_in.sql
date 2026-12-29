-- 135 — Two-step sign-in with an authenticator app. Off until a person turns it on.
-- The flag sits on users because every sign-in and request already reads that row.
-- Secrets sit in their own table so a `SELECT * FROM users` can never carry one.
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS user_two_factor (
  user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret         TEXT NOT NULL,                      -- encrypted (crypto-utils.js)
  enabled_at     TIMESTAMPTZ,                        -- NULL while being set up
  last_step      BIGINT NOT NULL DEFAULT 0,          -- a code works once
  recovery       TEXT[] NOT NULL DEFAULT '{}',       -- SHA-256 of unused recovery codes
  next_secret    TEXT,                               -- a new phone, until its first code is given
  next_since     TIMESTAMPTZ,
  tries          INTEGER NOT NULL DEFAULT 0,
  tries_since    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- "Don't ask again on this device for 30 days".
CREATE TABLE IF NOT EXISTS two_factor_devices (
  token_hash  TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_two_factor_devices_user ON two_factor_devices (user_id);

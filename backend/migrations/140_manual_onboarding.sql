-- 140 — Manual onboarding.
--
-- entry_mode 'manual': the paperwork was handled outside the portal. The
-- returned documents are uploaded to the record, the account exists but cannot
-- be used, and NO invitation may be issued until the Owner approves it in
-- Users & Roles. Existing records are all 'guided' and behave as before.
--
-- invite_approved_at / _by: the Owner's approval, written in the same
-- transaction that issues the invitation.

ALTER TABLE onboarding_assignments
  ADD COLUMN IF NOT EXISTS entry_mode VARCHAR(20) NOT NULL DEFAULT 'guided',
  ADD COLUMN IF NOT EXISTS invite_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invite_approved_by UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE onboarding_assignments DROP CONSTRAINT IF EXISTS chk_onboarding_assignments_entry_mode;
ALTER TABLE onboarding_assignments ADD CONSTRAINT chk_onboarding_assignments_entry_mode
  CHECK (entry_mode IN ('guided', 'manual'));

-- Users & Roles looks up the accounts whose invitation is on hold.
CREATE INDEX IF NOT EXISTS idx_onboarding_assignments_manual_held
  ON onboarding_assignments (organisation_id, user_id)
  WHERE entry_mode = 'manual' AND released_at IS NULL;

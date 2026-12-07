-- 112 — a leaver's case-note drafts can be handed to another therapist
-- (owner decision ACCOUNTS-10, 7 Dec 2026).
--
-- When a therapist is suspended or deactivated with unreviewed drafts, the
-- owner can approve them, archive them, or reassign them to an active
-- therapist in the same practice. A reassigned draft moves to the new
-- therapist (user_id), and these columns keep the provenance on the record
-- itself so the new author can see whose dictation they are finishing:
--   reassigned_from_user_id  the author it was taken from (the leaver)
--   reassigned_by            the owner who moved it
--   reassigned_at            when
-- Every action is also written to audit_logs with actor, original author and
-- new author.

ALTER TABLE case_note_drafts
  ADD COLUMN IF NOT EXISTS reassigned_from_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reassigned_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reassigned_at           TIMESTAMPTZ;

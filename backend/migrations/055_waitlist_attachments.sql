-- ═══════════════════════════════════════════════════════════════════════════
-- 055 — Waitlist attachments beyond .eml, quick view, and email import
--
-- 054 stored .eml files only. A waitlist row can now carry supporting files
-- (PDF, Word, Excel, images, text, Outlook .msg) as well as emails, each with
-- an optional label (e.g. "Referral form"). Attachments found INSIDE an
-- uploaded .eml are stored as their own items, linked back to the email by
-- source_evidence_id, so a referral PDF in an email can be previewed directly.
--
-- `format` is the server-detected type (from the extension AND the file's
-- leading bytes), never the client's declared MIME. It drives which quick
-- view is offered.
--
-- `message_id` is the email's Message-ID, so importing the same email twice
-- is detected rather than duplicated.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE waitlist_evidence ADD COLUMN IF NOT EXISTS format             VARCHAR(10);
ALTER TABLE waitlist_evidence ADD COLUMN IF NOT EXISTS label              VARCHAR(80);
ALTER TABLE waitlist_evidence ADD COLUMN IF NOT EXISTS source_evidence_id UUID REFERENCES waitlist_evidence(id);
ALTER TABLE waitlist_evidence ADD COLUMN IF NOT EXISTS message_id         VARCHAR(300);

-- 054 sized file_mime for message/rfc822; Office MIME types are longer
-- (application/vnd.openxmlformats-officedocument.wordprocessingml.document).
ALTER TABLE waitlist_evidence ALTER COLUMN file_mime TYPE VARCHAR(120);

-- Everything 054 could store was an .eml.
UPDATE waitlist_evidence SET format = 'eml' WHERE kind = 'file' AND format IS NULL;

CREATE INDEX IF NOT EXISTS idx_waitlist_evidence_message_id
  ON waitlist_evidence (message_id) WHERE message_id IS NOT NULL AND deleted_at IS NULL;

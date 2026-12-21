-- ═══════════════════════════════════════════════════════════════════════════
-- 126 — Waitlist (operational, non-clinical)
--
-- A spreadsheet-style list of people waiting for first contact, kept by the
-- owner and admins. It is deliberately NOT a clinical record: there is no
-- diagnosis, discipline, goal, NDIS number or funding column, and the route
-- layer rejects free text that looks like therapy content. See
-- backend/waitlist-routes.js for the field contract.
--
-- Geography: `area` is free text the user types (e.g. "Kununurra").
-- `mmm_zone` is the Modified Monash Model category (1–7) the USER records —
-- it is never inferred from the area, so NULL means "not recorded".
--
-- Evidence, two kinds:
--   'file'      — an .eml stored through the shared storage abstraction
--                 (inline base64 when DOCUMENT_STORAGE_BACKEND=db). Shown only
--                 as a text-only preview or a private download.
--   'reference' — a pointer to an email kept OUTSIDE the portal (e.g. a
--                 downloaded .eml): file name, email date and a short note.
--                 No content is stored.
-- Evidence is internal: an export includes an item only when the user
-- explicitly selects it.
--
-- Soft states only: removal sets deleted_at, so the audit trail stays whole.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id  UUID REFERENCES organisations(id),
  ref_number       BIGSERIAL,
  contact_name     VARCHAR(120) NOT NULL,
  contact_phone    VARCHAR(40),
  contact_email    VARCHAR(200),
  area             VARCHAR(120) NOT NULL,
  mmm_zone         SMALLINT CHECK (mmm_zone IS NULL OR mmm_zone BETWEEN 1 AND 7),
  status           VARCHAR(20) NOT NULL DEFAULT 'waiting',
  date_added       DATE NOT NULL DEFAULT CURRENT_DATE,
  next_follow_up   DATE,
  admin_note       VARCHAR(500),
  created_by       UUID REFERENCES users(id),
  updated_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at       TIMESTAMPTZ,
  deleted_by       UUID REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_waitlist_entries_org_zone
  ON waitlist_entries (organisation_id, mmm_zone) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS waitlist_evidence (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id         UUID NOT NULL REFERENCES waitlist_entries(id) ON DELETE CASCADE,
  kind             VARCHAR(10) NOT NULL DEFAULT 'file' CHECK (kind IN ('file', 'reference')),
  file_name        VARCHAR(200) NOT NULL,
  file_mime        VARCHAR(60),
  email_date       DATE,             -- reference: the email's date, as recorded
  ref_note         VARCHAR(300),     -- reference: where it is kept / what it is
  file_size_bytes  BIGINT,
  file_data        TEXT,              -- base64 when storage_backend='db'
  storage_backend  VARCHAR(10) NOT NULL DEFAULT 'db',
  storage_key      TEXT,
  uploaded_by      UUID REFERENCES users(id),
  uploaded_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at       TIMESTAMPTZ,
  deleted_by       UUID REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_waitlist_evidence_entry
  ON waitlist_evidence (entry_id) WHERE deleted_at IS NULL;

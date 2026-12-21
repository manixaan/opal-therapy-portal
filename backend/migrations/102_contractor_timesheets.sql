-- 102 — Contractor timesheets (3 Dec 2026, spec "Contractor Onboarding and Timesheet").
--
-- users.employment_type is the owner's Contractor / Full time switch. Every
-- existing account is Full time, so nothing changes for anyone until the owner
-- flips a person to Contractor.
--
-- One timesheet per person per Monday–Sunday week (Australia/Perth).
--   draft     not submitted yet — the therapist edits freely
--   pending   submitted — read-only for both sides until a decision
--   approved  locked — only the owner's Unapprove reopens it (→ pending)
--   rejected  the therapist may edit and resubmit (→ pending)
--   revoked   the therapist withdrew it — stays in the owner's view greyed;
--             she may edit and resubmit (→ pending)
--
-- A line is one row of the grid: a client heading's activity, or an Overheads
-- row (client_id NULL). Hours are stored per day as 2 dp decimals. For lines
-- the portal fills in, auto_hours keeps what the calendar said and edited marks
-- the cells the therapist overrode, so a later refill leaves her edits alone.
-- No dollar amounts anywhere.

ALTER TABLE users ADD COLUMN IF NOT EXISTS employment_type VARCHAR(12) NOT NULL DEFAULT 'full_time';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_employment_type_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_employment_type_check
      CHECK (employment_type IN ('contractor', 'full_time'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS timesheets (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id  UUID REFERENCES organisations(id),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start       DATE NOT NULL CHECK (EXTRACT(ISODOW FROM week_start) = 1),
  status           VARCHAR(10) NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'revoked')),
  owner_comment    TEXT,
  submitted_at     TIMESTAMPTZ,
  decided_at       TIMESTAMPTZ,
  decided_by       UUID REFERENCES users(id),
  revoked_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, week_start)
);
CREATE INDEX IF NOT EXISTS idx_timesheets_status ON timesheets (status);

CREATE TABLE IF NOT EXISTS timesheet_lines (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timesheet_id  UUID NOT NULL REFERENCES timesheets(id) ON DELETE CASCADE,
  client_id     VARCHAR(64),
  client_name   VARCHAR(200),
  activity      VARCHAR(40) NOT NULL,
  source        VARCHAR(6) NOT NULL CHECK (source IN ('auto', 'manual')),
  hours         NUMERIC(5,2)[] NOT NULL DEFAULT '{0,0,0,0,0,0,0}',
  auto_hours    NUMERIC(5,2)[] NOT NULL DEFAULT '{0,0,0,0,0,0,0}',
  edited        BOOLEAN[]      NOT NULL DEFAULT '{f,f,f,f,f,f,f}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (array_length(hours, 1) = 7 AND array_length(auto_hours, 1) = 7 AND array_length(edited, 1) = 7)
);
CREATE INDEX IF NOT EXISTS idx_timesheet_lines_sheet ON timesheet_lines (timesheet_id);
-- One auto-filled line per client (or Overheads) and activity.
CREATE UNIQUE INDEX IF NOT EXISTS uq_timesheet_lines_auto
  ON timesheet_lines (timesheet_id, COALESCE(client_id, ''), activity) WHERE source = 'auto';

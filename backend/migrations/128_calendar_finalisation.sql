-- 128 — a practitioner finalises their calendar for the owner to invoice.
--
-- A practitioner reviews a date range and submits it: one billing_finalisations
-- row per round, one item per piece of work that was NEW, CHANGED or REMOVED
-- since they last submitted it. Work submitted before and not changed since is
-- never submitted again. The newest item for an (event, client, kind) is what
-- the owner was last told; the whole trail is the history.
--
-- Items are append-only and event_id has no foreign key, so a round still reads
-- as it was sent after an event is deleted. Nothing here creates, changes or
-- sends an invoice.

CREATE TABLE IF NOT EXISTS billing_finalisations (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq                  BIGSERIAL NOT NULL UNIQUE,              -- the order rounds were submitted in
  organisation_id      UUID NOT NULL REFERENCES organisations(id),
  practitioner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  practitioner_name    VARCHAR(255),
  period_from          DATE NOT NULL,
  period_to            DATE NOT NULL,
  submitted_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (period_to >= period_from)
);
CREATE INDEX IF NOT EXISTS idx_billing_finalisations_org ON billing_finalisations (organisation_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_billing_finalisations_prac ON billing_finalisations (practitioner_user_id, seq DESC);

CREATE TABLE IF NOT EXISTS billing_finalisation_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  finalisation_id       UUID NOT NULL REFERENCES billing_finalisations(id),
  organisation_id       UUID NOT NULL REFERENCES organisations(id),
  event_id              UUID NOT NULL,
  client_id             VARCHAR(255) NOT NULL,
  client_name           VARCHAR(255),
  kind                  VARCHAR(10) NOT NULL CHECK (kind IN ('SESSION', 'NF2F', 'REPORT')),
  change_type           VARCHAR(10) NOT NULL CHECK (change_type IN ('NEW', 'CHANGED', 'REMOVED')),
  service_date          DATE NOT NULL,
  seconds               INTEGER NOT NULL CHECK (seconds >= 0),   -- billable time now (0 when removed)
  previous_seconds      INTEGER NOT NULL DEFAULT 0 CHECK (previous_seconds >= 0),
  previous_service_date DATE,
  -- The work was on an invoice that had already gone out when this was
  -- submitted: the owner corrects that invoice, it is not new work to bill.
  already_invoiced      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (finalisation_id, event_id, client_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_billing_finalisation_items_event ON billing_finalisation_items (event_id);

CREATE OR REPLACE FUNCTION billing_finalisation_items_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'billing_finalisation_items is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_billing_finalisation_items_immutable ON billing_finalisation_items;
CREATE TRIGGER trg_billing_finalisation_items_immutable
  BEFORE UPDATE OR DELETE ON billing_finalisation_items
  FOR EACH ROW EXECUTE FUNCTION billing_finalisation_items_immutable();

-- The "not finalized yet" warning looks no further back than this day: the
-- Monday of the week the practice got the feature. Without it, everyone's whole
-- history would be overdue at once. It does not limit what can be finalised.
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS finalisation_warns_from DATE
  DEFAULT date_trunc('week', NOW() AT TIME ZONE 'Australia/Perth')::date;

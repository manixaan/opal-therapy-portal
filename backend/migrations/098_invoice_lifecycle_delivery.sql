-- 098 — Invoice lifecycle: revert, view links, SMS, manual payment override (1 Dec 2026).
--
-- Status model is unchanged (071): DRAFT/NEEDS_ATTENTION → READY (finalised)
-- → SENT ("Awaiting payment") → PART_PAID → PAID, plus VOID. This adds:
--
--   sent_via                 how the invoice first went out ('email' | 'sms' | 'manual')
--   sms_*                    SMS send state, claimed under the row lock exactly
--                            like email (091) so a double click never sends twice
--   payment_override*        an owner's manual "Mark as paid" / "Cancel payment"
--                            on an invoice whose money is tracked in Xero.
--                            payment_override_xero_paid is the Xero paid figure
--                            at the moment of the override: the Xero sync keeps
--                            the override while Xero still says that figure, and
--                            supersedes it (audited) once Xero reports anything new.
--   invoice_payments.reversed_*  "Cancel payment" on an Opal-tracked invoice keeps
--                            the payment rows (history) and marks them reversed.
--   invoice_view_links       "View your invoice online" — a random token whose
--                            SHA-256 is stored (never the token); expires; revoked
--                            on void / revert.

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sent_via VARCHAR(20);

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sms_status VARCHAR(10) NOT NULL DEFAULT 'NOT_SENT';
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_sms_status_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_sms_status_check
  CHECK (sms_status IN ('NOT_SENT', 'SENDING', 'SENT', 'FAILED'));
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sms_sent_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sms_sent_to VARCHAR(40);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sms_attempted_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sms_last_error TEXT;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_override VARCHAR(10);
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_payment_override_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_payment_override_check
  CHECK (payment_override IS NULL OR payment_override IN ('PAID', 'CANCELLED'));
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_override_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_override_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_override_reason TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_override_xero_paid NUMERIC(14,2);

ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reverse_reason TEXT;

CREATE TABLE IF NOT EXISTS invoice_view_links (
  token_hash       CHAR(64) PRIMARY KEY,
  invoice_id       UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  organisation_id  UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at       TIMESTAMPTZ NOT NULL,
  revoked_at       TIMESTAMPTZ,
  last_viewed_at   TIMESTAMPTZ,
  view_count       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_invoice_view_links_invoice ON invoice_view_links (invoice_id);

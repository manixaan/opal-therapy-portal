-- 104 — interim Splose invoice check (owner, 4 Dec 2026).
--
-- While Splose and the portal both invoice, a run never drafts work Splose
-- has already issued an invoice for (billing/splose-billing-source.js
-- invoicedWork). The owner switches it off in Billing settings once the
-- portal is the only invoicer. On by default.

ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS splose_invoice_check BOOLEAN NOT NULL DEFAULT TRUE;

-- 112 — remember when Xero may already hold an invoice's copy (audit D1, 6 Dec 2026).
--
-- A Xero copy whose create call was sent but whose answer was lost, or whose
-- total differed and whose void Xero refused, ended FAILED — and FAILED was
-- treated as "not in Xero": the invoice kept following the calendar, could be
-- reverted, and the Splose watch could renumber it, so a retry left two live
-- Xero invoices. may_be_in_xero is set just before the create call; a FAILED
-- link with it set (or with a Xero id) is frozen like a PUSHED one, and a
-- retry adopts the copy Xero holds.

ALTER TABLE xero_invoice_links ADD COLUMN IF NOT EXISTS may_be_in_xero BOOLEAN NOT NULL DEFAULT FALSE;

-- Existing rows: a known Xero id, a pushed copy, or a failure that may have
-- reached Xero (no answer, or a copy that could not be voided).
UPDATE xero_invoice_links SET may_be_in_xero = TRUE
 WHERE may_be_in_xero = FALSE
   AND (state = 'PUSHED'
        OR (state = 'FAILED' AND ((xero_invoice_id IS NOT NULL AND COALESCE(xero_status, '') <> 'VOIDED')
                                  OR last_error = 'Xero could not be reached' OR last_error LIKE '%could NOT be voided%')));

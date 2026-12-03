-- 103 — open-draft invoice lines onto the 2 dp quantity rule (owner, 3 Dec 2026).
--
-- Since 2 Dec 2026 every quantity is 2 dp and amount = quantity × unit price,
-- rounded half-up to the cent. Lines drafted before then still hold a 4 dp
-- quantity (0.1667) and the amount priced from it ($32.34), and the Invoicing
-- tab showed them as 0.17 — so quantity × price did not equal the amount on
-- the face, and a draft could mix both rules.
--
-- Only open drafts (DRAFT, NEEDS_ATTENTION) are touched. A finalised, sent or
-- paid invoice keeps exactly what it was issued with: its 4 dp lines are
-- consistent in themselves and are now shown at their stored precision.
-- Postgres round() on NUMERIC is half away from zero, the engine's rule.
-- Re-runnable: a line already at 2 dp is not matched.

UPDATE invoice_lines l
   SET quantity   = round(l.quantity, 2),
       amount     = round(round(l.quantity, 2) * l.unit_price, 2),
       gst_amount = CASE WHEN l.gst_rate > 0
                         THEN round(round(round(l.quantity, 2) * l.unit_price, 2) * l.gst_rate, 2)
                         ELSE 0 END,
       updated_at = NOW()
  FROM invoices i
 WHERE i.id = l.invoice_id
   AND i.status IN ('DRAFT', 'NEEDS_ATTENTION')
   AND l.line_status <> 'VOIDED'
   AND l.quantity <> round(l.quantity, 2);

-- Totals of open drafts, as the engine's refreshTotals sums them (ACTIVE lines).
-- A separate statement: one statement cannot see rows its own CTE updated.
UPDATE invoices i
   SET subtotal   = t.subtotal,
       gst_total  = t.gst_total,
       total      = t.subtotal + t.gst_total,
       updated_at = NOW()
  FROM (
    SELECT l.invoice_id,
           COALESCE(SUM(l.amount)     FILTER (WHERE l.line_status = 'ACTIVE'), 0) AS subtotal,
           COALESCE(SUM(l.gst_amount) FILTER (WHERE l.line_status = 'ACTIVE'), 0) AS gst_total
      FROM invoice_lines l
     GROUP BY l.invoice_id
  ) t
 WHERE i.id = t.invoice_id
   AND i.status IN ('DRAFT', 'NEEDS_ATTENTION')
   AND (i.subtotal <> t.subtotal OR i.gst_total <> t.gst_total OR i.total <> t.subtotal + t.gst_total);

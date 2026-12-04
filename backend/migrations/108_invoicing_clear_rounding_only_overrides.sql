-- 108 — a line "edited" only by rounding is not an edit (4 Dec 2026, data fix).
--
-- On 2–3 Dec 2026 the invoice editor showed quantities at 2 dp (0.37) while the
-- line held 4 dp (0.3667). Clicking or tabbing through a quantity in Edit mode
-- saved the 2 dp figure as an owner edit, which marked the line overridden.
-- From then on the calendar no longer updated it: a later change to the event
-- raised "Calendar changed since this line was edited" instead of re-pricing.
-- The editor was fixed on 3 Dec (fc7e749: unchanged as shown is no edit).
--
-- This clears the mark on draft lines whose every recorded edit only moved the
-- quantity by rounding (≤ 0.005 h, i.e. under a minute) with the same price,
-- item code and description. The next run prices them from the calendar again,
-- and the "changed since edited" items close. Real edits stay edited. Finalised
-- invoices are not touched. The edit history stays in calculation.overrides.

UPDATE invoice_lines l
   SET is_overridden = FALSE,
       calculation = l.calculation || jsonb_build_object('overrideCleared',
         'Only rounding was saved as an edit (2–3 Dec 2026 editor); the calendar prices this line again (migration 108).'),
       updated_at = NOW()
  FROM invoices i
 WHERE i.id = l.invoice_id
   AND i.status IN ('DRAFT', 'NEEDS_ATTENTION')
   AND i.finalised_at IS NULL
   AND l.is_overridden IS TRUE
   AND l.line_status = 'ACTIVE'
   AND jsonb_typeof(l.calculation -> 'overrides') = 'array'
   AND jsonb_array_length(l.calculation -> 'overrides') > 0
   AND NOT EXISTS (
     SELECT 1 FROM jsonb_array_elements(l.calculation -> 'overrides') o
      WHERE (
              (o -> 'from' ->> 'unit_price')::numeric = (o -> 'to' ->> 'unit_price')::numeric
          AND COALESCE(o -> 'from' ->> 'item_code', '') = COALESCE(o -> 'to' ->> 'item_code', '')
          AND COALESCE(o -> 'from' ->> 'description', '') = COALESCE(o -> 'to' ->> 'description', '')
          AND abs((o -> 'from' ->> 'quantity')::numeric - (o -> 'to' ->> 'quantity')::numeric) <= 0.005
            ) IS NOT TRUE);

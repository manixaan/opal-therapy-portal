-- 103 — re-price open drafts at exact time (owner, 4 Dec 2026).
--
-- Time is billed exactly: a line's amount is its exact minutes × the hourly
-- rate ÷ 60, rounded once to the cent (10 min at $193.99/h = $32.33), with
-- the quantity kept at 4 dp and shown at 2 dp. Lines drafted on 2–3 Dec were
-- priced from a 2 dp quantity (0.17 h = $32.98) and older ones from a 4 dp
-- quantity (0.1667 h = $32.34).
--
-- The engine is the one place that prices a line, so this does not price
-- anything itself: it marks every open draft stale, and the next live-drafts
-- pass (within minutes of start-up) re-runs each one from the calendar.
-- A line the owner edited by hand keeps its edit. Finalised, sent and paid
-- invoices keep exactly what they were issued with. Re-runnable.

UPDATE invoices
   SET is_stale = TRUE,
       stale_reason = 'Re-priced at exact time (4 Dec 2026)',
       updated_at = NOW()
 WHERE status IN ('DRAFT', 'NEEDS_ATTENTION')
   AND trip_id IS NULL
   AND client_id IS NOT NULL
   AND period_start IS NOT NULL AND period_end IS NOT NULL;

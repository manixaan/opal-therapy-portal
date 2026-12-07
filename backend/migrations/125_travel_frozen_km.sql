-- 125 — kilometres frozen with the minutes once a day has passed (fix12 G2-3).
--
-- Migration 116 froze a past day's travel minutes in calendar_travel_legs, but
-- the distance was still read from travel_route_facts on every run, so a
-- refreshed or missing route lookup moved (or dropped) a past day's km. The
-- first time invoicing prices a past day it now stores each leg's km beside
-- its minutes (billing/calendar-travel-minutes.js freezeLegs) and reads them
-- back from then on. NULL = not frozen yet (a live day, or a leg the calendar
-- recorded that invoicing has not priced since the day ended).

ALTER TABLE calendar_travel_legs ADD COLUMN IF NOT EXISTS km NUMERIC(8,2);

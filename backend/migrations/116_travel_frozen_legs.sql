-- 116 — travel frozen once its day has passed (owner, 6 Dec 2026).
--
-- On the day (and future days) the calendar's legs follow live traffic and
-- replace what is stored (migration 090). Once the day has ended (practice
-- time zone) its stored legs are the day's travel: never recalculated by a
-- later run, calendar view or Google change. Invoicing fills a leg the
-- calendar never recorded from the route lookup the first time it prices the
-- day after it ended, and from then on reads it. `source` says which.
-- An edit to a past day keeps the frozen legs that still apply; only legs for
-- changed stops are new (billing/calendar-travel-minutes.js, audited).

ALTER TABLE calendar_travel_legs ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'calendar';
ALTER TABLE calendar_travel_legs DROP CONSTRAINT IF EXISTS calendar_travel_legs_source_check;
ALTER TABLE calendar_travel_legs ADD CONSTRAINT calendar_travel_legs_source_check CHECK (source IN ('calendar', 'invoicing'));

CREATE INDEX IF NOT EXISTS idx_calendar_travel_legs_user_day ON calendar_travel_legs (user_id, local_date);

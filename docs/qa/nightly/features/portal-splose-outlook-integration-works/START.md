/opal-critical

## Idea
Portal - Splose - Outlook | Integration Works

## Why
(not yet written in the tracker)

## Who uses it
(not yet written in the tracker)

## What they see
(not yet written in the tracker)

## What should happen
(not yet written in the tracker)

## Outcome
(not yet written in the tracker)

## Decisions
(none recorded)

## Task: Multi Calendar Rules
Explanation (verbatim): "This task confirms the booking workflow we have
designed is actually in operation and working. We use what already
exists: the Portal schedule, its link to Splose, and the Outlook calendar
feed. We check bookings, travel time, the save-versus-sync marker, and the
two-way match, then stress test with real-world examples."

## Where it lives today
`backend/scheduler-routes.js`, `backend/splose-*`, `backend/outlook-oauth.js`,
`backend/travel-outlook-sync.js`, `backend/event-move.js`; CALENDAR and BOOK
tabs in `mockup_v3.html`. Built, guarded, and backed by 679 passing tests
(566 unit + 113 integration) plus an E2E spec. This is CRITICAL-level
(scheduling + two external integrations) even though the gap left is only
a browser check, not new code.

## Start here
This is a verification gap, not a build gap, but it is CRITICAL-level. The
only browser evidence on record is `docs/qa/BROWSER_QA_RESULTS.md` rows
C/D/E/F/J, dated 2026-08-01 — over four months old, and it predates the
heaviest recent rework of this subsystem (travel freezing, Cancel-vs-Delete,
event-type swap, the Categorise action, Outlook push-sweep,
split-travel-invoice). Log in to staging as a therapist and walk through
booking a client on the Calendar tab: confirm travel time auto-calculates
to the next session, the "saved but not synced" indicator appears before
Sync and clears after, the Portal and Splose booking match both ways, a
read_only user can view the Master Scheduler/availability view-only, and
the right-click "Categorise" action sets an event's colour/legend row. Log
the result in `docs/qa/BROWSER_QA_RESULTS.md`.

## Done means
A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or new `e2e/tests/` spec)
current enough to cover the subsystem's recent rework — the existing 679
tests already pass. Evidence label should reach `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

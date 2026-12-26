/opal-feature

## Idea
24Hr Automatic Client Appt Reminders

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

## Where it lives today
Nothing for client appointment reminders — it has not been started. For
Therapist Snapshot: `backend/snapshot-routes.js` + `backend/billing/snapshot-hours.js`,
surfaced as the report-modal panel in `frontend/current/reports.js`. Guarded,
self-scoped, 5 unit + 9 integration tests pass.

## Start here
Two separate pieces of work:
1. **Automated Client Appt Reminders** needs to be built from scratch — there
   is no existing code to extend. Look at `backend/push/push-jobs.js` for the
   nearest existing scheduling pattern (staff push jobs) before designing the
   client-facing version, since it is the closest neighbour in this repo.
2. **Therapist Snapshot** just needs a browser walkthrough: open the report
   panel (daily and weekly) as a therapist and confirm it renders real data
   correctly, then log the result.

## Done means
Reminders: a working client-reminder job with a passing test. Snapshot: a
logged browser walkthrough with `tests/snapshot-hours.test.js` and
`tests/integration/snapshot.itest.js` still green.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

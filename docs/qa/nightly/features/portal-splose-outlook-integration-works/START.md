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

## Where it lives today
`backend/routes.js` (Splose booking sync), `backend/splose-sync-routes.js`
(saved-vs-synced indicator), `backend/travel-sync-routes.js` +
`backend/billing/calendar-travel-minutes.js` (travel time), and
`backend/travel-outlook-sync.js` (Outlook read-only feed). Guarded, heavily
tested, and under active recent development — see `STATUS.md`. Dead code
note: `backend/routes-outlook-integration.js` is unreachable and can be
removed in a separate cleanup task.

## Start here
This touches scheduling, billing-adjacent travel data, and two external
systems — CRITICAL level. Connect a real (non-production) Splose and
Outlook account on staging, as the tracker's own next_action asks, and run
one real two-way booking sync: create a booking in the portal, confirm it
reaches Splose; create one in Splose, confirm it reaches the portal; and
confirm Outlook mirrors the result read-only. Log the result (a dated entry
alongside `docs/qa/BROWSER_QA_RESULTS.md`'s existing format).

## Done means
A logged real two-way sync result. All the unit/integration coverage
already passes against mocks; this is the one missing piece before calling
the feature `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

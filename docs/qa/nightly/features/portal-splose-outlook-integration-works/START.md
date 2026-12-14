/opal-feature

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

## Where it lives today

`backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`,
`backend/splose-link-routes.js`, `backend/travel-sync-routes.js`,
`backend/travel-routes.js`, `backend/calendar-routes.js`,
`backend/block-review-routes.js`, `backend/splose-draft-sync.js`,
`backend/splose-api.js`, `backend/splose-poller.js`,
`backend/outlook-oauth.js`, `backend/outlook-push-sweep.js`, the Calendar
tab in `frontend/current/mockup_v3.html`, plus `splose-sync.js`,
`sync-settings.js`, `travel.js`. Backed by 53 passing unit suites (773
tests) and 17 passing integration suites (223 tests) tonight
(2026-12-14).

## Start here

This is not a build task — the backend is already built, guarded and
tested. Open `docs/qa/BROWSER_QA_RESULTS.md` and note it is dated
2026-08-01, over four months before the current codebase. Walk through,
as a therapist and as an owner, on staging: create/cancel a booking,
trigger a Splose sync, check the "changes saved but not synced" indicator,
confirm travel time on a multi-stop day, and check the Outlook sync pill.
Log a fresh, dated entry in `docs/qa/BROWSER_QA_RESULTS.md` following its
existing format. If something breaks, that is the first real finding —
file it against the specific route/file above, not against this card.

## Done means

A new, dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or an `e2e/tests/*.spec.js`
addition) exercising booking, Splose sync, travel time and the Outlook
feed on current code. That moves this feature from `tab-unproven` to
`proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

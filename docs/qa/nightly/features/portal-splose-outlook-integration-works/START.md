/opal-critical

This touches the live booking/Splose/Outlook sync workflow and cross-org
access rules, so treat it as critical-level even though the ask below is
mostly verification, not a build.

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
(none recorded yet)

## Where it lives today

`backend/calendar-routes.js`, `scheduler-routes.js`, `splose-sync-routes.js`,
`splose-link-routes.js`, `splose-draft-sync.js`, `travel-sync-routes.js`,
`outlook-oauth.js`, `event-cancel-routes.js`, `event-type-routes.js`,
`calendar-permissions.js`, `block-review-routes.js`,
`sync-settings-routes.js` — all guarded, all with passing unit/integration
tests. Frontend: the `CALENDAR TAB` block in `mockup_v3.html`, plus
`scheduler.js`, `splose-sync.js`, `calendar-categorise.js`,
`travel-adjust.js`.

## Start here

The code is solid; what's missing is a human walkthrough of the actual
workflow rules the open "Multi Calendar Rules" tracker task lists. Log in to
staging as a therapist, book a client on the Calendar tab, confirm the
travel-time auto-calculates to the next session, make an edit and confirm
the "saved but not synced" indicator appears before you click Sync, then
publish and check the same appointment in Splose. Try the new right-click
"Categorise" action (added this week, `dbcedb8`) and the Master Scheduler
read-only view (`OWNERCAL-8`). Log what you find in
`docs/qa/BROWSER_QA_RESULTS.md` the way the existing rows are written.

## Done means

A fresh `docs/qa/BROWSER_QA_RESULTS.md` entry (or a new `e2e/tests/*.spec.js`)
that exercises booking → travel-time → save/sync indicator → Splose match,
dated after 2026-12-09. Until then this stays `tab-unproven` even though
`npx jest tests/splose-match.test.js` and the rest keep passing.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

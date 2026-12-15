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

(none recorded in the tracker)

## Where it lives today

`backend/splose-sync-routes.js`, `sync-settings-routes.js`,
`calendar-routes.js`, `travel-sync-routes.js`, `travel-routes.js`,
`graph-mail.js`, `outlook-oauth.js`. All guarded, all covered by 355
passing tests. The one missing thing is a live, connected, two-way sync
run — nobody has ever done one and logged it.

## Start here

Connect a real Splose practitioner profile and a real Outlook mailbox on
staging as the owner. Create a booking, move it, check the travel-time
estimate, confirm the save-vs-sync marker updates, and confirm Splose and
Outlook both reflect the change — the "two-way match" the tracker's own
task describes. Follow `backend/tests/integration/splose-connection.itest.js`
for what each piece is supposed to do. Log the result (and a fresh
screenshot-backed entry) in `docs/qa/BROWSER_QA_RESULTS.md`, since the
current one is 4+ months stale.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or a new e2e spec) shows a
real two-way sync working end to end. Once that exists, this feature moves
to `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

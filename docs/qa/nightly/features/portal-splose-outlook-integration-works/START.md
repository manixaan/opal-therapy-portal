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

## Where it lives today

`backend/splose-sync-routes.js`, `splose-activity-sync.js`,
`splose-draft-sync.js`, `splose-poller.js`, `splose-match.js`,
`backend/outlook-oauth.js`, `outlook-embed.js`, `outlook-push-sweep.js`,
`travel-outlook-sync.js`, `backend/sync-preferences.js` +
`sync-settings-routes.js`. Fully built, guarded and unit/integration
tested.

## Start here

On staging, connect one real Splose account and one real Outlook
account, then run one real two-way booking sync: create a session on
the portal, confirm it posts to Splose and appears in Outlook; make a
change in Splose, confirm the portal's "saved but not synced" indicator
and the portal/Splose match afterward. Log the result with today's date
in `docs/qa/BROWSER_QA_RESULTS.md`. This is CRITICAL work (shared
infrastructure, external systems) — do not use production Splose/Outlook
credentials, and do not deploy as part of this task.

## Done means

A dated browser/staging record showing one full two-way sync completing
correctly. Evidence label should reach `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

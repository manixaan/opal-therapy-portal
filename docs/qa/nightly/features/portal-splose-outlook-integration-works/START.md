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

`backend/travel-sync-routes.js`, `backend/splose-link-routes.js`, `backend/splose-sync-routes.js`,
`backend/splose-api.js`, `backend/splose-poller.js`, `backend/splose-draft-sync.js`,
`backend/outlook-oauth.js`, `backend/billing/calendar-travel-minutes.js`, `frontend/current/travel.js`.
All guarded, all unit+integration tests passing against mocks.

## Start here

1. This needs a real connected Splose account and a real connected Outlook account on staging — not
   something to do from a development session against mocks.
2. Once connected, walk through one real two-way booking sync: create a booking in the Portal, confirm
   it lands in Splose; make a change in Splose, confirm the Portal's "saved but not synced" indicator
   and resync pick it up.
3. Confirm travel time calculates correctly for a real day's bookings (the `197380e` commit from
   2026-12-12 changed how a drive freezes on arrival — worth specifically re-checking that behaviour
   against a real day).
4. Log the result in `docs/qa/BROWSER_QA_RESULTS.md`.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry proving one real two-way sync worked end to end. Evidence
label moves to `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

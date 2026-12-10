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

`backend/calendar-routes.js`, `splose-link-routes.js`,
`splose-sync-routes.js`, `sync-settings-routes.js`, `travel-sync-routes.js`,
`travel-routes.js`, `event-cancel-routes.js`, `event-type-routes.js` — all
guarded, with 236 passing unit tests and 84 passing integration tests in
this audit's sample alone. Frontend: Calendar, Book, Travel & Flights and
Travel Logbook tabs in `mockup_v3.html`.

## Start here

On staging, as a therapist, book a client, let travel time auto-calculate
to and from the session, make an unsaved edit and confirm the
"saved but not synced" indicator appears, then sync and confirm Splose
matches. As owner/admin, exercise the new Categorise action and the
Cancel-vs-Delete split. Use the same browser-QA pattern as flow E/F in
`docs/qa/BROWSER_QA_RESULTS.md`, but against the current build — those
flows predate 149 commits of change here. Log a fresh entry.

## Done means

A fresh `docs/qa/BROWSER_QA_RESULTS.md` entry (or E2E spec) exercising
booking, travel-time calc, the save-vs-sync indicator, Categorise and
Splose/Outlook sync moves this from `tab-unproven` to `proven`. The
representative test sample already passes
(`backend/tests/booking-rules.test.js`,
`backend/tests/integration/events-sync.itest.js`, and siblings).

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

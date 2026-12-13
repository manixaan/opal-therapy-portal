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

Nothing yet, for the client-reminder idea itself — no route, no
client-facing send, no SMS/email provider wired up anywhere in `backend/`.

Separately, this card's task list also carries a "Therapist Snapshot"
task — that one already exists (`backend/snapshot-routes.js`,
`frontend/current/reports.js`) and is well tested (14/14 passing tonight),
just unproven in a browser. It is a different feature bundled onto this
card; don't let work on it substitute for building the client-reminder
send this card is actually named for.

## Start here

This is a real build task, not a verification one. First decide the
reminder channel (SMS vs email — no provider is wired up yet) and the
confirm-step UX, matching the tracker's own open decisions. Then look at
how `backend/mobile-routes.js`'s existing `snapshot_reminders` table
models a reminder, and how `backend/outlook-push-sweep.js` or
`backend/splose-poller.js` model a periodic background job (`setInterval`
pattern in `backend/server.js`), as the nearest existing patterns to copy
for a periodic appointment-reminder checker. Add the "how far ahead"
setting to `backend/app-routes.js`'s `/api/settings` (owner-configurable,
per the tracker's explicit ask that this not be fixed at 24 hours).

## Done means

A passing integration test exercising: an appointment due for a reminder
is found by the checker, a message is sent (or queued) to the client, and
the result is recorded. That reaches `proven`.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

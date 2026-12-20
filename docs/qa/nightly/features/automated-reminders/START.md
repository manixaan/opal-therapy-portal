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

## Where it lives today
Nothing for client reminders — confirmed unbuilt (see `STATUS.md`). The
unrelated "Therapist Snapshot" sub-task already lives in
`backend/snapshot-routes.js` and the Snapshot modal in `mockup_v3.html`,
tested by `backend/tests/snapshot-hours.test.js` and two integration files.

## Start here
Two separate pieces of work on one card:
1. **Client reminders (unbuilt)** — the tracker's own next_action says
   "review the calendar/appointment schema before building the 24h
   reminder" first. Start by reading `backend/database.js`'s appointment
   table definition and `backend/scheduler-*` route files to confirm a
   client's contact method and confirmation state can be stored, before
   writing any sending code.
2. **Snapshot polish** — the only remaining checklist item is "Add
   animation minimising window towards the top right hand side"; the
   tracker's own next_action for this half is "Log a Snapshot browser
   walkthrough" — a manual QA step in `docs/qa/BROWSER_QA_RESULTS.md`, not
   new code.

## Done means
For reminders: a passing integration test proving a reminder is generated
and sent (or queued) for a due appointment, and marked so it isn't sent
twice. For the Snapshot: a dated browser-walkthrough entry in
`docs/qa/BROWSER_QA_RESULTS.md`.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

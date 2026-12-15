/opal-feature

(The two tasks below are at very different stages — see STATUS.md. If
picking up Automated Client Appt Reminders specifically, start a fresh
`/opal-feature` task; Therapist Snapshot only needs verification, not a
rebuild.)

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

(none recorded in the tracker)

## Where it lives today

**Automated Client Appt Reminders**: nothing yet.
**Therapist Snapshot**: `backend/snapshot-routes.js` +
`backend/billing/snapshot-hours.js`, rendered from the header "Daily &
Weekly Snapshot" panel in `mockup_v3.html` — built, guarded, and tested,
but never proven in a browser.

## Start here

For Automated Client Appt Reminders: look at what the portal already
stores about appointments and clients (`backend/calendar-routes.js`,
`events` table) before building anything new, per the task's own
instruction — reuse rather than rebuild. Make the reminder lead time a
setting, not a hardcoded 24 hours.

For Therapist Snapshot: it's already built — just walk through the header
"Daily & Weekly Snapshot" panel as a therapist and log what you see in
`docs/qa/BROWSER_QA_RESULTS.md`, following the pattern of
`backend/tests/integration/snapshot.itest.js` for what the numbers should
mean.

## Done means

Automated Client Appt Reminders: a reminder actually sends before a test
appointment, with the lead time configurable. Therapist Snapshot: a logged
browser walkthrough showing the weekly utilisation index and daily
sessions render correctly.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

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

Note: this card also carries a second task, "Therapist Snapshot", which
this audit found **proven** — see STATUS.md. The gap below is only the
reminders task.

## Where it lives today

Nothing yet. No cron/scheduled job and no SMS/email
appointment-confirmation flow exists anywhere in `backend/`.

## Start here

Open `backend/mobile-routes.js` and `backend/snapshot-routes.js` to see
how existing appointment/client data is already read (field names,
scoping pattern). Confirm what phone/email fields are actually stored
for a client before picking a send channel. Follow the scheduled-job
pattern already used by `backend/outlook-push-sweep.js` for "runs
periodically, skips what it's already handled" rather than inventing a
new one.

## Done means

A new test file proving: an appointment due for a reminder is picked up
once, a reminder is not sent twice, and the configured lead time (default
24h, editable) is honoured. Evidence label should reach at least
`built-untested`.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

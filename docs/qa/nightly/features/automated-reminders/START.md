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
Nothing for the client-facing reminder send — no route, no scheduled job. The bundled "Therapist Snapshot" task, a separate piece of this same card, is already built: `backend/snapshot-routes.js` (Daily & Weekly Snapshot panel, billable-hours) and the report panel in `frontend/current/mockup_v3.html`, tested by `tests/snapshot-hours.test.js` and `tests/integration/snapshot.itest.js` / `snapshot-billable-hours.itest.js` (all passing). That task only needs review, per its own notes — do not confuse it with the reminder-send work below.

## Start here
Look at how outbound notifications already leave the portal (the email-transport wiring referenced in `backend/tests/integration/env.js`, or `backend/outlook-oauth.js`'s send path) as the pattern to copy for a scheduled client-facing message. For the configurable offset the tracker asks for ("a setting Anthony can change, not fixed at 24 hours"), look at how other per-practice settings are stored — e.g. the sync preferences in `backend/splose-draft-sync.js` — and copy that pattern rather than a new one. No cron/sweep for outbound client reminders exists yet; one will need to be added alongside whatever appointment-confirmation storage you design.

## Done means
A new unit test for the offset-setting logic and an integration test for the send-trigger window, both passing, moving the "Automated Client Appt Reminders" task from `untouched` toward `built-untested`. The bundled "Therapist Snapshot" task separately needs only a browser-QA entry to move from `tab-unproven` toward `proven` — its backend is already done, and its checklist's "minimise animation" item is already implemented (`reportPanelGenie()` in `frontend/current/reports.js`) despite still showing as undone — tick it off rather than re-building it.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

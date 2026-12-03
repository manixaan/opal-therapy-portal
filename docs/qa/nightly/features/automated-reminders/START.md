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
(not yet written in the tracker)

## Task notes (verbatim, from the tracker)
### Automated Client Appt Reminders
Want to create some sort of way to send a message to the clients 24hrs beforehand regarding their session to prompt them to confirm before rocking up to them not being there. Investigate how can this be safely done. The 24 hr should be editable to a user created time

### Therapist Snapshot
Already is a snapshot built into the portal - want to refine and test how this looks like. One key metric is utilisation index for the week and also their daily sessions and where to go etc. This is just a note to investigate what has been built and whether the UI can be improved to be more user friendly/useful

## Where it lives today
- Therapist Snapshot: backend/snapshot-routes.js, frontend/current/reports.js (openReportPanel, opened from a header icon in mockup_v3.html — not a dedicated tab)

## Start here
For 'Automated Client Appt Reminders': decide first whether this should be its own tracker card, since no related code exists at all yet. If building it, start from backend/snapshot-routes.js as the pattern for a scheduled job reading appointment + client contact data, and make the reminder lead time an owner-configurable setting, not a hardcoded 24h. 'Therapist Snapshot' is already proven — no action needed there.

## Done means
A tracker decision on scope, then (if building) a new unit test for the reminder-scheduling logic passes.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

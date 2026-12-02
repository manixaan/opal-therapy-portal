/opal-critical

**Idea**
24Hr Automatic Client Appt Reminders

**Why**
(not yet written in the tracker)

**Who uses it**
(not yet written in the tracker)

**What they see**
(not yet written in the tracker)

**What should happen**
(not yet written in the tracker)

**Outcome**
(not yet written in the tracker)

**Decisions**
(not yet written in the tracker)

**Task: Automated Client Appt Reminders (todo)**
"Want to create some way to send a message to clients 24hrs beforehand
regarding their session to prompt them to confirm, before rocking up to them
not being there. Investigate how this can be safely done. The 24hr should be
editable to a user-created time."

**Task: Therapist Snapshot (todo)**
"Already a snapshot built into the portal — want to refine and test how this
looks. One key metric is utilisation index for the week and also daily
sessions and where to go. Investigate what has been built and whether the UI
can be improved."
Checklist: "Create minimise function on snapshot" (done); "Add animation
minimising window towards top right" (not done).

## Where it lives today

Appt reminders: nothing — no SMS/email scheduling, no confirmation-token
route, no cron-like job anywhere in `backend/`.
Therapist Snapshot: `backend/snapshot-routes.js`, `backend/billing/snapshot-hours.js`
(rebuilt 2026-12-01 on top of `backend/billing/invoice-generation.js`'s own
plan), `frontend/current/reports.js` (the panel, opened from the header
calendar icon). See STATUS.md in this folder for the full file list and test
results.

## Start here

This is two unrelated pieces of work under one card — treat them separately.
For reminders, this is a from-scratch build that touches real client contact
details and appointment-confirmation compliance (new public confirmation
link, SMS/email provider, consent) — start with the "safely" question in the
notes before writing code: who the message goes to (Splose contact field),
what happens if nobody confirms, and whether a confirmation link needs to be
unauthenticated (if so, token expiry and no-enumeration matter). Follow
`backend/billing/invoice-delivery.js`'s `sendSms`/provider-injection pattern
for the send side. For the Snapshot, the only unchecked task is the
top-right minimise animation in `reportPanelGenie()`
(`frontend/current/reports.js` ~line 99) — a small, isolated CSS/JS change.

## Done means

Reminders: a new integration test exercising the 24hr-before send and the
confirm/no-confirm paths passes, and the feature is registered wherever
compliance/consent is tracked. Snapshot: `npx jest tests/snapshot-hours.test.js`
and `DB_NAME=<your_session>_test DB_PASSWORD=audit npx jest --config
jest.integration.config.js tests/integration/snapshot-billable-hours.itest.js
--runInBand` both pass (already true tonight, run in isolation), and the
top-right animation checklist item is ticked.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

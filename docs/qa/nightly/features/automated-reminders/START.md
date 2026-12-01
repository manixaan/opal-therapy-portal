/opal-feature

**Idea:** 24Hr Automatic Client Appt Reminders
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

**From the "Automated Client Appt Reminders" task's own notes (verbatim):**
> Want to create some sort of way to send a message to the clients 24hrs beforehand
> regarding their session to prompt them to confirm before rocking up to them not being
> there. Investigate how can this [be done]

**From the "Therapist Snapshot" task's own notes (verbatim):**
> Already is a snapshot built into the portal - want to refine and test how this looks
> like. One key metric is utilisation index for the week and also their daily sessions
> and where to go etc. This is j[ust need testing]

## Where it lives today
Client reminders: nothing yet. Therapist Snapshot: `backend/snapshot-routes.js`,
`backend/billing/snapshot-hours.js`, the report panel in `mockup_v3.html`, and
`frontend/current/reports.js`.

## Start here
This card is two separate pieces of work; split it in the tracker before building.
For the client-reminder half: this needs an SMS/email provider decision first (none
exists in the repo — check `backend/email.js` for the existing email-send pattern to
reuse, and decide whether SMS is in scope before writing code).
For the Snapshot half: no new code is needed — open the "Daily & Weekly Snapshot" panel
as a therapist in staging and check the utilisation index and daily list against real
data; file any discrepancy against `backend/billing/snapshot-hours.js`.

## Done means
Client reminders: a decision is recorded on the channel (SMS/email) and
`backend/tests/snapshot-hours.test.js`-style coverage exists for the new send logic.
Snapshot: a browser QA entry is added to `docs/qa/BROWSER_QA_RESULTS.md` confirming the
panel's numbers match real data, keeping `backend/tests/integration/snapshot.itest.js`
and `snapshot-billable-hours.itest.js` passing.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

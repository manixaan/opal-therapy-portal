/opal-fast-change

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

- Therapist Snapshot (built): `backend/snapshot-routes.js`,
  `backend/billing/snapshot-hours.js`, `frontend/current/reports.js`
  (the "Daily & Weekly Snapshot" header panel in `mockup_v3.html`).
- Automated Client Appt Reminders (not built): nothing — no SMS/email
  client-reminder code exists anywhere in the repo.

## Start here

The only concrete, codeable step right now is the Therapist Snapshot's
open checklist item: "add animation minimising window towards the top
right hand side." Open `frontend/current/reports.js` and the CSS it loads
from `mockup_v3.html`'s Snapshot panel, find how the panel currently closes
(the "Create minimise function on snapshot" item is already done), and add
a minimise animation toward the top-right, mirroring how a similar panel
elsewhere in `mockup_v3.html` already animates on minimise.

Do not start building the client appointment reminder system yet — the
tracker's own next_action says the delivery channel (SMS vs email,
provider, cost) must be decided first; that is a decision for the team to
record in the tracker, not a coding task.

## Done means

Snapshot half reaches `proven` once the minimise animation works and a
browser/E2E check is logged in `docs/qa/BROWSER_QA_RESULTS.md`; no test file
currently proves this panel in a browser. The reminders half stays
`untouched` until a delivery-channel decision is recorded in the tracker.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

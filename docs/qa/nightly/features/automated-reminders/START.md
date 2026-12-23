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

Nothing yet for the 24-hour client reminder — no SMS/email/cron code exists. The *other* half of this
card, the Therapist Snapshot, already exists at `backend/snapshot-routes.js`, `backend/billing/snapshot-hours.js`,
and `frontend/current/reports.js`, guarded and fully unit+integration tested.

## Start here

This card really holds two separate jobs — consider asking the team to split it into two tracker cards.

1. For the **client reminder** (unbuilt): start by reviewing what the schedule/appointment tables
   already store (per the tracker's own checklist item "Look at what appointment and client details we
   already hold"). Grep `backend/database.js` and `backend/*-routes.js` for the appointment schema before
   writing anything new.
2. For the **Therapist Snapshot** (built but unproven in a browser): open `frontend/current/reports.js`
   and `backend/snapshot-routes.js`, confirm the weekly utilisation-index calculation the tracker wants,
   and log a browser walkthrough in `docs/qa/BROWSER_QA_RESULTS.md` — the code and tests are already
   green, so this is mostly a visual/UX pass plus a QA log entry.

## Done means

Client reminder: a passing test for the scheduler + send + confirm-step flow, evidence label moving
to at least `built-untested`. Snapshot: a `docs/qa/BROWSER_QA_RESULTS.md` entry proving the panel
renders with real data, evidence label moving to `proven`.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

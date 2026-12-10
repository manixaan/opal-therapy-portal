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

**Therapist Snapshot** — `backend/snapshot-routes.js` +
`frontend/current/reports.js`, guarded and tested, opened from the header
report icon.
**Automated Client Appt Reminders** — nothing yet; no scheduler, no SMS/
email provider, no client confirm step anywhere in the codebase.

## Start here

Two different jobs under one card:
1. **Snapshot**: open the Daily & Weekly Snapshot panel (header icon) as a
   therapist and an owner, confirm the metrics and the minimise-to-icon
   animation on close, then log the result in `docs/qa/BROWSER_QA_RESULTS.md`
   — that's the only gap left (`/opal-feature`).
2. **Reminders**: this needs product decisions first (SMS vs. email, who
   pays for the provider) before any code — see the tracker's own
   checklist. Once decided, model it on `backend/snapshot-routes.js` for
   the self-scoped-by-design pattern and add a scheduled job similar to
   `backend/outlook-mirror.js`'s polling shape (`/opal-feature`, escalate
   to `/opal-critical` once it sends real client contact details).

## Done means

Snapshot: a browser/E2E check proving the panel renders — then it moves
from `tab-unproven` to `proven`. Reminders: `tests/snapshot-hours.test.js`-
style unit coverage plus an integration test for the new reminder-sending
endpoint, once it exists — it is currently `untouched`.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

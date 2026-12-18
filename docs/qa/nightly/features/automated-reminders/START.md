/opal-feature

**Idea**: 24Hr Automatic Client Appt Reminders

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim (titles only, no further detail recorded):**
- "Automated Client Appt Reminders"
- "Therapist Snapshot"

## Where it lives today
Therapist Snapshot: `backend/snapshot-routes.js` (guarded, self-scoped by
design, unit-tested). 24Hr client appointment reminders: nothing — no
route, no job, no SMS/email sender targets this.

## Start here
This card is really two separate pieces of work:
1. Snapshot just needs a browser walkthrough logged (code already exists
   and passes its tests) — open the Daily & Weekly Snapshot report as a
   therapist and confirm it renders real data, then log the result in
   `docs/qa/BROWSER_QA_RESULTS.md`.
2. Client appointment reminders need to be designed from scratch. Before
   writing any code, read what the calendar/events schema in
   `database.js` already stores about appointment times so the reminder job
   can compute "24 hours before" correctly, and decide where a scheduled
   job belongs (there's no cron library in this codebase yet — the nearest
   pattern is the `setInterval` jobs in `server.js` / `onboarding-
   expiry.js`).

## Done means
Snapshot: a dated `docs/qa/BROWSER_QA_RESULTS.md` entry. Reminders: a new
test file for the reminder job plus one proving a reminder actually fires
~24h before a real appointment — neither exists today.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

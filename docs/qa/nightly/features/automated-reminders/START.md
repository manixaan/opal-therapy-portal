/opal-feature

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

(none recorded in the tracker)

**Where it lives today**

Appointment reminders: nothing yet. Therapist Snapshot:
`backend/snapshot-routes.js` + `backend/billing/snapshot-hours.js`,
surfaced in `frontend/current/reports.js` — already proven (see
STATUS.md).

**Start here**

These are two unrelated tasks sharing a card. For reminders: first review
what Opal already stores about appointments and clients (`backend/
server.js` routes touching `clients`/`events`/`appointments` tables),
then look at `backend/outlook-push-sweep.js` as a pattern for a
background-timer job that runs periodically — a reminder sender would
follow the same shape (a timer in `server.js`, a dedicated `*-routes.js`
plus `*-db.js` for the reminder/confirmation state). For Snapshot: just
log a browser walkthrough — the code and tests are already proven.

**Done means**

For reminders: a new test file proving a scheduled reminder fires and a
client confirmation is recorded, evidence label moving from `untouched`
to at least `built-untested`. For Snapshot: a logged browser walkthrough,
already otherwise `proven`.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

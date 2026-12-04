/opal-fast-change

**Idea**: 24Hr Automatic Client Appt Reminders

**Why**: (not yet written in the tracker — see task notes below)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

(No decisions recorded.)

**Automated Client Appt Reminders task notes** (verbatim): "Want to create
some sort of way to send a message to the clients 24hrs beforehand
regarding their session to prompt them to confirm before rocking up to
them not being there. Investigate how can this be safely done. The 24 hr
should be editable to a user created time"

**Therapist Snapshot task notes** (verbatim): "Already is a snapshot built
into the portal - want to refine and test how this looks like. One key
metric is utilisation index for the week and also their daily sessions and
where to go etc. This is just a note to investigate what has been built
and whether the UI can be improved to be more user friendly/useful"

## Where it lives today

Therapist Snapshot: `backend/snapshot-routes.js`,
`backend/billing/snapshot-hours.js`, `frontend/current/reports.js` — built,
guarded, tested (14/14), hours already sourced from invoicing's real plan.
Automated Client Appt Reminders: nothing yet.

## Start here

For Snapshot (the smaller, concrete gap): open `frontend/current/reports.js`,
find the snapshot panel's close/minimise control, and add a CSS transition
that animates the panel toward the top-right corner on minimise — the
tracker's own checklist already names this as the one open item.
For Appt Reminders: this needs a decision first (SMS vs email, provider,
cost) before any code — not a FAST change; escalate to `/opal-feature` once
the delivery channel is decided.

## Done means

Snapshot: a visual/CSS check that the minimise animation runs (no existing
automated test to extend for CSS-only animation; note this in the PR).
Appt Reminders: not applicable yet — no test exists until the feature is
built.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46

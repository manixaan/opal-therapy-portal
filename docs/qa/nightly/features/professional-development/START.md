/opal-feature

**Idea:** (not yet written in the tracker)
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

This card has no idea/why/who text and no tasks in the tracker — there's nothing human-written
to quote yet. Please fill in what "Professional Development" means in the tracker before
a Claude Code session builds anything here; see the disagreement note in STATUS.md for
why it currently maps to two different, unrelated pieces of code.

## Where it lives today
Candidate A — CPD approval: `backend/profile-routes.js` (`/api/profile/cpd*`).
Candidate B — PD content catalogue: `backend/resource-hub-r2-routes.js` /
`frontend/current/resourcehub.js` (already proven — see the "Clinical resources" folder).

## Start here
Don't write code yet. First get the card's `idea`/`why`/`who_uses_it` filled in by
whoever raised it, so it's clear whether this is about the CPD approval workflow (which
has zero automated tests today) or the content catalogue (already proven elsewhere). If
it's the CPD workflow: add `backend/tests/profile-routes.test.js` covering submit →
approve → reject, following the pattern in `backend/tests/case-note-routes.test.js`.

## Done means
The card has real idea/why/who text, and if it's the CPD workflow, a new
`backend/tests/profile-routes.test.js` passes exercising the full approve/reject round trip.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

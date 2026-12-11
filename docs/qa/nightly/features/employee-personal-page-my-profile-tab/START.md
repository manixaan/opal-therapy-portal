/opal-critical

## Idea
Employee Personal Page (My Profile Tab)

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

## Task: Review Portal Structure
Explanation (verbatim): "This is a hands-on testing job, not a documentation
job. You will walk through every part of the My Profile tab and click every
button to confirm each one works. You will also test the parts that connect
to the owner portal, like leave and professional development approval, to
confirm both sides talk to each other. No note-taking or written report is
needed. You simply tick each item once it is verified as working."

## Where it lives today
`backend/profile-routes.js` (leave, CPD, documents, credentials) and
`frontend/current/profile.js`. Documents and credentials already have real
tests. Leave approve/reject and CPD approve/reject (`canApprove` gated) have
none — not a unit test, not an integration test.

## Start here
This is CRITICAL-level: it's an RBAC-gated action over another user's data.
Open `backend/tests/integration/documents.itest.js` and copy its pattern
(agent-per-role supertest, like `resource-hub-r2.itest.js` does for
`/api/rh2/pd`) into a new `backend/tests/integration/profile-leave-cpd.itest.js`
covering: a therapist cannot approve their own or anyone's leave/CPD (403),
an admin behaves per the header-comment contract, an owner can approve and
reject both, and a rejected/approved record can't be re-approved into a bad
state. Then add the matching unit guard for `canApprove`'s role list.

## Done means
The new integration test passes and exercises every `canApprove` branch —
label becomes `proven` once it does (documents/credentials are proven
already via `docs/qa/BROWSER_QA_RESULTS.md` entry "I").

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

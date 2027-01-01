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

## Where it lives today
`backend/profile-routes.js` (leave, CPD, PD documents, credentials, work-schedule),
reached from the My Profile tab in `frontend/current/mockup_v3.html:4701-4977`.
Every route is `requireAuth`; leave/CPD/credential approval uses an inline
`canApprove` helper instead of the house `requirePermission` pattern — that is
a style note, not the bug.

## Start here
Two independent gaps, both CRITICAL (employment/credential data):
1. Add a test in `backend/tests/` (or a new integration test alongside
   `backend/tests/integration/documents.itest.js`) that calls
   `/api/profile/leave/:id/approve`, `/api/profile/cpd/:id/approve` and
   `/api/profile/credentials/:id/verify` as a non-owner (expect 403) and as
   owner (expect success) — exactly what the tracker's own next_action asks for.
2. Confirm whether `backend/tests/integration/readonly-and-hardening.itest.js`'s
   `D-6/D-7` failure (storage-write-failure returns 201 instead of ≥500) is a
   real defect or a root-sandbox artifact, by running it in real CI (non-root).
   Do not "fix" it by changing the test's expectation without that confirmation.

## Done means
A new passing test proving the leave/CPD/credential approval boundary (owner
through, non-owner refused), and a confirmed verdict on the `D-6/D-7` failure
from a non-root environment. Evidence label moves from `broken` toward `proven`.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

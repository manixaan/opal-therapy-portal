/opal-critical

(The missing coverage is a permissions gate on sensitive employment data —
CRITICAL per CLAUDE.md §6, even though it's a small, well-scoped fix.)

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

(none recorded in the tracker)

## Where it lives today

`backend/profile-routes.js` (leave/CPD/credential CRUD + owner-only
approve/reject/verify via an inline `canApprove()` check),
`frontend/current/profile.js`.

## Start here

Add a test file `backend/tests/profile-routes.test.js` (none exists today)
that exercises `canApprove()` directly, and/or add route-level 403 tests
for `PATCH /api/profile/leave/:id/approve`, `PATCH /api/profile/cpd/:id/approve`,
and `PATCH /api/profile/credentials/:id/verify` called by a non-owner —
follow the `supertest`-against-mounted-router pattern used in
`backend/tests/security.test.js`. While in there, consider whether
`canApprove()` should move to a named `requireRole`/`requirePermission`
middleware per `backend-api.md`'s convention (optional cleanup, not
required for the test to land).

## Done means

A new test confirms a non-owner gets 403 on all three approval routes, and
an owner gets through. Once that passes, this feature moves to `proven`
(assuming the existing Browser QA rows C/I still hold for the rest of the
tab).

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

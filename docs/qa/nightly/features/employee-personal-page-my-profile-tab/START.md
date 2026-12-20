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

## Where it lives today
`backend/profile-routes.js` (leave, CPD, documents, credentials,
work-locations, notifications), the "My Profile" tab in
`frontend/current/mockup_v3.html` (banner `PROFILE TAB`, line 4701). Guarded
correctly (owner-only `canApprove` check) — see `STATUS.md` — but the
approval RBAC has no dedicated automated test.

## Start here
This is CRITICAL-level work (permissions on employment data). Open
`backend/profile-routes.js` and find the `leave/:id/approve`,
`leave/:id/reject`, `cpd/:id/approve`, `cpd/:id/reject`,
`credentials/:id/verify` routes and the `canApprove(user)` helper near the
top of the file. Add a new test file (or extend
`backend/tests/credential-surface-guards.test.js`, the neighbouring
pattern) asserting: a non-owner (therapist/admin/read_only) gets 403 on
each of those five routes, and an owner gets through to the real handler.
Use `supertest` against the mounted router, the house pattern for route
tests per `.claude/rules/tests.md`.

## Done means
The new test passes locally (`npx jest tests/<new-file>.test.js`), proving
non-owner-refused / owner-allowed on all five approval routes — this closes
the tracker's own next_action and moves the feature to `proven`.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

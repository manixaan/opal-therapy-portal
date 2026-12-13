/opal-feature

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
- `backend/profile-routes.js` — leave, CPD, PD documents, credentials, work
  schedule, notification preferences. Owner-only approve/reject via an inline
  `canApprove()` check, not `requirePermission`.
- `frontend/current/` — the Profile tab (`PROFILE TAB` banner in `mockup_v3.html`).
- Documents and credentials already have integration tests
  (`tests/integration/documents.itest.js`, `tests/integration/credential-scans.itest.js`).

## Start here
1. Add an integration test file (or extend `credential-scans.itest.js`'s pattern)
   covering `PATCH /api/profile/leave/:id/approve`, `/reject`, and the CPD
   equivalents: assert a therapist gets 403, an owner gets 200 with the status
   transition and audit row, and an admin gets 403 (per the "owner-only, not
   admin" rule in the `profile-routes.js` header comment).
2. While there, open the My Profile tab as a therapist and as an owner in a
   browser, submit and approve a leave request, and log the result as a new
   row in `docs/qa/BROWSER_QA_RESULTS.md`.
3. Optional cleanup: migrate the inline `canApprove`/`canViewAll` checks to
   `requireRole('owner')` middleware, matching the house pattern other route
   files use — not required for correctness, just consistency.

## Done means
A passing integration test exercising leave/CPD approve-reject across
therapist/admin/owner roles, plus a browser QA row for the tab. Evidence label
should then reach `proven`.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

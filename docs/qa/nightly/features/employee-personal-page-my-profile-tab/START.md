/opal-critical

**Idea**: Employee Personal Page (My Profile Tab)

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim (titles only, no further detail recorded):**
- "Review Portal Structure"

## Where it lives today
`backend/profile-routes.js` — leave approval (`PATCH /api/profile/leave/
:id/approve`), CPD approval (`PATCH /api/profile/cpd/:id/approve`),
credential verification (`PATCH /api/profile/credentials/:id/verify`). All
three correctly restrict to owner via an inline `canApprove(user)` check,
not the standard permission middleware. CRITICAL-level: employment/leave/
clinical-credential data — use `/opal-critical`.

## Start here
Add the test the tracker itself is asking for. For each of the three
routes, add a pair of cases: a non-owner (therapist or admin) actor gets
403, and an owner gets 200 (or the real success path). Follow the pattern
already in `backend/tests/integration/credential-scans.itest.js`'s
"the Owner and somebody else's credential" block, which already has the
owner-200 half for `/verify` — just add the missing non-owner-403 case
there, then add equivalent new cases for `/leave/:id/approve` and
`/cpd/:id/approve` (currently zero coverage for both). While there,
consider replacing the inline `canApprove` check with the standard
`requirePermission`/`requireRole` middleware for consistency with the rest
of the codebase — optional, but it's what `.claude/rules/backend-api.md`
asks for on new work.

## Done means
`npx jest --config jest.integration.config.js tests/integration/
credential-scans.itest.js --runInBand` passes with the new non-owner-403
case added, and a new or extended test file proves the same for leave and
CPD approval. That moves this feature from `built-untested` to `proven`.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

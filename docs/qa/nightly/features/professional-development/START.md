/opal-critical

**Idea**: Professional Development

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

No tasks recorded on this card beyond the next_action itself.

## Where it lives today
`backend/profile-routes.js` (CPD + PD-document CRUD, guarded by inline
owner/ownership checks) and `frontend/current/profile.js` (CPD section of
the My Profile tab). Same files, same tab, same tests as "Employee Personal
Page (My Profile Tab)" — see that feature's folder too.

## Start here
First, confirm whether tonight's failing test is real. Run, in a real CI
job (not this audit's root-user sandbox):
`DB_NAME=<yours>_test DB_PASSWORD=<yours> npx jest --config
jest.integration.config.js tests/integration/readonly-and-
hardening.itest.js --runInBand` and look at the "D-6/D-7: storage failure
behaviour" case. If it passes in CI, this was sandbox noise (root bypasses
the test's `chmod`-based write-failure simulation) — downgrade back to
`built-untested` and move to the second item below. If it also fails in
CI, the PD-document upload path (`profile-routes.js`, the `/api/profile/
documents` POST handler) is leaving an orphaned `pd_documents` row and/or
returning 201 on a write it should refuse — fix that first, it is the
higher-risk finding.

Second (lower priority, pre-existing): this card's own next_action is a
decision, not a build — confirm with the team whether to merge it into
"Employee Personal Page (My Profile Tab)". The audit's own read: yes,
merge it — there is no code, test, or QA entry anywhere that treats CPD/PD
as separate from My Profile. If the team keeps it separate anyway, add a
test file for `/api/profile/cpd` and `/api/profile/documents` that checks
both the happy path and a non-owner 403 on approve/reject, following the
pattern in `credential-surface-guards.test.js`.

## Done means
`readonly-and-hardening.itest.js` passes in CI (confirming or ruling out
the storage-failure regression), **and** either the tracker card is merged
into "Employee Personal Page (My Profile Tab)" or a new test file
exercising `/api/profile/cpd` passes — see that feature's evidence label
move from `broken` to `proven`.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

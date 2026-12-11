# Professional Development

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested** (corrected — see below)
- Created: yes — but as two separate, unrelated CPD systems, not one
- Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no

## Located files

**Resource Hub CPD/PD** (tested):
- `backend/resource-hub-r2-routes.js` — `/api/rh2/pd` (list/catalogue/detail/create/update/delete)
  and `/api/rh2/cpd` (+ `/summary`) routes
- `frontend/current/resourcehub.js` — renders the catalogue at `#resources/pd`
- `frontend/current/navigation.js` — route grammar for `#resources/pd`
- Tests: `backend/tests/pd-catalogue-guards.test.js`,
  `backend/tests/integration/resource-hub-r2.itest.js`

**My Profile CPD** (untested — found during this correction):
- `backend/profile-routes.js` — `GET/POST /api/profile/cpd`,
  `PATCH /api/profile/cpd/:id/approve`, `PATCH /api/profile/cpd/:id/reject`
  (submit-and-approve workflow, inline `canApprove` gate)
- No test anywhere exercises this route family (same gap already recorded
  for Employee Personal Page's leave/CPD approval, in
  `docs/qa/nightly/features/employee-personal-page-my-profile-tab/`).

**These two CPD systems never reference each other** — different route
prefixes, different shapes (Resource Hub CPD has no approve/reject step;
My Profile CPD does), no shared table or cross-link found. Tonight's first
pass only checked the Resource Hub side and called the whole feature
`tab-unproven`; that undersold the real gap once My Profile's CPD is
counted in.

## Guard check

Resource Hub: all `/api/rh2/*` routes sit behind `requireAuth` plus a
Resource-Hub-enabled flag check; PD writes additionally require
`canAuthor(req.user)` (admin/owner); CPD entries scoped to `req.user.id`.
My Profile: `requireAuth` plus an inline `canApprove(req.user)` gate on
approve/reject. No guard gap in either system.

## Tests run

- Resource Hub: `npx jest tests/pd-catalogue-guards.test.js` — **46/46 passed**;
  `DB_NAME=therapy_scheduler_audit3_test npx jest --config jest.integration.config.js tests/integration/resource-hub-r2.itest.js --runInBand` — **33/33 passed**
- My Profile CPD: no test exists anywhere (searched every `*.test.js` and
  `*.itest.js` for `/api/profile/cpd` and found none).

## Open tasks from the tracker

None recorded (feature has no tasks in the snapshot).

## Commits in the window

Zero. `origin/develop` HEAD (`5bcac10`) is byte-identical to the commit the
2026-12-10 audit examined.

## Disagreement

Tracker stage is `idea`, but two real, independently-built CPD systems
already exist. Resource Hub's is fully tested (79 passing tests); My
Profile's submit-and-approve flow has zero test coverage. Since the card
can't be resolved to one evidence label without knowing which system (or
both) it's meant to track, `built-untested` reflects the weaker half
honestly rather than letting the tested half mask the untested one.

## Open question for the team

Which CPD system does "Professional Development" track — Resource Hub's,
My Profile's, or both? If both are meant to stay, they should probably be
linked or reconciled; if only one is, the other may be legacy. This exact
question was raised on 2026-12-10's audit too and does not look resolved.

# Professional Development

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created: yes — a full professional-development catalogue and CPD tracker exist
- Addressed this window (since 2026-11-27): no

## Located files

- `backend/resource-hub-r2-routes.js` — `/api/rh2/pd` (list/catalogue/detail/create/update/delete)
  and `/api/rh2/cpd` (+ `/summary`) routes
- `frontend/current/resourcehub.js` — renders the catalogue at `#resources/pd`
- `frontend/current/navigation.js` — route grammar for `#resources/pd`
- Tests: `backend/tests/pd-catalogue-guards.test.js`,
  `backend/tests/integration/resource-hub-r2.itest.js`

## Guard check

All `/api/rh2/*` routes sit behind `requireAuth` plus a Resource-Hub-enabled
flag check (`router.use('/api/rh2', requireAuth, ...)`). Writes to PD events
(`POST`/`PATCH`/`DELETE /api/rh2/pd`) additionally require `canAuthor(req.user)`
(admin/owner only). CPD entries are scoped to `req.user.id` in every query.
No gap found.

## Tests run

- `npx jest tests/pd-catalogue-guards.test.js` — **46/46 passed**
- `DB_NAME=therapy_scheduler_audit3_test npx jest --config jest.integration.config.js tests/integration/resource-hub-r2.itest.js --runInBand` — **33/33 passed** (covers PD create/patch/delete role checks, CPD own-vs-other-user scoping)

## Open tasks from the tracker

None recorded (feature has no tasks in the snapshot).

## Commits in the window

None touched `backend/resource-hub-r2-routes.js` or `frontend/current/resourcehub.js` since 2026-11-27.

## Disagreement

Tracker stage is `idea`, but this is a fully built, correctly guarded, and
heavily unit+integration tested feature (79 passing tests between the two
files above). The only thing missing is proof it actually renders in a
browser — no E2E spec and no `docs/qa/BROWSER_QA_RESULTS.md` entry mentions
the PD catalogue or CPD tracker specifically. That gap is why the label is
`tab-unproven` rather than `proven`, not because the backend is unfinished.

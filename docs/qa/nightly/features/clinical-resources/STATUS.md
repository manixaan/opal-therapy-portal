# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed in this change window (`5bcac10..5bcac10`, since the 2026-12-09
  audit — zero commits, nothing has landed on `develop` overnight): no
- Created at all (any located code): yes

## Located files

- Routes: `backend/resources-routes.js` (Resource Hub R1), `backend/resource-hub-r2-routes.js`,
  `backend/resource-library-routes.js`, `backend/instrument-register-routes.js`,
  `backend/resource-ingestion-routes.js` (all mounted in `server.js`)
- Frontend: `frontend/current/resourcehub.js`, mounted into `#rhl-root` / `#rh2-root`;
  shell tab `RESOURCES TAB (Resource Hub R1)` at `mockup_v3.html:5529`

## Guard check

- `resources-routes.js`: `router.use('/api/resources', requireAuth, …)` plus
  `requireRole('owner')` on folder-create, link-status, approve, reject and
  archive routes.
- `resource-hub-r2-routes.js`: `router.use('/api/rh2', requireAuth, …)`.
- `resource-library-routes.js`: `router.use('/api/rh2/library', requireAuth, …)`
  plus `requireRole('owner','admin')` / `requireRole('owner')` per route.
- `instrument-register-routes.js` and `resource-ingestion-routes.js`: router-level
  `requireAuth` only, then an **inline** role check (`requireReviewer` /
  `requireAdmin`, checking `req.user.role`) as the first statement in every
  mutating/admin handler, returning 403 before any query runs. Functionally
  equivalent to route middleware, just written as an in-body guard — not a
  defect, but worth a human eye since it departs from the file-level
  `router.use(..., requireRole(...))` convention used elsewhere.
- No unguarded route found.

## Tests

Unit (all pass, 398 passed / 12 skipped across 12 suites):
`resource-file-delivery.test.js`, `resource-file-quality.test.js`,
`resource-governance.test.js`, `resource-hub-badge-guards.test.js`,
`resource-hub-final.test.js`, `resource-ingestion.test.js`,
`resource-library-frontend-guards.test.js`, `resource-library-rules.test.js`,
`resource-privacy-reasons.test.js`, `resource-privacy-scan.test.js`,
`resource-seed-guards.test.js`, `resource-source-scan.test.js`

Integration (all pass, 168 tests / 7 suites, `DB_NAME=therapy_scheduler_audit_c`):
`resource-file-upload.itest.js`, `resource-hub-r2.itest.js`,
`resource-hub-v1.itest.js`, `resource-ingestion.itest.js`,
`resource-library-sharepoint.itest.js`, `resource-library.itest.js`,
`resources.itest.js`. (One logged "deadlock detected" warning on a deferred
background preview-generation job during the run — the test itself passed;
worth a human glance if it recurs, not a finding tonight.)

Browser: `docs/qa/BROWSER_QA_RESULTS.md` flow G confirms a therapist sees 16
approved starter resources across 14 folders, no non-official external
URLs, and folder-create 403s for a therapist — dated 2026-08-01, so **over
four months old** ("ageing" per the tracker's own claude_update).

## Open tasks from the tracker

None recorded against this feature.

## Commits in the window that touched it

None of the located files changed between 2026-11-26 and 2026-12-10.

## Disagreement

**Yes.** Tracker stage is `idea` but the evidence shows a fully built,
guarded feature backed by 566 passing unit+integration tests and a (aging)
browser check. The tracker's own `claude_update` already says the same.

# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Created: yes
- Addressed this window (since 2026-11-27): no

## Located files

- Routes: `backend/resource-hub-r2-routes.js` (`/api/rh2/...` — resources, files,
  approval/governance workflow, `/api/rh2/clinical-vocabulary`),
  `backend/resources-routes.js` (`/api/resources/...`, the earlier Resource Hub R1)
- Clinical content pipeline: `backend/resource-cleanroom-plan.js`,
  `backend/resource-cleanroom-content.js` (clinical-risk-tiered draft resources,
  explicitly marked "not clinically reviewed" until approved),
  `backend/setup/apply-resource-treatments.js`, `backend/setup/seed-cleanroom-originals.js`
- Frontend: `frontend/current/resourcehub.js` (R2 — "Clinical guide" category,
  `clinicalCounts`, `CLINICAL_POPULATIONS`/`CLINICAL_SETTINGS`)
- Tests: `tests/resource-ingestion.test.js`, `tests/resource-hub-badge-guards.test.js`,
  `tests/resource-hub-final.test.js`, `tests/integration/resource-hub-r2.itest.js`,
  `tests/integration/resource-hub-v1.itest.js`

## Guard check

`/api/rh2` and `/api/resources` both sit behind `requireAuth` at the router
level. Mutating R2 endpoints (`approve`, `archive`, `request-changes`, `reject`)
use an in-handler role gate (`requireApprover(req, res)`) rather than a
`requirePermission`/`requireRole` route middleware — functionally guarded (the
gate runs before any write), but worth a note: `.claude/rules/backend-api.md`
prefers the permission to live in `permissions.js` with route-level middleware,
not an inline check. Not a "broken" finding — the gate is real and tested — but
a style deviation the owning team may want to tidy up.

## Tests run

- Unit: `tests/resource-ingestion.test.js` (20 pass, 12 skipped, 0 fail),
  `tests/resource-hub-badge-guards.test.js` + `tests/resource-hub-final.test.js`
  (77/77 pass)
- Integration: `tests/integration/resource-hub-r2.itest.js`
  (`DB_NAME=therapy_scheduler_audit2_test`) — **33/33 pass**
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` row G ("Resource Hub") and row J
  (resources endpoint permission matrix) both cover this tab.

## Open tasks from the tracker

None recorded.

## Commits in the window that touched it

None.

## Disagreement

The tracker card is still `idea` with no tasks recorded, but the Resource Hub —
including its clinical-content pipeline and governance workflow — is fully
built, guarded, tested, and has a standing browser QA entry. The tracker's own
`next_action` already suggests moving this card off `idea`; tonight's run
confirms that recommendation unchanged.

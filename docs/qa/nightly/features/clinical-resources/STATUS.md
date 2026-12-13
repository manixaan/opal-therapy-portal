# Clinical resources

Tracker stage: idea · Tracker environment: none
Evidence label: **proven**
Addressed in change window: **no** — zero commits have landed on `develop` since the 2026-12-12 audit (both at commit `5bcac10`). Repeat zero-commit night; findings below are independently re-derived tonight, not copied forward.
Created (any code located): **yes**
Matches 2026-12-12's label: **yes**, unchanged.

## Located files
- Routes: `backend/resources-routes.js`, `backend/resource-hub-r2-routes.js`,
  `backend/resource-library-routes.js`, `backend/resource-ingestion-routes.js`
- Frontend: `frontend/current/resourcehub.js`/`.css`, tab banner
  `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->`
- Unit tests: `resource-file-delivery`, `resource-file-quality`, `resource-governance`,
  `resource-hub-badge-guards`, `resource-hub-final`, `resource-ingestion`,
  `resource-library-frontend-guards`, `resource-library-rules`, `resource-privacy-reasons`,
  `resource-privacy-scan`, `resource-seed-guards`, `resource-source-scan`
- Integration tests: `resource-file-upload.itest.js`, `resource-hub-r2.itest.js`,
  `resource-hub-v1.itest.js`, `resource-ingestion.itest.js`,
  `resource-library-sharepoint.itest.js`, `resource-library.itest.js`, `resources.itest.js`
- E2E: `e2e/tests/portal.spec.js` — "Resource Hub shows approved starter content, no
  authoring, no public URLs" — still present tonight.
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` row G — "Therapist sees 16 approved
  starter resources across 14 folders; no non-official external URLs; folder-create
  403" — ✅ 4/4 (still dated 2026-08-01, stale but uncontradicted — no code change
  in this subsystem since).

## Guard check
`resources-routes.js` and `resource-hub-r2-routes.js`: `router.use(requireAuth, ...)`
plus `requireRole('owner')` on write routes. `resource-library-routes.js`:
`requireAuth` + locally-defined `requireManager`/`requireOwnerOnly` role guards.
`resource-ingestion-routes.js`: `requireAuth` on every route (6 routes), plus an
inline `requireAdmin(req, res)` check as the first line of every handler (7 calls —
covers all 6 routes plus one helper reuse), owner/admin only — functionally
guarded via a documented inline helper rather than middleware. No unguarded route
found. `node --check` clean on all four route files.

## Tests and results
- Unit: 12 suites, **398 passed, 12 skipped, 0 failed**
- Integration: 7 suites, **168/168 passed** (isolated `therapy_scheduler_auditA_test`
  database; one `WARN`-level deferred-preview-generation log is an expected
  fault-injection fixture, not a real failure)

## Open tracker tasks
None recorded against this feature.

## Commits in window touching this subsystem
None. Zero commits on `develop` since the last audit.

## Disagreement
**Yes.** Tracker stage is `idea`, implying this hasn't been started. The evidence
shows the Resource Hub, including its clinical-content ingestion pipeline, is
fully built, correctly access-controlled, backed by 566 passing unit/integration
tests, and proven in both an automated E2E spec and a (dated but uncontradicted)
browser QA entry.

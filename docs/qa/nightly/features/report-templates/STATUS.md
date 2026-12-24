# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-23): no — the FCA/templates refactor named below is from 2026-12-16, already covered by audits since then
- Created (any code exists): yes

## Located files

- `backend/fca-routes.js`, `backend/fca/` (`docx-engine.js`, `heading-outline.js`, `template-map.js`,
  `resolve-scalars.js`) — guarded: `router.use('/api/fca', requireAuth)` + `requireClinicalRead/Write`
  per route.
- `backend/letter-routes.js` — covers "Progress Letter" (the tracker's naming is approximate; this is
  Opal's progress-note letter generator) — guarded the same way.
- `backend/templates-routes.js`, `backend/templates/` (`catalogue.js`, `compose.js`,
  `service-agreement-map.js` — covers "Client Agreement Form", `progress-report-map.js`) — guarded:
  `router.use('/api/templates', requireAuth)` + `requireTemplateRead/Write`.
- `frontend/current/fca.js`, `frontend/current/templates.js` — mounted as overlays inside the Case
  Notes panel, not standalone `mockup_v3.html` tabs (no `============ TAB` banner for FCA/Templates).

## Tests and results (re-run fresh tonight, 2026-12-24)

- `npx jest tests/fca-docx-engine.test.js tests/fca-heading-outline.test.js tests/fca-preview-pages.test.js
  tests/fca-resolve-scalars.test.js tests/fca-frontend-helpers.test.js tests/fca-preview-lifecycle.test.js
  tests/fca-wizard-behaviour.test.js` → **pass** (7 suites, 271 tests)
- `npx jest tests/templates-routes.test.js tests/templates-frontend-guards.test.js
  tests/templates-appendices.test.js tests/templates-clinical-maps.test.js
  tests/templates-export-boundary.test.js tests/templates-service-agreement-map.test.js
  tests/letter-template-map.test.js` → **pass** (239/239; `assessment-surface-guards.test.js`,
  the cache-bust `?v=` pin guard, verified separately tonight under Inductions, also current)
- Integration, run **serially and alone** tonight (the prior two nights' concurrent-DB contamination
  flagged this file as unreliable): `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest
  --config jest.integration.config.js tests/integration/fca-reports.itest.js --runInBand` → **41/41
  pass**; `tests/integration/templates.itest.js --runInBand` → **27/27 pass**. Clean this time —
  confirms the prior nights' failures were purely DB contention, not a real defect.

## Open tasks from the tracker

"FCA", "Progress Letter", "Client Agreement Form" — all three are empty placeholder tasks, `todo`, no
checklist items, so there's nothing `in_progress` to flag separately.

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch `backend/` or
`frontend/current/` since 2026-12-17. The eight-commit FCA/templates refactor (2026-12-16) predates
the window and all affected unit and integration tests still pass tonight.

## Disagreement

No — the tracker's own "tab-unproven" read matches the fresh evidence, despite the heavy intervening
refactor. `docs/qa/BROWSER_QA_RESULTS.md` is dated 2026-08-01 and predates this feature entirely, so
there is no browser proof that generating an FCA report, Progress Letter, or Client Agreement Form
actually works end-to-end for a test client.

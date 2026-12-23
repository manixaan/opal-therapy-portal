# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-22): no — the FCA/templates refactor named below is from 2026-12-16, already covered by that night's audit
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

## Tests and results

- `npx jest tests/fca-docx-engine.test.js tests/fca-heading-outline.test.js tests/fca-preview-pages.test.js
  tests/fca-resolve-scalars.test.js tests/fca-frontend-helpers.test.js tests/fca-preview-lifecycle.test.js
  tests/fca-wizard-behaviour.test.js` → **pass** (7 suites, 271 tests)
- `npx jest tests/templates-routes.test.js tests/templates-frontend-guards.test.js
  tests/templates-appendices.test.js tests/templates-clinical-maps.test.js
  tests/templates-export-boundary.test.js tests/templates-service-agreement-map.test.js
  tests/letter-template-map.test.js tests/assessment-surface-guards.test.js` → **pass** (8 suites, 324
  tests; cache-bust `?v=` pins current)
- Integration: `tests/integration/fca-reports.itest.js tests/integration/templates.itest.js` showed
  31/68 failures, but this run is **unreliable** — the failure signature (500s on login cascading into
  mismatched status codes) matches another audit process sharing the same `DB_NAME=therapy_scheduler_audit`
  database concurrently, a documented hazard in `.claude/rules/tests.md`. Not counted as evidence
  either way; needs a clean, isolated re-run.

## Open tasks from the tracker

"FCA", "Progress Letter", "Client Agreement Form" — all three are empty placeholder tasks, `todo`, no
checklist items, so there's nothing `in_progress` to flag separately.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

Eight commits on 2026-12-16 rewrote the FCA document structure and added a live-preview heading
outline to the templates engine: `8fa0121`, `c18af6a`, `f6ab894`, `2f161e7`, `1aa3b81`, `5b5541d`,
`94c92aa`, `b047a9c`. All affected unit tests still pass after the refactor.

## Disagreement

No — the tracker's own "tab-unproven" read matches the fresh evidence, despite the heavy intervening
refactor. `docs/qa/BROWSER_QA_RESULTS.md` is dated 2026-08-01 and predates this feature entirely, so
there is no browser proof that generating an FCA report, Progress Letter, or Client Agreement Form
actually works end-to-end for a test client.

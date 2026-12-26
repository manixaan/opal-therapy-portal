# Interactive Assessments

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last real audit (2026-12-24): no — zero commits touch `backend/whodas*` or its frontend overlay since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/whodas-routes.js` — WHODAS 2.0 (36-item) full CRUD/scoring/document pipeline, mounted at `/api/whodas`; gated by `ENABLE_WHODAS_ASSESSMENT` (`backend/feature-flags.js:101`, default `false`). A boot-time integrity check in `backend/server.js:700-718` force-disables the flag if template/field-map verification fails.
- `backend/assessments-routes.js` — instrument-agnostic framework (catalogue, per-client history, share prep), mounted at `/api/assessments`, not feature-gated.
- `backend/assessments/availability.js` — per-instrument availability logic.
- `frontend/current/assessment.js/.css` (framework surface, `#assessment-root`, `mockup_v3.html:29046`) and `whodas.js/.css` (instrument module), reached via the Resource Hub's "Assessments" nav item.

## Guard check
Pass. `/api/whodas` — `requireAuth` then `requireClinicalRead`/`requireClinicalWrite` per route. `/api/assessments` — `requireAuth` then `requireCatalogue`/`requireClinicalRead`/`requireClinicalWrite`.

## Tests and results
- `npx jest tests/assessment-catalogue.test.js tests/assessment-surface-guards.test.js tests/whodas-external-completion.test.js tests/whodas-frontend-guards.test.js tests/whodas-scoring.test.js tests/whodas-templates.test.js` → **6 suites, 484 passed**
- `npx jest --config jest.integration.config.js tests/integration/assessments.itest.js tests/integration/whodas.itest.js --runInBand` (isolated DB) → **2 suites, 81 passed**

## Open tracker tasks
- Assessment Review — todo (a review/curation task: sort the many placeholder assessments into keep/remove and source originals; WHODAS is the only one actually implemented today)

## Commits in the window
None since the real last audit (2026-12-24); none since 2026-12-17.

## Disagreement with tracker
None formally. Note: WHODAS specifically is far more built than "idea" suggests. The remaining blocker is operational — confirm `ENABLE_WHODAS_ASSESSMENT` is actually on in the running environment (could not be checked from this read-only audit), then run one assessment in a browser for a test client and log it. Every other catalogue entry besides WHODAS is a placeholder, consistent with the tracker's own task description.

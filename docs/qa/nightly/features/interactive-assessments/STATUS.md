# Interactive Assessments

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last audit (2026-12-26): no — zero commits touch `backend/whodas*` or its frontend overlay since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/whodas-routes.js` — WHODAS 2.0 (36-item) full CRUD/scoring/document pipeline, mounted at `/api/whodas`; gated by `ENABLE_WHODAS_ASSESSMENT` (`backend/feature-flags.js:101`, default `false`). A boot-time integrity check in `backend/server.js:700-718` force-disables the flag if template/field-map verification fails.
- `backend/assessments-routes.js` — instrument-agnostic framework (catalogue, per-client history, share prep), mounted at `/api/assessments`, not feature-gated.
- `backend/assessments/availability.js` — per-instrument availability logic.
- `frontend/current/assessment.js/.css` (framework surface, `#assessment-root`, `mockup_v3.html:29046`) and `whodas.js/.css` (instrument module), reached via the Resource Hub's "Assessments" nav item.

## Guard check
Pass. `/api/whodas` — `requireAuth` then `requireClinicalRead`/`requireClinicalWrite` per route. `/api/assessments` — `requireAuth` then `requireCatalogue`/`requireClinicalRead`/`requireClinicalWrite`.

## Tests and results (re-run fresh tonight)
- `npx jest tests/assessment-catalogue.test.js tests/assessment-surface-guards.test.js tests/whodas-external-completion.test.js tests/whodas-frontend-guards.test.js tests/whodas-scoring.test.js tests/whodas-templates.test.js` → **6 suites, 484 passed** (re-confirmed, identical to prior nights).
- Integration (`assessments.itest.js`, `whodas.itest.js`): part of tonight's full `npm run test:integration` weekly run rather than separate per-file invocations — see Technical detail.
- Re-confirmed tonight: `ENABLE_WHODAS_ASSESSMENT` has no default and is read as a literal `=== 'true'` string comparison (`backend/feature-flags.js:101`) — fails closed with no value set. Cannot check its value in any deployed environment from this sandbox.

## Open tracker tasks
- Assessment Review — todo (a review/curation task: sort the many placeholder assessments into keep/remove and source originals; WHODAS is the only one actually implemented today)

## Commits in the window
None since the last audit (2026-12-26); none since 2026-12-17.

## Disagreement with tracker
None formally. Note: WHODAS specifically is far more built than "idea" suggests. The remaining blocker is operational — confirm `ENABLE_WHODAS_ASSESSMENT` is actually on in the running environment (could not be checked from this read-only audit), then run one assessment in a browser for a test client and log it. Every other catalogue entry besides WHODAS is a placeholder, consistent with the tracker's own task description.

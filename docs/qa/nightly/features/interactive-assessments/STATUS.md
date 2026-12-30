# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created: yes (code exists)
- Addressed since the last audit (2026-12-29): no — zero commits touch this subsystem since 2026-12-17

## Located files

- `backend/whodas-routes.js` — WHODAS 2.0 digital assessment API (16 routes), mounted at `/api/whodas`, gated behind `ENABLE_WHODAS_ASSESSMENT` (`backend/feature-flags.js:100-102`: `process.env.ENABLE_WHODAS_ASSESSMENT === 'true'`, no default, fails closed everywhere). `backend/server.js:700-720` runs a boot-time WHO template/field-map integrity check and forces the flag back to `'false'` if it fails.
- `backend/whodas/` — template registry, field maps, scoring, docx engine.
- `backend/assessments-routes.js` + `backend/assessments/` — instrument-agnostic catalogue/availability framework, not itself feature-gated.
- `backend/fca-routes.js`, `backend/fca/` — the FCA assessment/report engine (shared with "Report Templates").
- `frontend/current/whodas.js` / `.css`, `frontend/current/assessment.js` / `.css` — pinned in `mockup_v3.html` (`whodas.js?v=5`, `whodas.css?v=3`, `assessment.js?v=3`, `assessment.css?v=4`), re-confirmed via `check-asset-pins.js` tonight.

The tracker's own note (only WHODAS 2.0 is fully configured) checks out against the code.

## Guard check

Pass. `/api/whodas` routes sit behind `requireAuth` then a per-route `requireClinicalRead` / `requireClinicalWrite`. `/api/assessments` sits behind `requireAuth`. No unguarded endpoint found.

## Tests run tonight (re-run fresh, 2026-12-30, all passed)

| File | Kind | Result |
|---|---|---|
| `tests/feature-flags.test.js` | unit | pass |
| `tests/assessment-catalogue.test.js` | unit | pass |
| `tests/assessment-surface-guards.test.js` | unit | pass |
| `tests/whodas-external-completion.test.js` | unit | pass |
| `tests/whodas-frontend-guards.test.js` | unit | pass |
| `tests/whodas-scoring.test.js` | unit | pass |
| `tests/whodas-templates.test.js` | unit | pass |
| `tests/integration/whodas.itest.js` | integration | pass (53/53) |
| `tests/integration/assessments.itest.js` | integration | pass (28/28) |

Unit group: 7 suites / 502 tests passed. Integration group: 2 suites / 81 tests passed (part of tonight's combined 25-suite/352-test batch). `node --check` clean on every located backend file.

## Tab proof

No `e2e/tests/*.spec.js` file exercises the Assessment or WHODAS tab, and `docs/qa/BROWSER_QA_RESULTS.md` has no browser-QA entry for this tab.

## Open tasks from the tracker

- "Assessment Review" (status: todo) — a documentation/sorting task for Ann, not a coding task.

## Commits since the last audit (2026-12-29)

None. `whodas-routes.js`, `backend/whodas/`, `assessments-routes.js` and `backend/assessments/` do not appear anywhere in the history since 2026-12-17.

## Disagreement

None. Tracker stage is `idea` (the floor), so it cannot overclaim against the evidence.

Feature: Interactive Assessments
Tracker stage: idea · Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (since last audit, 2026-12-17): no — 0 commits since then; develop unchanged
Created (any located code): yes — extensively

## Located files
- `backend/whodas-routes.js` (`/api/whodas/*`) — instrument metadata,
  templates, assessments CRUD, complete, void, amend, upload, document,
  score-preview.
- `backend/assessments-routes.js` (`/api/assessments/*`) — catalogue,
  client records, share prep (the framework layer; never duplicates WHODAS
  administration).
- Frontend: `frontend/current/whodas.js` renders the interactive WHODAS
  form/viewer; `frontend/current/assessment.js` is the catalogue/history
  UI that links into it.

## Guard check
`whodas-routes.js`: a feature-flag gate runs *before* auth —
`router.use('/api/whodas', (req,res,next)=>{ if
(!isWhodasAssessmentEnabled()) return res.status(404)...})` — then
`requireAuth`, then per-route `requireClinicalRead`/`requireClinicalWrite`
(admin role explicitly excluded, non-clinical), plus caseload scoping via
`router.param('clientId', caseloadParam)` restricting a therapist to her
own Splose caseload. `assessments-routes.js`: `requireAuth` then
`requireCatalogue`/`requireClinicalRead`/`requireClinicalWrite` per route;
the catalogue itself is deliberately not flag-gated, but WHODAS-specific
data is. No unguarded routes. No TODO/FIXME.

## The ENABLE_WHODAS_ASSESSMENT flag
Defined in `backend/feature-flags.js`: `process.env.
ENABLE_WHODAS_ASSESSMENT === 'true'`. Unlike most flags in that file, this
one **defaults OFF in every environment, including development** — the
code comment explains why: it fails closed everywhere so a forgotten
environment variable can never make WHO-copyrighted instrument content
reachable. `server.js` additionally forces it back to `'false'` at boot if
the WHODAS template/field-map integrity check fails, even if the
environment variable was set `true`. This is a deliberate licensing
safeguard, not a bug.

## Tests and results
Unit — ran tonight, **all pass** (shared batch with Inductions): 14 suites
including `assessment-catalogue.test.js`, `assessment-surface-
guards.test.js`, `whodas-external-completion.test.js`, `whodas-frontend-
guards.test.js`, `whodas-scoring.test.js`, `whodas-templates.test.js`,
`feature-flags.test.js` — 777 tests, 0 failures.

Integration — ran tonight, **all pass**: `assessments.itest.js`,
`whodas.itest.js` — 2 suites, 81 tests, 0 failures (CRITICAL-risk:
clinical assessment data).

No E2E spec and no entry in `docs/qa/BROWSER_QA_RESULTS.md` for a WHODAS
assessment walkthrough.

## Open tasks from tracker
- "Assessment Review" — todo, no further detail recorded.

## Commits in this window
None — 0 commits since the last audit (2026-12-17); develop hasn't moved.

## Disagreement
None — the tracker's own next_action (confirm the flag is on, run a WHODAS
assessment in a browser, log the result) is the accurate next step; the
code is ready for that walkthrough but it hasn't happened yet.

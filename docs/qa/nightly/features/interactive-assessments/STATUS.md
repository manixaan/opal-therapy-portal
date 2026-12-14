# Interactive Assessments

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed in change window: **no** — zero commits have landed on `develop`
since the 2026-12-13 audit (both at commit `5bcac10`). Repeat zero-commit
night; findings below are independently re-derived tonight, not copied
forward.
Created (any code located): **yes**
Matches 2026-12-13's label: **yes**, unchanged.

## Located files
- Routes: `backend/whodas-routes.js` (WHODAS 2.0, fully implemented), `backend/assessments-routes.js`
  (the catalogue that lists every assessment, implemented or not — code comments confirm
  WHODAS is "the second implemented instrument" and the catalogue is designed so adding
  a third needs no new route file)
- Frontend: `frontend/current/whodas.js`/`.css`, `frontend/current/assessment.js`/`.css` —
  no dedicated `============ ASSESSMENT TAB ============` banner; rendered conditionally
  inside the client workspace, gated server-side by `ENABLE_WHODAS_ASSESSMENT`
- Unit tests: `assessment-catalogue`, `whodas-external-completion`, `whodas-frontend-guards`,
  `whodas-scoring`, `whodas-templates`
- Integration tests: `assessments.itest.js`, `whodas.itest.js`
- Not located: any browser QA entry or E2E spec for the Assessment screen. The one
  `BROWSER_QA_RESULTS.md` mention of "Assessment" is a console-error table column
  header (re-checked tonight), unrelated to this feature.

## Guard check
`router.use('/api/whodas', requireAuth)` / `router.use('/api/assessments', requireAuth)`,
plus per-route `requireClinicalRead`/`requireClinicalWrite` (whodas) or
`requireCatalogue`/`requireClinicalRead`/`requireClinicalWrite` (assessments)
middleware on every route. No unguarded route found. `node --check` clean on
both route files. No TODO/FIXME in the located code.

## Tests and results
- Unit: 5 suites, **399/399 passed**
- Integration: 2 suites, **81/81 passed** (isolated `therapy_scheduler_audit_d_test`
  database, run alongside this feature's sibling tonight)

## Open tracker tasks
- `Assessment Review` — todo. This is a human review task (Ann sorting the catalogue
  into keep/remove and tracking down source material for the keepers), not a coding
  gap — it does not change the evidence label.

## Commits in window touching this subsystem
None. Zero commits have landed on `develop` since the last audit (5bcac10).

## Disagreement
No overclaiming — the tracker's own `claude_update` already correctly describes this
as WHODAS 2.0 fully built/tested with every other instrument honestly marked
not-yet-built. The remaining gap, unchanged tonight, is that nobody has opened the
Assessment screen in a browser.

## Verification note

Independently re-verified tonight (2026-12-14, Monday UTC): re-located both route
files, re-confirmed guards line by line, re-ran all unit and integration tests
myself from a clean checkout. Label is **unchanged** from 2026-12-13
(`tab-unproven`). Nothing in last night's STATUS.md looked stale.

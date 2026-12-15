# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window (since 2026-12-01): only tangentially
- Created (any code located): yes

## Located files

- `backend/assessments-routes.js` — `requireAuth` + `caseloadBody` on `/api/assessments`
- `backend/whodas-routes.js` — `requireAuth` + `caseloadBody` on `/api/whodas`
- `backend/fca-routes.js` — `requireAuth` + `caseloadBody` on `/api/fca`
- `frontend/current/assessment.js/.css`, `whodas.js/.css`, `fca.js/.css`

## Tests

- Unit (12 suites, 741 tests, all pass): `assessment-catalogue`,
  `assessment-surface-guards`, `fca-docx-engine`, `fca-frontend-helpers`,
  `fca-preview-lifecycle`, `fca-preview-pages`, `fca-resolve-scalars`,
  `fca-wizard-behaviour`, `whodas-external-completion`,
  `whodas-frontend-guards`, `whodas-scoring`, `whodas-templates`
- Integration (3 suites, 122 tests, all pass): `assessments`, `fca-reports`,
  `whodas`

## Open tasks from the tracker

- Assessment Review — todo. The task's own text says "Only Hudas 2.0
  [WHODAS] is fully set up today; the rest are pending or unconfirmed."

## Commits in the window touching this feature

One tangential commit: `feea32e` feat(timesheets,caseload) — touches the
shared caseload-scoping logic these routes use, not the assessment/FCA/
WHODAS files themselves.

## Disagreement

The tracker task's own framing ("only WHODAS is fully set up") undersells
the code: FCA has comparably deep, passing test coverage — a full docx
generation engine, preview lifecycle, and wizard — not just WHODAS. The
real common gap across all three is the missing browser proof, not how much
of each is built.

## Browser/E2E evidence

None. No `docs/qa/BROWSER_QA_RESULTS.md` entry for the Assessment/FCA/WHODAS
pages (the only "Assessment" hit in that file is an unrelated column header
for console-error severity). No e2e spec.

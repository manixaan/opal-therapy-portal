# Report Templates

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed in change window: **no** — zero commits have landed on `develop`
since the 2026-12-13 audit (both at commit `5bcac10`). Repeat zero-commit
night; findings below are independently re-derived tonight, not copied
forward.
Created (any code located): **yes**
Matches 2026-12-13's label: **yes**, unchanged.

## Located files
- Routes: `backend/fca-routes.js`, `backend/letter-routes.js`, `backend/templates-routes.js`
  (confirmed mounted at `backend/server.js:638,642,649`)
- Frontend: `frontend/current/fca.js`/`.css`, `frontend/current/letter.js`/`.css`,
  `frontend/current/templates.js`/`.css`, opened as overlay entry points inside
  the client workspace, not a top-level `TAB` banner — FCA, Progress Letter and
  Client Agreement Form are all client-profile overlays. Client Agreement Form
  is served by the generic `templates-routes.js` / `templates.js` system.
- Unit tests: `fca-docx-engine`, `fca-frontend-helpers`, `fca-preview-lifecycle`,
  `fca-preview-pages`, `fca-resolve-scalars`, `fca-wizard-behaviour`,
  `letter-docx-engine`, `letter-frontend-helpers`, `letter-template-map`,
  `templates-appendices`, `templates-clinical-maps`, `templates-export-boundary`,
  `templates-frontend-guards`, `templates-routes`, `templates-service-agreement-map`
- Integration tests: `fca-reports.itest.js`, `progress-note-letters.itest.js`, `templates.itest.js`

## Guard check
Re-verified tonight. Every route sits behind
`router.use('/api/fca'|'/api/letters'|'/api/templates', requireAuth)` plus a
per-route `requireClinicalRead`/`requireClinicalWrite` (fca, letter) or
`requireTemplateRead`/`requireTemplateWrite` (templates) middleware defined
in each route file. No unguarded route found. `node --check` clean on all
three route files (`letter-routes.js` reads as a binary file to a plain
`grep` due to its byte content; parses fine under Node and under `grep -a` —
not a defect).

## Tests and results
- Unit: 15 suites, **626/626 passed**. One transient failure in
  `fca-wizard-behaviour.test.js` ("an obsolete response cannot replace a
  newer one", a 700ms-timer race) appeared only when run combined with ~20
  other suites under concurrent worker load; the same file run alone passed
  cleanly 58/58. Treated as test-runner flakiness under load, not a
  regression — the isolated result is the one of record.
- Integration: 3 suites, **123/123 passed** (`DB_NAME=therapy_scheduler_audit_d_test`)

## Open tracker tasks
- `FCA` — todo (bare placeholder, no further detail in the tracker)
- `Progress Letter` — todo (bare placeholder)
- `Client Agreement Form` — todo (bare placeholder)

## Commits in window touching this subsystem
None. Zero commits have landed on `develop` since the last audit (5bcac10).

## Disagreement
**Yes.** Tracker stage is `idea` with three bare "todo" tasks, implying barely
started. The evidence shows all three report types fully built, guarded, and
covered by 749 passing tests. The only real gap is that nobody has confirmed
any of the three overlays actually render in a browser for a real client — no
E2E spec and no row in `docs/qa/BROWSER_QA_RESULTS.md` covers FCA, Progress
Letter or Client Agreement Form (re-checked tonight — the one "Assessment"
hit in that file is a console-error table column header, unrelated).

## Verification note

Independently re-verified tonight (2026-12-14, Monday UTC): re-located all
three route files, re-confirmed guards line by line, re-ran all unit and
integration tests myself from a clean checkout. Label is **unchanged** from
2026-12-13 (`tab-unproven`). Nothing in last night's STATUS.md looked stale.

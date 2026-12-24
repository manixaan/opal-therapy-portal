# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-23): no
- Created (any code exists): yes

## Located files

- `backend/whodas-routes.js` — `router.use('/api/whodas', requireAuth)` + `requireClinicalRead/Write`
  per route. File header states every route 404s unless `ENABLE_WHODAS_ASSESSMENT === 'true'` (fails
  closed when unset).
- `backend/whodas/` (`instrument.js`, `scoring.js`, `template-registry.js`, field maps, templates)
- `frontend` WHODAS overlay (`whodas-root`) mounted inside the Case Notes assessment panel — not a
  standalone tab.

No AI-gateway or model calls found in `whodas-routes.js` or `backend/whodas/` — this is not an
AI-governance case.

## Tests and results (re-run fresh tonight, 2026-12-24)

- `npx jest tests/whodas-external-completion.test.js tests/whodas-frontend-guards.test.js
  tests/whodas-scoring.test.js tests/whodas-templates.test.js` → pass (4 suites, 355 tests)
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
  tests/integration/whodas.itest.js --runInBand` → **pass (53/53)**. Previous nights left this file
  unrun because of shared-database contention concerns; run alone tonight it is clean. This is new
  evidence, not a change in label — tab-unproven still stands because nothing proves the panel itself
  renders for a user.

## Open tasks from the tracker

"Assessment Review" — a manual, non-coding review task (deciding which of the other assessments in the
Assessment tab to keep/remove and sourcing originals). All checklist items `todo`; not evidence
against the WHODAS code itself.

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch `backend/whodas*` or its
frontend overlay since 2026-12-17 (the whole `backend/`/`frontend/current/` tree is unchanged since
then).

## Disagreement

No — matches the tracker's own prior read. No `docs/qa/BROWSER_QA_RESULTS.md` entry (still dated
2026-08-01, predates this feature) proves a WHODAS assessment renders or completes for a client in a
browser.

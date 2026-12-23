# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-22): no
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

## Tests and results

- `npx jest tests/whodas-external-completion.test.js tests/whodas-frontend-guards.test.js
  tests/whodas-scoring.test.js tests/whodas-templates.test.js` → pass (4 suites, 355 tests)
- `tests/integration/whodas.itest.js` exists but was not run this pass (left for a dedicated,
  isolated run given the shared-database contention noted elsewhere in this audit).

## Open tasks from the tracker

"Assessment Review" — a manual, non-coding review task (deciding which of the other assessments in the
Assessment tab to keep/remove and sourcing originals). All checklist items `todo`; not evidence
against the WHODAS code itself.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

None. No commit since 2026-12-09 touches `backend/whodas*` or its frontend overlay.

## Disagreement

No — matches the tracker's own prior read. No `docs/qa/BROWSER_QA_RESULTS.md` entry proves a WHODAS
assessment renders or completes for a client in a browser.

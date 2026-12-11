# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no
- Created (any code located): yes, for all 3 named tasks — corrected below

## Located files

**FCA** (built):
- `backend/fca-routes.js` — guarded (`router.use('/api/fca', requireAuth)` plus
  per-route `requireClinicalRead`/`requireClinicalWrite`)
- `backend/fca/` — `client-search.js`, `data-layers.js`, `document-id.js`,
  `docx-engine.js`, `letter-blocks.js`, `letter-template-map.js`,
  `manifest.js`, `preview-pagination.js`, `resolve-scalars.js`,
  `template-map.js`, `templates/`
- `frontend/current/fca.js` (FCA report wizard overlay, rendered inside the
  Case Notes tab — there is no standalone "FCA" tab banner)

**Progress Letter** (built):
- `backend/letter-routes.js` — guarded the same way (`requireAuth` +
  `requireClinicalRead`/`requireClinicalWrite`)
- `frontend/current/letter.js` (progress-note letter wizard overlay, also
  inside the Case Notes tab)

**Client Agreement Form (corrected — this IS built, tonight's first pass was wrong):**
Tonight's first pass searched only `backend/service-agreement-routes.js`
and `backend/service-agreements/` (named in the top-level `CLAUDE.md` repo
map) and concluded nothing was built beyond static template files. That
map entry is stale: `backend/service-agreement-routes.js` does not exist.
The real implementation is a generic document-template capability:
- `backend/templates-routes.js`, mounted at `app.use('/', require('./templates-routes'))`
  in `server.js`, router-level `requireAuth` plus per-route
  `requireTemplateRead`/`requireTemplateWrite` (role-gated to
  `therapist`/`owner`, `read_only` for reads, and an organisation check)
- `backend/templates/catalogue.js` — registers `service_agreement` (Client
  Agreement Form) alongside `support_letter`, `progress_report`,
  `progress_note`, `fca`
- `backend/templates/service-agreement-map.js` — the clause/scalar map for it
- `frontend/current/templates.js` — the frontend consumer of `/api/templates`

## Guard check

All three routers (`fca-routes.js`, `letter-routes.js`, `templates-routes.js`)
apply `requireAuth` at the router level plus a clinical/template read-write
permission per route — correctly guarded, no finding.

## Tests

Unit (all pass):
- FCA/Letter: `tests/fca-docx-engine.test.js`, `tests/fca-frontend-helpers.test.js`,
  `tests/fca-preview-lifecycle.test.js`, `tests/fca-preview-pages.test.js`,
  `tests/fca-resolve-scalars.test.js`, `tests/fca-wizard-behaviour.test.js`,
  `tests/letter-docx-engine.test.js`, `tests/letter-frontend-helpers.test.js`,
  `tests/letter-template-map.test.js` — 9 suites, 416 tests, all passing.
- Client Agreement Form / generic templates (re-run tonight after the
  correction): `tests/templates-routes.test.js`,
  `tests/templates-service-agreement-map.test.js`,
  `tests/templates-clinical-maps.test.js`, `tests/templates-export-boundary.test.js`,
  `tests/templates-appendices.test.js`, `tests/templates-frontend-guards.test.js`,
  `tests/letter-template-map.test.js` — 7 suites, 235 tests, all passing.

Integration (all pass):
- `tests/integration/fca-reports.itest.js`,
  `tests/integration/progress-note-letters.itest.js` — 2 suites, 96 tests.
- `tests/integration/templates.itest.js` (re-run tonight) — 27 tests, all
  passing (`therapy_scheduler_audit_final_test`).

Total: 16 unit suites / 651 tests + 3 integration suites / 123 tests, all
passing.

## Recency

Zero commits since the last real audit (2026-12-10) — `origin/develop` has
not moved. Commit `feea32e` (narrowing client search across FCA/letters/
templates/WHODAS/assessments) is already inside that already-audited
history, not new tonight.

## Open tasks from the tracker

- "FCA" (todo), "Progress Letter" (todo), "Client Agreement Form" (todo) —
  no further explanation recorded for any of the three in the tracker.

## Disagreement

**Yes.** The tracker card is still `idea` stage with no strategy or
technical plan written, but all three named tasks are fully built,
correctly guarded, and heavily unit- and integration-tested (774 tests
across the three types). None has a dedicated tab banner or E2E spec/
`docs/qa/BROWSER_QA_RESULTS.md` entry — all three are overlays or API
surfaces, not a browser-proven screen — so the feature can't be called
fully `proven` yet even though the backend is solid for every task.

## Open question worth raising with the team

Client Agreement Form is now served by two parallel-looking systems:
the generic `backend/templates-routes.js` (`service_agreement` type,
tested, wired to a frontend) and a separate, unwired
`backend/service-agreements/templates/` folder of static `.docx`/`.pdf`
files with no route. Worth a 10-second confirmation of which one is the
intended path and whether the unwired folder should be removed — this
same ambiguity was flagged on 2026-12-08's audit and does not look
resolved yet.

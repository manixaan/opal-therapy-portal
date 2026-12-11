# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window (since 2026-11-27): yes
- Created (any code located): yes, for 2 of 3 named tasks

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

**Client Agreement Form** (not built):
- Only static template files exist:
  `backend/service-agreements/templates/service-agreement-v2.2.docx`,
  `service-agreement-fillable-v2.2.pdf`, `service-agreement-v1.0.1.docx`,
  `service-agreement-manual-v2.2.docx`. No `service-agreement-routes.js`
  exists (despite being named in the repo's top-level `CLAUDE.md` map), no
  route mounts it, and no frontend page serves it — the only reference to
  the folder is from an unrelated one-off script, `backend/discover-splose-api.js`.
  There is no `frontend/current/service-agreement-sign.html` either.

## Guard check

Both FCA and Letters routers apply `requireAuth` at the router level and a
clinical read/write permission per route — correctly guarded, no finding.

## Tests

Unit (all pass):
- `tests/fca-docx-engine.test.js`, `tests/fca-frontend-helpers.test.js`,
  `tests/fca-preview-lifecycle.test.js`, `tests/fca-preview-pages.test.js`,
  `tests/fca-resolve-scalars.test.js`, `tests/fca-wizard-behaviour.test.js`,
  `tests/letter-docx-engine.test.js`, `tests/letter-frontend-helpers.test.js`,
  `tests/letter-template-map.test.js` — 9 suites, 416 tests, all passing.

Integration (all pass):
- `tests/integration/fca-reports.itest.js`,
  `tests/integration/progress-note-letters.itest.js` — 2 suites, 96 tests,
  all passing (run against `therapy_scheduler_audit4_test`).

Client Agreement Form: no test exists, because there is no code.

## Recency

`git log --since="2026-11-27"` shows `backend/fca-routes.js`,
`backend/letter-routes.js`, and both integration test files were touched in
this window (commit `feea32e`, narrowing client search across "FCA, letters,
templates, WHODAS and assessments"). The feature is actively maintained.

## Open tasks from the tracker

- "FCA" (todo), "Progress Letter" (todo), "Client Agreement Form" (todo) —
  no further explanation recorded for any of the three in the tracker.

## Disagreement

**Yes — significant.** The tracker card is still `idea` stage with no
strategy or technical plan written, but two of its three named tasks (FCA,
Progress Letter) are fully built, correctly guarded, heavily unit- and
integration-tested, and actively maintained. Neither has a dedicated tab
banner — both are overlays launched from inside the Case Notes tab — and
neither has an E2E spec or a `docs/qa/BROWSER_QA_RESULTS.md` entry, so the
feature can't be called fully `proven` yet even though the backend is
solid. The third task, Client Agreement Form, matches the `idea` stage
honestly — it has no code at all despite template files sitting in the repo.

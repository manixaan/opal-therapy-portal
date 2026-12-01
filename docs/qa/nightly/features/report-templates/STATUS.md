# Report Templates

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **tab-unproven**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **no**
- Created (any located code): **yes**

## Located files

- **FCA**: `backend/fca-routes.js`, `backend/fca/` (not individually enumerated), frontend `fca.js`.
- **Progress Letter**: `backend/letter-routes.js`, frontend `letter.js`.
- **Client Agreement Form** (Service Agreement): no dedicated `service-agreement-routes.js` exists
  (unlike CLAUDE.md's repo-map entry) — it is served through the general
  `backend/templates-routes.js` (`/api/templates/*`, including
  `.../documents/:id/export.docx` and `.../export.pdf`), backed by
  `backend/templates/service-agreement-map.js` and the real master documents under
  `backend/service-agreements/templates/`.

## Guard check

`fca-routes.js:161` — `router.use('/api/fca', requireAuth)`. `letter-routes.js:145` —
`router.use('/api/letters', requireAuth)`. `templates-routes.js:113` —
`router.use('/api/templates', requireAuth)`, plus every individual route also carries
`requireTemplateRead` or `requireTemplateWrite`. No unguarded route found.

## Tests and results (re-run tonight by the orchestrating session itself, in isolation)

Unit: `tests/fca-docx-engine.test.js`, `tests/fca-frontend-helpers.test.js`,
`tests/fca-preview-lifecycle.test.js`, `tests/fca-preview-pages.test.js`,
`tests/fca-resolve-scalars.test.js`, `tests/fca-wizard-behaviour.test.js`,
`tests/letter-docx-engine.test.js`, `tests/letter-frontend-helpers.test.js`,
`tests/letter-template-map.test.js`, `tests/templates-service-agreement-map.test.js`,
`tests/templates-appendices.test.js`, `tests/templates-clinical-maps.test.js`,
`tests/templates-export-boundary.test.js`, `tests/templates-frontend-guards.test.js`,
`tests/templates-routes.test.js`, `tests/onboarding-offer-template.test.js`,
`tests/interview-templates.test.js` — **17 suites, 695/695 passed.** (An earlier draft of this
file claimed 713 — not reproduced on this session's own isolated re-run; 695 is the verified
number.)

Integration: `fca-reports.itest.js`, `progress-note-letters.itest.js`, `templates.itest.js` —
**3 suites, 123/123 passed** (confirmed twice: once inside the 59-file batch, once in an
isolated re-run of just these three). `node --check` clean; no TODO/FIXME found.

E2E/browser: **none.** No `e2e/tests/*.spec.js` and no row in `docs/qa/BROWSER_QA_RESULTS.md`
mentions FCA, the progress letter, or export.docx/export.pdf — nobody has hand-checked an actual
downloaded file from any of the three flows.

## Open tasks from the tracker

- **FCA** (todo), **Progress Letter** (todo), **Client Agreement Form** (todo) — no explanation
  text recorded for any of the three.

## Commits in the window that touched it

None.

## Disagreement

None — the tracker's own `idea` stage matches "nobody has downloaded a real file yet," which is
exactly the gap. Worth noting for whoever owns this: the tracker's "Client Agreement Form" maps to
code under the generic `/api/templates/*` surface, not a dedicated service-agreement router as
CLAUDE.md's repo map currently describes — that map entry may be stale.

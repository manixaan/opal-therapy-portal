# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- FCA: backend/fca-routes.js (12 endpoints) + backend/fca/ (client-search, data-layers, docx-engine, letter-blocks, template-map, preview-pagination, resolve-scalars, manifest, templates/)
- Progress Letter: backend/letter-routes.js (9 endpoints)
- Client Agreement Form: backend/templates-routes.js (13 endpoints) + backend/templates/service-agreement-map.js (NDIS Service Agreement v2.2) — no file literally named "Client Agreement Form"; this is the closest match.
- Frontend: fca.js, letter.js, templates.js — mounted globally into client-profile panels/modals, not a standalone top-level tab.

## Guard check
All three guarded: router-level requireAuth + requireClinicalRead/requireClinicalWrite (or requireTemplateRead/Write) — clinical roles + read_only for read, clinical roles only for write.

## Tests and results
- Unit: 20 suites covering fca-docx-engine, fca-frontend-helpers, fca-preview-lifecycle, fca-preview-pages, fca-resolve-scalars, fca-wizard-behaviour, letter-docx-engine, letter-frontend-helpers, letter-template-map, templates-appendices, templates-clinical-maps, templates-export-boundary, templates-frontend-guards, templates-routes, templates-service-agreement-map, plus assessment/whodas files shared with Interactive Assessments -> 1025 tests, all PASS.
- Integration (located, not run tonight): fca-reports.itest.js, progress-note-letters.itest.js, templates.itest.js.

## Browser / E2E evidence
No match for "FCA", "Letter", "Templates", "Service Agreement" or "Client Agreement" anywhere in docs/qa/BROWSER_QA_RESULTS.md. No e2e spec covers any of the three.

## TODO/FIXME found
None found.

## Open tasks (from tracker)
- FCA — todo
- Progress Letter — todo
- Client Agreement Form — todo

## Commits in the change window touching this feature
(none)

## Disagreement with tracker
Yes — tracker stage "idea" badly understates a fully-built, extensively unit-tested document-generation pipeline for all three documents. The real gap is a human hand-check of a downloaded file, not more code.

_Last updated by nightly audit: 2026-11-30_

# Report Templates

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last audit (2026-12-26): no — the FCA/templates refactor below landed on/before 2026-12-16-17, well before the last audit, and every audit since then has already covered it
Created (any located code at all): yes

## Located files
- Routes: `backend/fca-routes.js`, `backend/letter-routes.js`, `backend/templates-routes.js` (all mounted in `backend/server.js`).
- Composition engine: `backend/fca/` (docx-engine, heading-outline, resolve-scalars, template-map, letter-blocks, preview-pagination + `fca/templates/fca-v1.docx`, `progress-report-v1.docx`); `backend/templates/` (catalogue, compose, document-model, export-boundary, pdf-export, progress-report-map, service-agreement-map, appendices). Client Agreement Form generation is a `templates-routes.js` catalogue entry (`id: 'service_agreement'`) via `templates/service-agreement-map.js` — there is no standalone `service-agreement-routes.js`.
- Frontend: `frontend/current/fca.js/.css`, `letter.js/.css`, `templates.js/.css` — reached from the Resource Hub, not top-level tabs.

## Guard check
Pass. All three route files: `requireAuth` then per-route `requireClinicalRead`/`requireClinicalWrite` (fca/letter) or `requireTemplateRead`/`requireTemplateWrite` (templates) — an inline-role pattern rather than the `requirePermission()` registry pattern `.claude/rules/backend-api.md` recommends for new permissions. Not a defect, a convention deviation worth normalizing later.

## Tests and results (re-run fresh tonight)
- 16 unit suites, all passed, re-run as one invocation tonight: `fca-docx-engine`, `fca-frontend-helpers`, `fca-heading-outline`, `fca-preview-lifecycle`, `fca-preview-pages`, `fca-resolve-scalars`, `fca-wizard-behaviour`, `letter-docx-engine`, `letter-frontend-helpers`, `letter-template-map`, `templates-appendices`, `templates-clinical-maps`, `templates-export-boundary`, `templates-frontend-guards`, `templates-routes`, `templates-service-agreement-map` — **644 tests, 0 failed** (identical total to prior nights).
- Integration (`fca-reports.itest.js`, `templates.itest.js`): part of tonight's full `npm run test:integration` weekly run rather than separate per-file invocations — see Technical detail.

## Open tracker tasks
- FCA — todo
- Progress Letter — todo
- Client Agreement Form — todo

## Commits in the window
None since the last audit (2026-12-26); none since 2026-12-17. (The FCA/templates refactor — `feat(fca): drop Primary Disability and Other Conditions...`, `feat(fca): Referral Information is one written paragraph`, `feat(fca): Assessment synthesis is written text`, `feat(fca): Professional Declaration ends at its signature table`, `fix(fca): callout text clears its left line`, `fix(templates): rebuild the Progress Report master`, `feat(templates): the FCA outline lists every subheading and drives the preview live`, `fix(templates): contents page keeps its dotted leaders` — all landed 2026-12-16/17, well before the real last audit, and all affected tests still pass tonight.)

## Disagreement with tracker
None formally. This is the most mature of the audited features by test volume — far beyond its "idea" label. The only real gap is that nothing in `e2e/tests/` or `docs/qa/BROWSER_QA_RESULTS.md` exercises generating an FCA report, Progress Letter or Client Agreement Form for a real client in a browser — exactly what the tracker's own next_action asks for, unchanged from prior nights.

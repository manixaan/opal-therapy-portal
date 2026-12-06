# Report Templates

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-06 by re-reading the guards and re-running the tests fresh against commit `9e4a09b` — unchanged from the 2026-12-05 audit)
- Addressed this window (real window: `2d81cc7..9e4a09b`, 17 commits since the 2026-12-05 audit): **no**
- Created (any located code): **yes**

## Located

- FCA: `backend/fca-routes.js` (`router.use('/api/fca', requireAuth)` + `caseloadBody`; per-route `requireClinicalRead`/`requireClinicalWrite`) + `backend/fca/`.
- Progress Letter: `backend/letter-routes.js` (same guard pattern); also reachable as "Progress Report"/"Support Letter" templates via `backend/templates/progress-report-map.js`, `support-letter-map.js`.
- Client Agreement Form: `backend/templates-routes.js` (`router.use('/api/templates', requireAuth)` + `caseloadBody`; local `requireTemplateRead`/`requireTemplateWrite` restricted to `CLINICAL_ROLES = {therapist, owner}` + `read_only` for read — admin deliberately excluded, matching the FCA/Letters pattern), using `backend/templates/service-agreement-map.js` and `backend/service-agreements/templates/*`.
- Frontend: `frontend/current/fca.js`, `frontend/current/templates.js`.

## Tests

- Unit (15 files — fca-docx-engine, fca-frontend-helpers, fca-preview-lifecycle, fca-preview-pages, fca-resolve-scalars, fca-wizard-behaviour, letter-docx-engine, letter-frontend-helpers, letter-template-map, templates-appendices, templates-clinical-maps, templates-export-boundary, templates-frontend-guards, templates-routes, templates-service-agreement-map): **625/626 pass** in the full batch; one flaky failure in `fca-wizard-behaviour.test.js` (a debounce-timing assertion) under heavy concurrent sandbox load, confirmed clean (58/58) on an isolated re-run — a sandbox-load flake, not a defect.
- Integration (`DB_NAME=therapy_scheduler_audit`): `fca-reports.itest.js`, `progress-note-letters.itest.js`, `templates.itest.js` — **123/123 pass**, independently confirmed twice tonight (once via the research pass, once via a direct re-run against a separate isolated database). **Correction to the record**: the 2026-12-05 brief reported this same three-file combination as "204/204 pass" — that figure does not reproduce tonight and, since nothing in `2d81cc7..9e4a09b` touches any of these files, could not have changed either; 123 is treated as the correct count and 204 as a documentation error in that prior night's audit, not a regression.
- `node --check` on `fca-routes.js`, `letter-routes.js`, `templates-routes.js` and their support modules: all clean.

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks, FCA/Progress Letter/Client Agreement Form, are `todo`)

## Commits in this window touching it

None. The 17 commits since the 2026-12-05 audit are all invoicing/billing/calendar-UI work unrelated to this feature.

## Reason

FCA, the Progress Letter and the Client Agreement Form are all built, correctly access-controlled (admin is excluded from this clinical data, re-confirmed tonight) and fully tested, but none of the three has ever been through a browser or automated check of its own tab.

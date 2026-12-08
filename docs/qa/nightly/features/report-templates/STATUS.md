# Report Templates

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-08 by re-reading the guards and re-running the full test set fresh against commit `dbcedb8` — exact same 626/123 counts as 2026-12-07 [416+210 unit, 96+27 integration]; unchanged since 2026-12-05)
- Addressed this window (real window: `df80f88..dbcedb8`, 2 commits since the 2026-12-07 audit): **no**
- Created (any located code): **yes**

## Located

- FCA: `backend/fca-routes.js` (`router.use('/api/fca', requireAuth)` + `caseloadBody`; per-route `requireClinicalRead`/`requireClinicalWrite`) + `backend/fca/`.
- Progress Letter: `backend/letter-routes.js` (same guard pattern); also reachable as "Progress Report"/"Support Letter" templates via `backend/templates/progress-report-map.js`, `support-letter-map.js`.
- Client Agreement Form: `backend/templates-routes.js` (`router.use('/api/templates', requireAuth)` + `caseloadBody`; local `requireTemplateRead`/`requireTemplateWrite` restricted to `CLINICAL_ROLES = {therapist, owner}` + `read_only` for read — admin deliberately excluded, matching the FCA/Letters pattern), using `backend/templates/service-agreement-map.js` and `backend/service-agreements/templates/*`.
- Frontend: `frontend/current/fca.js`, `frontend/current/templates.js`.

## Tests

- Unit (15 files — fca-docx-engine, fca-frontend-helpers, fca-preview-lifecycle, fca-preview-pages, fca-resolve-scalars, fca-wizard-behaviour, letter-docx-engine, letter-frontend-helpers, letter-template-map, templates-appendices, templates-clinical-maps, templates-export-boundary, templates-frontend-guards, templates-routes, templates-service-agreement-map): **626/626 pass** tonight, run cleanly in one pass — no flake this time (`fca-wizard-behaviour.test.js`'s debounce-timing assertion, flaky under load on 2026-12-06, passed on the first run tonight).
- Integration (`DB_NAME=therapy_scheduler_audit`): `fca-reports.itest.js`, `progress-note-letters.itest.js`, `templates.itest.js` — **123/123 pass**, consistent with the 2026-12-06 correction (123, not the 2026-12-05 brief's erroneous 204).
- `node --check` on `fca-routes.js`, `letter-routes.js`, `templates-routes.js` and their support modules: all clean.

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks, FCA/Progress Letter/Client Agreement Form, are `todo`)

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work unrelated to this feature.

## Reason

FCA, the Progress Letter and the Client Agreement Form are all built, correctly access-controlled (admin is excluded from this clinical data, re-confirmed tonight) and fully tested, but none of the three has ever been through a browser or automated check of its own tab.

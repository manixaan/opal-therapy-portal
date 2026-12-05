# Report Templates

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- FCA: backend/fca-routes.js — /api/fca/* (requireAuth + caseloadBody)
- Progress Letter: backend/letter-routes.js — /api/letters/* (requireAuth + caseloadBody)
- Client Agreement Form: backend/templates-routes.js — /api/templates/* (requireAuth + caseloadBody), using backend/templates/service-agreement-map.js and backend/service-agreements/templates/* document assets

## Tests

- Unit: fca-docx-engine, fca-frontend-helpers, fca-preview-lifecycle, fca-preview-pages, fca-resolve-scalars, fca-wizard-behaviour, letter-docx-engine, letter-frontend-helpers, letter-template-map, templates-appendices, templates-clinical-maps, templates-export-boundary, templates-frontend-guards, templates-routes, templates-service-agreement-map — all pass
- Integration: tests/integration/fca-reports.itest.js, progress-note-letters.itest.js, templates.itest.js — 204/204 pass combined

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

FCA, the Progress Letter and the Client Agreement Form are all built, correctly access-controlled (admin is excluded from this clinical data, re-confirmed tonight by re-checking the guards and re-running the tests) and fully tested, but none of the three has ever been through a browser or automated check of its own tab.

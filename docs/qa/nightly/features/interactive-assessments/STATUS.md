# Interactive Assessments

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- backend/assessments-routes.js — /api/assessments/* (requireAuth + caseloadBody); admin role is deliberately limited to catalogue-only, documented inline as 'a non-clinical scheduling role'
- backend/whodas-routes.js — /api/whodas/* (requireAuth + caseloadBody); WHODAS 2.0 is the only fully configured assessment today, matching the tracker's own notes
- Frontend: Assessment tab (search for WHODAS/assessment in mockup_v3.html)

## Tests

- Unit: assessment-catalogue.test.js, assessment-surface-guards.test.js, whodas-external-completion.test.js, whodas-frontend-guards.test.js, whodas-scoring.test.js, whodas-templates.test.js (plus the shared fca-*.test.js files, which this feature partly shares with Report Templates) — all pass
- Integration: tests/integration/assessments.itest.js, whodas.itest.js — 122 combined with fca-reports.itest.js, all pass (0 failures across the batch)

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

Built, correctly access-controlled (admin is excluded from this clinical data by design, re-confirmed tonight by re-reading the guard and re-running the tests), and fully tested — but the Assessment tab itself has never been through a browser or automated check (no E2E spec, no browser QA entry).

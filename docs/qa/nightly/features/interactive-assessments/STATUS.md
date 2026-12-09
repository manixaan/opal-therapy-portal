# Interactive Assessments

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-08 by re-reading the guards and re-running the full test set fresh against commit `dbcedb8` — exact same 484/81 counts as 2026-12-07; unchanged since 2026-12-05)
- Addressed this window (real window: `df80f88..dbcedb8`, 2 commits since the 2026-12-07 audit): **no**
- Created (any located code): **yes**

## Located

- `backend/assessments-routes.js` — `router.use('/api/assessments', requireAuth)` + `caseloadBody`; per-route `requireClinicalRead`/`requireClinicalWrite` (admin excluded).
- `backend/whodas-routes.js` + `backend/whodas/` — a licensing/feature-flag gate sits ahead of everything (returns 404, not 403, when WHODAS is disabled, so a disabled deployment advertises nothing), then `requireAuth` + `caseloadBody`, then per-route `requireClinicalRead`/`requireClinicalWrite`. WHODAS 2.0 is the only fully configured assessment today, matching the tracker's own notes.
- Frontend: `frontend/current/assessment.js`, `frontend/current/whodas.js`.

## Tests

- Unit (6 files — assessment-catalogue, assessment-surface-guards, whodas-external-completion, whodas-frontend-guards, whodas-scoring, whodas-templates): **484/484 pass**.
- Integration (`DB_NAME=therapy_scheduler_audit`): `assessments.itest.js`, `whodas.itest.js` — **81/81 pass**.
- `node --check` on `assessments-routes.js`, `whodas-routes.js` and support modules: all clean.

## Open tasks from the tracker

The single task "Assessment Review" is `todo`, but its own notes are explicitly a human-curation task ("there are heaps and heaps of other assessments that are pending or to be confirmed... it is Anne's job to analyze and understand which ones to remove") — not a code-build gap, so it does not itself lower the evidence label below what the code and tests show.

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work unrelated to this feature.

## Reason

Built, correctly access-controlled (admin is excluded from this clinical data by design, re-confirmed tonight), and fully tested — but the Assessment tab itself has never been through a browser or automated check (no E2E spec, no browser QA entry).

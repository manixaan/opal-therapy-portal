# Clinical resources

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **proven** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- backend/resources-routes.js, resource-hub-r2-routes.js, resource-library-routes.js, instrument-register-routes.js, resource-ingestion-routes.js — all requireAuth-guarded, several with an additional write-block layer documented inline
- Frontend: RESOURCES TAB / Resource Hub R1 (mockup_v3.html:5529), frontend/current/resourcehub.js
- e2e/tests/portal.spec.js — 'Resource Hub shows approved starter content, no authoring, no public URLs'

## Tests

- Unit: 12 resource-*.test.js files — 398 pass, 12 skipped, 0 fail
- Integration: 7 files (resource-file-upload/hub-r2/hub-v1/ingestion/library-sharepoint/library/resources.itest.js) — 168/168 pass

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

Built, correctly access-controlled, and covered by a large passing test suite, with a live E2E spec (e2e/tests/portal.spec.js) exercising the Resource Hub tab itself. Evidence reaches proven.

## Disagreement

Tracker stage is 'idea' while the evidence is proven — the tracker understates this one; worth moving its stage forward so it isn't lost among genuinely unstarted ideas.

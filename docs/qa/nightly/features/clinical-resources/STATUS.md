PROVEN

# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **no** — the Resource
  Hub subsystem was not touched by name; no regression risk flagged.
- Created: yes.

## Located files
- `backend/resource-hub-r2-routes.js` (+ `backend/resource-*.js` family: ingestion,
  governance, privacy scan, file delivery).
- Frontend: `frontend/current/resourcehub.js`/`.css`, `RESOURCES TAB (Resource Hub R1)` in `mockup_v3.html`.
- Tests: `backend/tests/resource-*.test.js` (12), `backend/tests/integration/resource-hub-r2.itest.js`, `resource-ingestion.itest.js`.

## Guard check
- `resource-hub-r2-routes.js:254` — `router.use('/api/rh2', requireAuth, ...)`. Header comment: "global write block is already enforced inside requireAuth." No unguarded route.

## Tests and results (re-run tonight by the orchestrating session itself, in isolation)
- Unit: 12 suites, **398/410 pass, 12 skipped, 0 failed** (reason for the skips not surfaced by
  the default Jest reporter; flagged as an open question in the daily brief, not a failure). An
  earlier draft of this file claimed 256/268 — not reproduced; 398/410 is the verified number.
- Integration: `resource-file-upload.itest.js`, `resource-hub-r2.itest.js`, `resource-hub-v1.itest.js`,
  `resource-ingestion.itest.js`, `resource-library-sharepoint.itest.js`, `resource-library.itest.js`,
  `resources.itest.js`, `content-seed.itest.js` — all pass (part of this session's own
  59-file/965-test, 0-failed batch).
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` row G — "Therapist sees 16 approved starter
  resources across 14 folders; no non-official external URLs; folder-create 403 — 4/4."
- E2E: `e2e/tests/portal.spec.js` includes "Resource Hub shows approved starter content, no authoring, no public URLs."

## Open tasks from the tracker
None recorded.

## Disagreement
None — the evidence matches a `proven` label that the tracker's `idea` stage understates.

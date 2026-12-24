# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-23): no
- Created (any code exists): yes

## Located files

- `backend/resource-library-routes.js` — upload-with-privacy-override at line 1137
  (`POST /api/rh2/library/folders/:id/upload`), replace-with-override at line 1290
  (`POST /api/rh2/library/resources/:id/replace`).
- `backend/resource-file-intake.js` — privacy scan / `canOverride` logic.
- `backend/tests/integration/resource-library-sharepoint.itest.js` — describe block "a privacy
  refusal: the checklist, and 'upload anyway' for bare patterns only" (lines 677–754).

## Guard

`router.use('/api/rh2/library', requireAuth, ...)` (line 71) plus `requireRole('owner','admin')`
(`requireManager`, line 50) on both the upload and replace routes. Re-checked tonight — unchanged.

## Tests and results (re-run fresh tonight, 2026-12-24)

`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
tests/integration/resource-library-sharepoint.itest.js --runInBand -t "privacy refusal" --forceExit`
→ 6 passed, 0 failed, 30 skipped by the name filter (name-filtered to this feature's block).

Running the whole file unfiltered still shows failures in unrelated SharePoint-live-sync describe
blocks (no real SharePoint connection in this sandbox) — not run again tonight since isolating by
name already confirms the privacy-override tests themselves pass cleanly.

## Open tasks from the tracker

None recorded.

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch `backend/` or
`frontend/current/` since 2026-12-17 — the same commit every audit since then has read. No commit in
that span touches `resource-library-routes.js` or `resource-file-intake.js`.

## Disagreement

No — matches the tracker's own prior read. `docs/qa/BROWSER_QA_RESULTS.md` has a Resource Hub entry
("G — Resource Hub", 4/4 pass) but it covers starter-resource visibility and folder-create permission
only, not the privacy-override upload/acknowledge flow — no relevant entry for the override itself.

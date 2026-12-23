# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-22): no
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
(`requireManager`, line 50) on both the upload and replace routes.

## Tests and results

`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
tests/integration/resource-library-sharepoint.itest.js --runInBand -t "privacy refusal" --forceExit`
→ 6 passed, 0 failed (name-filtered to this feature's block).

Running the whole file unfiltered shows 18 failed/18 passed out of 36 — those failures are in
unrelated SharePoint-live-sync describe blocks (e.g. folder-create against a real SharePoint
connection, which doesn't exist in this sandbox). Isolating by name confirms the privacy-override
tests themselves all pass; don't be alarmed by a whole-file run showing failures here.

## Open tasks from the tracker

None recorded.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

None. No commit since 2026-12-09 touches `resource-library-routes.js`, `resource-file-intake.js`, or
this test file.

## Disagreement

No — matches the tracker's own prior read. `docs/qa/BROWSER_QA_RESULTS.md` has a Resource Hub entry
("G — Resource Hub", 4/4 pass) but it covers starter-resource visibility and folder-create permission
only, not the privacy-override upload/acknowledge flow — no relevant entry for the override itself.

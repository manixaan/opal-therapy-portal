# Clinical resources

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **proven** (re-confirmed 2026-12-08 — `resources.itest.js` re-run twice tonight in full isolation, 2/2 pass both times, and the malformed-id path at `resources-routes.js:162` re-read directly and confirmed correct (`isUuid` check returns 404 before any query); unchanged since 2026-12-05)
- Addressed this window (real window: `df80f88..dbcedb8`, 2 commits since the 2026-12-07 audit): **no**
- Created (any located code): **yes**

## Located

- `backend/resources-routes.js` (`/api/resources`), `resource-hub-r2-routes.js` (`/api/rh2/*`), `resource-library-routes.js` (`/api/rh2/library/*`), `instrument-register-routes.js` (`/api/rh2/instruments*`, admin source-review), `resource-ingestion-routes.js` (`/api/rh2/admin/ingestion/*`) — every one guarded by `requireAuth`, with admin/ingestion endpoints additionally checked inline (`requireAdmin`) and `instrument-register-routes.js` layering role-tiered governance (`tiersForRole`, `canReadTier`, `canPerformTransition`, `canSetClinicalStatus`, `requireReviewer`). No unguarded endpoint.
- Frontend: Resource Hub (`frontend/current/resourcehub.js`); tab section `id="view-resources"` at `mockup_v3.html:5627`.
- `e2e/tests/portal.spec.js:116-124` — "Resource Hub shows approved starter content, no authoring, no public URLs."

## Tests

- Unit (12 files — resource-file-delivery, resource-file-quality, resource-governance, resource-hub-badge-guards, resource-hub-final, resource-ingestion, resource-library-frontend-guards, resource-library-rules, resource-privacy-reasons, resource-privacy-scan, resource-seed-guards, resource-source-scan): **398 pass, 12 skipped, 0 fail**.
- Integration (`DB_NAME=therapy_scheduler_audit`, 7 files — resource-hub-r2, resource-file-upload, resource-hub-v1, resource-ingestion, resource-library-sharepoint, resource-library, resources): **168/168 pass**. (A handful of `WARN resource-file-intake: deferred preview generation failed … foreign key constraint` lines appear in the log during this run — these are an existing, non-fatal async-preview edge case the tests already tolerate; all 168 assertions still pass.)
- `node --check` on all 5 route files: clean. No TODO/FIXME.

## Open tasks from the tracker

None recorded (`tasks: []`). The prior write-back's own `next_action` ("consider moving this card's stage off 'idea'") is tracker housekeeping, not a code or product gap — it does not change the evidence label.

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work unrelated to this feature.

## Reason

Built, correctly access-controlled, and covered by a large passing test suite (398 unit + 168 integration), with a live E2E spec exercising the Resource Hub tab itself. Evidence reaches proven.

## Disagreement

Tracker stage is `idea` while the evidence is proven — the tracker understates this one; worth moving its stage forward so it isn't lost among genuinely unstarted ideas.

## Note (new tonight, not a code defect)

The `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->` banner at `mockup_v3.html:5520` is still stale/misplaced (unchanged since 2026-12-04) — the section immediately after it (`id="view-purchases"`, Purchasing queue) is unrelated. The real Resources tab (`id="view-resources"`) is at line 5627 with no banner of its own, which breaks the repo's own "grep the TAB banners to navigate" convention (`.claude/rules/frontend.md`). Worth a small frontend fix to relabel/move the banner — not reflected in the evidence label above.

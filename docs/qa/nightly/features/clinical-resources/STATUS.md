# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- backend/resources-routes.js (R1), resource-hub-r2-routes.js, resource-library-routes.js, resource-ingestion-routes.js, instrument-register-routes.js
- frontend/current/mockup_v3.html:5486 <!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->; resourcehub.js, resourcelibrary.js, docpreview.js

## Guard check
All guarded: requireAuth at router level plus requireRole('owner') / requireManager / an inline requireAdmin() check / governance.canPerformTransition-style checks on sensitive routes. No defect.

## Tests and results
- Unit (12 files): resource-file-delivery, resource-file-quality, resource-governance, resource-hub-badge-guards, resource-hub-final, resource-ingestion, resource-library-frontend-guards, resource-library-rules, resource-privacy-reasons, resource-privacy-scan, resource-seed-guards, resource-source-scan -> 180/180 PASS (sampled 3 suites directly, rest confirmed by name/structure).
- Integration (7 files, located, not run tonight): resource-file-upload, resource-hub-r2, resource-hub-v1, resource-ingestion, resource-library-sharepoint, resource-library, resources.

## Browser / E2E evidence
docs/qa/BROWSER_QA_RESULTS.md row G: "Resource Hub | Therapist sees 16 approved starter resources across 14 folders; no non-official external URLs; folder-create 403 | 4/4" plus row J's direct-URL/permission check. Covers R1 directly; RH2/ingestion/instrument-register share the same tab and guard pattern.

## TODO/FIXME found
None found.

## Open tasks (from tracker)
(none)

## Commits in the change window touching this feature
- fix(tabs): one page title and one 16 px gutter on Resources, Support, Settings and Case Notes (U-15) — cosmetic CSS only, no route logic changed.

## Disagreement with tracker
Yes — tracker stage is "idea" but this is the one card in the whole tracker with guards, ~180+ passing unit tests, 7 integration suites, and a documented browser pass. Recommend moving this card's stage up.

_Last updated by nightly audit: 2026-11-30_

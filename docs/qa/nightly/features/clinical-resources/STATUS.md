# Clinical resources

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **proven**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: (no tracker task)
- Classification: **proven** — Code is located, correctly guarded, covered by a large passing unit and integration suite, has an E2E spec, and has a recorded, still-fresh browser QA pass.
- Located files:
  - backend/resources-routes.js (R1)
  - backend/resource-hub-r2-routes.js
  - backend/resource-library-routes.js
  - backend/resource-ingestion-routes.js
  - frontend/current/resourcehub.js, resourcelibrary.js
  - 'RESOURCES TAB (Resource Hub R1)' in mockup_v3.html
- Guard check: requireAuth on all routes; writes role-gated (requireRole('owner') / inline canAuthor / isOwner). Correctly guarded.
- Tests:
  - unit — 19 suites: 669 passed / 12 skipped / 681 total
  - integration — 7 files (resources, resource-hub-r2, resource-hub-v1, resource-ingestion, resource-library, resource-library-sharepoint, resource-file-upload): 234/234 pass combined with the Inductions run below (isolated database)
  - e2e/tests/portal.spec.js: 'Resource Hub shows approved starter content...' exists
  - docs/qa/BROWSER_QA_RESULTS.md §G (2026-08-01): 4/4 passed, and still fresh — no commits since the last audit touched any located file
- Recency: No commits since the last audit.
- **Disagreement with the tracker:** The tracker stage ('idea') materially understates this feature's real, proven state.

## Tracker tasks and status
- (no tasks recorded in the tracker)

## Decisions recorded in the tracker
- (none recorded)


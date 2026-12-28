# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any located code): yes
- Addressed since the last audit (2026-12-27): no — zero commits touch this subsystem since 2026-12-17

## Located files
- `backend/resources-routes.js` — Resource Hub R1 (basic resources list).
- `backend/resource-hub-r2-routes.js`, `backend/resource-library-routes.js` — Resource Hub R2 / Library, including the **privacy-refusal override** the tracker's `next_action` points at (`acknowledgedOf(req)` → `privacyAcknowledged`, `stored.privacyOverride`, audited as `resource_library.upload_privacy_overridden`). Upload/replace/folder endpoints are guarded by `requireManager` (`requireRole('owner','admin')`); recycle-bin purge/empty are `requireOwnerOnly`.
- `backend/resource-ingestion-routes.js` — ingestion register.
- `frontend/current/resourcehub.js` — tab JS; tab banner `RESOURCES TAB (Resource Hub R1)` in `mockup_v3.html` (~line 5529).

## Guard check
No unguarded endpoint found. `router.use('/api/rh2/library', requireAuth, ...)` plus `requireManager`/`requireOwnerOnly` on the relevant writes.

## Tests run
| Suite | Command | Result |
|---|---|---|
| Unit | `npx jest tests/resource-file-delivery.test.js tests/resource-file-quality.test.js tests/resource-governance.test.js tests/resource-hub-badge-guards.test.js tests/resource-hub-final.test.js tests/resource-ingestion.test.js tests/resource-library-frontend-guards.test.js tests/resource-library-rules.test.js tests/resource-privacy-reasons.test.js tests/resource-privacy-scan.test.js tests/resource-seed-guards.test.js tests/resource-source-scan.test.js` | ✅ 12 suites / 398 passed, 12 skipped, 410 total |
| Integration | `DB_NAME=therapy_scheduler_audita DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/resource-file-upload.itest.js tests/integration/resource-hub-r2.itest.js tests/integration/resource-hub-v1.itest.js tests/integration/resource-ingestion.itest.js tests/integration/resource-library-sharepoint.itest.js tests/integration/resource-library.itest.js tests/integration/resources.itest.js --runInBand` | ✅ 7 suites / 168 tests passed |

The privacy-refusal override itself is covered by `tests/integration/resource-library-sharepoint.itest.js` ("a privacy refusal: the checklist, and 'upload anyway' for bare patterns only") and `tests/resource-library-frontend-guards.test.js` ("shows a privacy refusal as a tickable checklist...") — both pass.

## Open tracker tasks
None recorded for this feature.

## Commits since 2026-12-17 (none since the last audit on 2026-12-27)
None touched `resource-library-routes.js`, `resource-hub-r2-routes.js`, `resources-routes.js` or `resourcehub.js`.

## Disagreement note
`docs/qa/BROWSER_QA_RESULTS.md` has a passing row ("G — Resource Hub", ✅ 4/4, dated 2026-08-01), but it only exercises the plain R1 resources list (16 approved starter resources, folder-create 403) — it predates `resource-library-sharepoint.itest.js`, which was added 2026-10-22. There is **no browser/E2E evidence of the privacy-refusal override itself**, which is exactly what the tracker's own `next_action` asks for. The code and its automated tests are solid; the UI walkthrough is the real gap.

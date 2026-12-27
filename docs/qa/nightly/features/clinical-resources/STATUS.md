# Clinical resources

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last audit (2026-12-26): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/resources-routes.js` — Resource Hub R1 (folders, tags, upload, approve/reject/archive). No privacy scan in R1 (documented limitation, `privacyScanned: false`).
- `backend/resource-library-routes.js` — Resource Hub R2/Library; owns the privacy-refusal override flow (`acknowledgedOf`, `overrideSummary`, audit action `resource_library.upload_privacy_overridden`).
- `backend/resource-file-intake.js` — the gate: `canOverride()`, `acknowledgesAll()`. Bare patterns (email/date) are overridable; client identifiers (NDIS number etc.) never are.
- `backend/resource-privacy-reasons.js` — builds the checklist shown to the uploader.

## Guard check
Pass. `/api/rh2/library` — `requireAuth` + `requireManager` (`requireRole('owner','admin')`) on every mutating route; `requireOwnerOnly` on purge/empty. `resources-routes.js` — `requireAuth` + explicit admin-deny gate.

## Tests and results (re-run fresh tonight)
- `npx jest tests/resource-file-delivery.test.js tests/resource-file-quality.test.js tests/resource-governance.test.js tests/resource-hub-badge-guards.test.js tests/resource-hub-final.test.js tests/resource-ingestion.test.js tests/resource-library-frontend-guards.test.js tests/resource-library-rules.test.js tests/resource-privacy-reasons.test.js tests/resource-privacy-scan.test.js tests/resource-seed-guards.test.js tests/resource-source-scan.test.js` → **12 suites, 398 passed, 12 skipped** (re-confirmed, identical to prior nights).
- Integration (resource-file-upload, resource-hub-r2, resource-hub-v1, resource-ingestion, resource-library-sharepoint, resource-library, resources): part of tonight's full `npm run test:integration` weekly run rather than separate per-file invocations — see Technical detail.
- `tests/integration/resource-library-sharepoint.itest.js:715` specifically asserts the privacy-override **success path**: acknowledging every flagged item uploads it (201), `privacyOverridden: true`, and a correctly-shaped audit row with no leaked content. A replace-path override test and negative tests (partial acknowledgement refused, client identifiers never overridable, therapist blocked) also pass.

## Open tracker tasks
None listed.

## Commits in the window
None since the last audit (2026-12-26); none since 2026-12-17. (One incidental CSS-only commit bumped `frontend/current/resourcehub.css` on 2026-12-16 as a side effect of unrelated induction work — well before the window, and not a change to this feature's logic.)

## Disagreement with tracker
**Correction, not a stage disagreement**: the tracker's existing `claude_update` says the privacy-refusal override has "no test coverage at all." That is factually out of date — the success path, the replace path and the negative paths are all covered by a passing integration test (above). The only genuine remaining gap is browser/E2E proof that the Library UI itself renders and drives this flow correctly for a real upload — nothing in `e2e/tests/` or `docs/qa/BROWSER_QA_RESULTS.md` covers it. Recommend the tracker's `claude_update` text be corrected to reflect this.

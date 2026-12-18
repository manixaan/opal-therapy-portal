Feature: Clinical resources
Tracker stage: idea · Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (since last audit, 2026-12-17): no — 0 commits since then; develop unchanged
Created (any located code): yes — extensively, including the specific privacy-override path the tracker asks about

## Located files
- `backend/resources-routes.js` — `/api/resources*` (legacy R1 hub).
- `backend/resource-hub-r2-routes.js` — `/api/rh2*` (R2 hub: resources,
  files, PD, CPD, quick-links).
- `backend/resource-library-routes.js` — `/api/rh2/library*` (folders,
  upload, recycle bin).
- `backend/instrument-register-routes.js` — `/api/rh2/instruments*`,
  `/api/rh2/admin/source-review*`.
- `backend/resource-ingestion-routes.js` — `/api/rh2/admin/ingestion*`.
- Frontend: `frontend/current/resourcehub.js`/`.css` (the general
  Resource Hub) and, separately, `frontend/current/resourcelibrary.js`
  (the Library upload modal, where the privacy-override UI actually
  lives). Tab banner: "RESOURCES TAB (Resource Hub R1)",
  `mockup_v3.html:5529`.

## Guard check
All guarded, no unguarded routes: `resources-routes.js` —
`requireAuth`, owner-only writes via `requireRole('owner')`;
`resource-hub-r2-routes.js` — `requireAuth`; `resource-library-
routes.js` — `requireAuth`, manager/owner routes via `requireRole('owner',
'admin')`/`requireRole('owner')`; `instrument-register-routes.js` —
`requireAuth`; `resource-ingestion-routes.js` — `requireAuth` repeated
inline per route (no router-level `use`, but every route still carries
it). No TODO/FIXME anywhere.

## The privacy-refusal-override — answers the tracker's own question
The tracker's next_action asks "confirm whether a UI path for the
privacy-refusal override exists" — **it does, with a real UI**, just not
where the candidate files suggested. Backend: `backend/resource-file-
intake.js`'s `canOverride()` gates an upload; it's only overridable when
every flagged item is a bare pattern (email/date/phone) and never a
client identifier. `resource-library-routes.js` wires this through
(`privacyAcknowledged`, audit events `resource_library.upload_privacy_
overridden`/`_rejected`). Frontend: **`frontend/current/
resourcelibrary.js`** (not `resourcehub.js`) renders an "Upload anyway"
button that only enables once every flagged item has been ticked, then
resubmits with `privacyAcknowledged` set.

## Tests and results
Unit — ran tonight, **all pass**: 12 suites including `resource-file-
delivery.test.js`, `resource-file-quality.test.js`, `resource-
governance.test.js`, `resource-hub-badge-guards.test.js`, `resource-hub-
final.test.js`, `resource-ingestion.test.js`, `resource-library-frontend-
guards.test.js`, `resource-library-rules.test.js`, `resource-privacy-
reasons.test.js`, `resource-privacy-scan.test.js`, `resource-seed-
guards.test.js`, `resource-source-scan.test.js` — part of a 608-test / 20-
suite batch shared with Opa Mobile, 0 failures.

Integration — ran tonight against `therapy_scheduler_audit`, **all
pass**: `resource-file-upload.itest.js`, `resource-hub-r2.itest.js`,
`resource-hub-v1.itest.js`, `resource-ingestion.itest.js`, `resource-
library-sharepoint.itest.js`, `resource-library.itest.js`,
`resources.itest.js` — 7 suites, 168 tests, 0 failures. No dedicated test
file exists for `instrument-register-routes.js` by that name.

E2E — `e2e/tests/portal.spec.js` has one relevant check: "Resource Hub
shows approved starter content, no authoring, no public URLs" for a
therapist. `docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01) logs a generic
walkthrough ("16 approved starter resources across 14 folders; no
non-official external URLs; folder-create 403"), but **no mention of
privacy, refusal, or override anywhere**, and no owner-walked-through
entry for the override path specifically.

## Open tasks from tracker
None recorded beyond the next_action itself.

## Commits in this window
None — 0 commits since the last audit (2026-12-17); develop hasn't moved.

## Disagreement
None against the tracker's stage. But the audit can answer the tracker's
own open question tonight: the privacy-refusal-override UI path exists and
works as designed (`resourcelibrary.js` + `resource-file-intake.js`); what
remains is exactly what the next_action already says — an owner needs to
walk it and log a dated result.

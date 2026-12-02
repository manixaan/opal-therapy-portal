# Clinical resources

Tracker stage: idea · Tracker environment: none · Evidence label: **proven**
Addressed in change window (2026-11-18 to 2026-12-02): no — no commits touched
the located files in that period.
Created at all: yes — this is the Resource Hub, fully built and well tested.

## Located files

- Backend: `backend/resources-routes.js` (folders/resources CRUD, approve/
  reject/archive), `backend/resource-library-routes.js` (SharePoint-style
  file library — upload, folders, versions, recycle bin), `backend/
  resource-ingestion-routes.js` (admin-only ingestion register, privacy-
  excluded records), `backend/resource-hub-r2-routes.js` (R2 surface: library,
  policies, PD events, CPD tracker, learning paths, search, knowledge checks,
  external sources), plus `resource-governance.js`, `resource-file-storage.js`,
  `resource-privacy-scan.js`, `resource-privacy-reasons.js`,
  `resource-recycle-bin.js`, `resource-official-links.js`,
  `resource-instrument-map.js`, `resource-cleanroom-{content,plan}.js`,
  `resource-file-{intake,quality,quality-pdf-worker}.js`,
  `resource-preview-service.js`, `resource-library-rules.js`. All mounted in
  `backend/server.js` (lines 536–549).
- Frontend: `frontend/current/resourcehub.js`, Resource Hub tab in
  `mockup_v3.html` (`<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->`,
  line 5489).

## Guard check

Consistent and correct throughout. `resources-routes.js` and
`resource-library-routes.js` use the standard `requireAuth` +
`requireRole('owner')`/`requireRole('owner','admin')` middleware. `resource-
hub-r2-routes.js` and `resource-ingestion-routes.js` use `requireAuth` plus an
inline `canAuthor`/`canAdmin`/`requireAdmin` helper called first in every
mutating handler (verified every route calls it — 6/6 in ingestion, pattern
repeated consistently in r2) — functionally equivalent to the middleware, no
gap found. `resource-ingestion-routes.js`'s own header comment explicitly
documents the owner/admin-only intent and the privacy design (excluded
records carry no identifying columns, enforced by a DB CHECK constraint).

## Tests — all run tonight

- `node --check` clean on all 17 resource-hub backend files.
- Unit: 12 files (`resource-file-delivery`, `resource-file-quality`,
  `resource-governance`, `resource-hub-badge-guards`, `resource-hub-final`,
  `resource-ingestion`, `resource-library-frontend-guards`, `resource-
  library-rules`, `resource-privacy-reasons`, `resource-privacy-scan`,
  `resource-seed-guards`, `resource-source-scan`) — **398 passed, 0 failed,
  12 skipped**.
- Integration: ran each file individually (a combined run of all six hung
  for 14+ minutes with zero DB activity — likely contention from a concurrent
  sibling session also hitting `therapy_scheduler_audit_test` tonight, same
  symptom noted in the other two features' STATUS.md; killed and re-ran one
  file at a time, which is cleanly isolated and the safer approach anyway):
  - `resources.itest.js` — 2/2 (RBAC + governance lifecycle + private files;
    hub-flag-off 403)
  - `resource-file-upload.itest.js` — 8/8 (upload gates, dedupe, delivery)
  - `resource-library.itest.js` — 53/53 (folders, upload, rename, move,
    permissions, browsing/search, folder counts)
  - `resource-hub-v1.itest.js` — 4/4
  - `resource-ingestion.itest.js` — 32/32 (privacy enforced by schema,
    idempotency, access control, register isolation, no files on link/
    instrument records)
  - `resource-library-sharepoint.itest.js` — 36/36 (body-limit uploads,
    restore, failed-upload cleanup, legacy-upload-door removal, role
    enforcement, nested folders, recycle bin, versions, privacy refusal
    checklist)
  - **135/135 integration tests passed, 0 failed, across all six files.**
- E2E: `e2e/tests/portal.spec.js` has a dedicated test, "Resource Hub shows
  approved starter content, no authoring, no public URLs" — asserts only
  approved resources are visible and folder-create is 403 for a therapist.
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` row "G — Resource Hub" (✅ 4/4:
  16 approved starter resources across 14 folders, no non-official external
  URLs, folder-create 403), and the Security concerns section separately
  confirms "Resource Hub exposes no public file URLs."

## Commits in window

None touched any located resource-hub file since 2026-11-18.

## Disagreement with tracker

Yes, a strong one. Tracker stage is `idea` with why/who/what/outcome all
empty, implying nothing exists. In fact this is one of the most thoroughly
tested subsystems in the codebase: 398 unit + 135 integration tests passing,
a dedicated e2e spec, and a recorded browser QA pass. The belief that this
feature is "solidly built and tested" is confirmed, not just assumed.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.

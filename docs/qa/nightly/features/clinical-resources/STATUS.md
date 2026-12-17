# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-16): no
- Created at all (any located code): yes

## Located files

`backend/resources-routes.js` (R1), `backend/resource-hub-r2-routes.js` +
`backend/resource-library-routes.js` + `backend/resource-ingestion-routes.js`
(R2), `backend/resource-file-intake.js` (the shared upload/privacy-scan
gate), `backend/resource-privacy-{reasons,scan}.js`,
`frontend/current/resourcehub.js`. Banner: `RESOURCES TAB (Resource Hub R1)`.

## The privacy-refusal / "upload anyway" flow

Not literally named "Upload anyway" — it's an **acknowledge-and-reupload**
override. `resource-file-intake.js`: a refused file can be re-submitted
with `ctx.privacyAcknowledged` listing every reason id; `acknowledgesAll()`
checks every reason was acknowledged; only reasons flagged `overridable`
qualify. The frontend has a parallel acknowledgement UI
(`acknowledgement_required` chip, `POST /api/rh2/resources/:id/acknowledge`)
but that endpoint is for *policy* acknowledgement (staff confirming they
read a policy) — a **different** mechanism from the upload-privacy
override. No UI button was found wired to resubmit an upload with
`privacyAcknowledged` — the override may be admin/API-only today, worth
checking explicitly before calling this "proven".

## Guard check

`resources-routes.js` — `requireAuth` + `requireRole('owner')` on
folder/approve/reject/archive/link-status routes.
`resource-hub-r2-routes.js` / `resource-library-routes.js` —
`requireAuth` + inline role-aware middleware (`requireManager =
requireRole('owner','admin')`, `requireOwnerOnly = requireRole('owner')`).
`resource-ingestion-routes.js` — `requireAuth` + an inline
`requireAdmin(req,res)` call at the top of every handler — functionally
guarded even though the role check isn't in the middleware chain.

## Tests (re-run tonight)

- Unit (12 files): **passed** — `resource-{file-delivery,file-quality,
  governance,hub-badge-guards,hub-final,ingestion,
  library-frontend-guards,library-rules,privacy-reasons,privacy-scan,
  seed-guards,source-scan}.test.js` (ran in the 20-file induction+resource
  batch: 20 suites, 719 passed, 12 skipped).
- Integration (7 files): **passed** — `resource-file-upload.itest.js`,
  `resource-hub-{r2,v1}.itest.js`, `resource-ingestion.itest.js`,
  `resource-library-sharepoint.itest.js`, `resource-library.itest.js`,
  `resources.itest.js` — 7 suites, 168 tests, all passed. The
  upload-override path specifically (`privacyAcknowledged`/
  `acknowledgesAll`) IS exercised in `resource-library-sharepoint.itest.js`
  and `resource-library-frontend-guards.test.js` — not merely asserted.
- E2E: `portal.spec.js` ("Resource Hub shows approved starter content, no
  authoring, no public URLs") and `BROWSER_QA_RESULTS.md` rows G and J
  cover Resource Hub generally, but neither exercises the
  privacy-refusal/acknowledge-override path specifically.

## Open tasks from the tracker

None recorded (0 tasks). `next_action`: walk the privacy-refusal/"Upload
anyway" flow as owner in a browser and log a fresh dated result.

## Commits in the window touching this

None of the located files appear in the 1-day change list since
2026-12-16.

## Disagreement note

None — the tracker correctly identifies that this specific flow lacks a
fresh browser record, even though the backend logic is real and tested.

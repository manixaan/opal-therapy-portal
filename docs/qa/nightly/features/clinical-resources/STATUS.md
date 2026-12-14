# Clinical resources

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed in change window: No. Correction to my own earlier framing: `develop` has
been at `5bcac10` for several consecutive nights (confirmed via
`origin/claude/nightly-audit`'s 2026-12-13 brief, which reports the same tip
back to 2026-12-10) — there is no prior-audit record on `develop` itself
because `claude/nightly-audit` is never merged, so "last audit date" must be
read from that branch, not from `develop`'s `docs/qa/nightly/`. The correct
statement is: zero commits have landed since the last audit; nothing in
`backend/resource-*` or `frontend/current/resourcehub.js`/`resourcelibrary.js`
is part of that (nonexistent) diff.
Created: Yes — extensive code exists (Resource Hub R1 + R2).

## Located files

- Routes: `backend/resources-routes.js`, `backend/resource-hub-r2-routes.js`,
  `backend/resource-library-routes.js`, `backend/resource-ingestion-routes.js`
- Support modules: `backend/resource-governance.js`, `backend/resource-privacy-scan.js`,
  `backend/resource-privacy-reasons.js`, `backend/resource-cleanroom-content.js`,
  `backend/resource-cleanroom-plan.js`, `backend/resource-ingestion.js`,
  `backend/resource-file-intake.js`, `backend/resource-file-quality.js`,
  `backend/resource-file-quality-pdf-worker.js`, `backend/resource-file-storage.js`,
  `backend/resource-instrument-map.js`, `backend/resource-official-links.js`,
  `backend/resource-preview-service.js`, `backend/resource-recycle-bin.js`,
  `backend/resource-library-rules.js`
- Frontend: `frontend/current/resourcehub.js`, `frontend/current/resourcelibrary.js`,
  mounted under `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->`
  (`mockup_v3.html:5529`); Resource Hub R2 renders into `#rh2-root` inside the
  same tab block (`mockup_v3.html:5708-5727`).

## Guard check

Every route sits behind `requireAuth` plus `requireRole('owner')` or an
in-handler admin check (`resource-ingestion-routes.js`'s `requireAdmin`).
No gap found.

## AI gateway boundary

No AI usage found in any `resource-*.js` file — not an AI feature, no
boundary check applies.

## Tests run

Unit (`npx jest <file>`): 12 files, all passed — 398 passed, 12 skipped, 0 failed.
- resource-file-delivery.test.js, resource-file-quality.test.js, resource-governance.test.js,
  resource-hub-badge-guards.test.js, resource-hub-final.test.js, resource-ingestion.test.js,
  resource-library-frontend-guards.test.js, resource-library-rules.test.js,
  resource-privacy-reasons.test.js, resource-privacy-scan.test.js, resource-seed-guards.test.js,
  resource-source-scan.test.js

Integration (`DB_NAME=therapy_scheduler_audit_f DB_PASSWORD=audit npx jest --config jest.integration.config.js ... --runInBand`):
7 files, all passed — 168 passed, 0 failed.
- resource-file-upload.itest.js, resource-hub-r2.itest.js, resource-hub-v1.itest.js,
  resource-ingestion.itest.js, resource-library-sharepoint.itest.js, resource-library.itest.js,
  resources.itest.js

Total: 566 passing tests — matches the tracker's own claimed count exactly.

## Tab/browser proof

One automated E2E check exists: `e2e/tests/portal.spec.js` — "Resource Hub shows
approved starter content, no authoring, no public URLs" (last touched 2026-08-23).
One manual entry exists: `docs/qa/BROWSER_QA_RESULTS.md` row G, dated 2026-08-01
("Therapist sees 16 approved starter resources across 14 folders... folder-create
403 — ✅ 4/4"). Both predate 2026-10-25, when `resource-hub-r2-routes.js` and
`resource-library-routes.js` last changed (privacy-refusal checklist, "Upload
anyway" flow). Neither check exercises the R2 ingestion/governance/cleanroom/
privacy-scan admin surface at all — they only exercise R1's basic approved-list
view. No browser proof exists for the current R2 surface.

## Open tasks from tracker

None (tasks: []).

## Commits in window

None — no commit since 2026-11-30 touched any located file.

## Disagreement

Yes. The tracker's `claude_update` says the Resource Hub is "fully built,
correctly access-controlled, and proven... confirms it works," citing the
automated browser test and manual QA check as current proof. Both of those
checks are over four months old and predate the subsystem's most recent
rework (2026-10-25), and neither one touches the R2 ingestion/governance/
privacy-scan surface the newer code actually added. The test-count claim
(566) is accurate and reproduces exactly, but the "proven by browser" claim
is not currently supportable — it needs a fresh walkthrough that actually
opens the R2 admin screens.

## Compared to last night (2026-12-13, origin/claude/nightly-audit)

Last night's label was **proven**, on the reasoning that the Aug-1 browser
QA was "stale but uncontradicted — no code change in this subsystem since."
That premise does not hold: `git log -1 -- backend/resource-hub-r2-routes.js`
and `backend/resource-library-routes.js` both show a last change of
**2026-10-25** ("a privacy-refused upload says why" / "Upload anyway" for a
refusal that is only emails/dates/phone numbers) — after the 2026-08-01
browser QA and E2E check, neither of which exercises either of those flows.
This is a fresh finding, not a carry-forward: the label has moved from
`proven` to `tab-unproven` tonight because the prior chain's staleness
check did not actually diff file dates against the QA date.

Feature: Portal Onboarding Workflow
Tracker stage: idea · Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (since last audit, 2026-12-18): no — 0 commits since then; develop unchanged
Created (any located code): yes — extensively

## Located files
- `backend/onboarding-journey-routes.js` (1701 lines) — the core Letter of
  Offer / employee-contract file: journey board, drafts, offer wording,
  offer letter preview/download (docx + PDF), offer email send/preview,
  mark-sent, signed copy, decline/withdraw/skip, dynamic document generation
  (`documents/contract/generate` mirrors the Letter of Offer), package
  version/release.
- `backend/onboarding-pack-routes.js` — starter-pack/document-pack side.
- `backend/onboarding-workflow-routes.js` — assignments/account/M365/
  journey-link glue.
- `backend/onboarding-defaults-routes.js` — "Edit Onboarding" default
  document categories per package.
- `backend/onboarding-package-docs-routes.js` — package document
  categories/history (SharePoint-adjacent).
- `backend/onboarding-employee-routes.js` — employee self-service side
  (`/api/onboarding/me/*`), not part of the admin send flow.
- Frontend: `frontend/current/onboarding-journey.js` (admin journey board,
  editable Letter of Offer preview, Send button) and
  `frontend/current/onboarding.js` (employee-facing onboarding UI). Tab
  banner: `mockup_v3.html:4675` ("ONBOARDING TAB").

## Guard check
Every route in all six files sits behind `requireAuth` plus a permission
check (`requirePermission('onboarding.view'|'onboarding.assign'|
'onboarding.review'|'onboarding.activate'|'onboarding.manage_packages')`,
or `requireAnyPermission`). One exception, by design: `GET
/api/onboarding/starter-pack/download` has no auth middleware because it is
a one-time, 256-bit hashed, expiring token link (documented in a header
comment) — self-scoped by design, not broken. `backend/onboarding-employee-
routes.js` uses `requireAuth` alone, which is correct for its self-service,
user-scoped `/me/*` routes. No unguarded routes found. No TODO/FIXME in any
of these files.

## Tests and results
Unit — ran tonight, **all pass**: `onboarding-journey.test.js`,
`onboarding-offer-docx.test.js`, `onboarding-offer-pdf.test.js`,
`onboarding-offer-template.test.js`, `onboarding-pack.test.js`,
`onboarding-contract-docx.test.js`, `onboarding-journey-frontend-
guards.test.js`, `onboarding-frontend-guards.test.js`, `onboarding-
workflow-guards.test.js`, `onboarding-security.test.js` — **10 suites, 290
tests, 0 failures** (re-run and counted tonight; see correction below).

**Correction to last night's number**: last night's brief reported this
batch as "14 suites, 387 tests" and included a `profile-routes.test.js`
file in the count. That file does not exist anywhere in `backend/tests/`
(`ls tests/ | grep -i profile` returns nothing) — it was never part of
this feature's coverage and the real count for these 10 files, re-run
tonight from scratch, is 290 passing tests. The gap between 290 and 387
isn't fully explained by the one missing file alone; this audit did not
try to reverse-engineer which other files the prior count may have folded
in, and reports only what it personally ran and observed tonight.

Integration — ran tonight against a local `therapy_scheduler_audit`
database, **all pass**: `onboarding-journey.itest.js`, `onboarding-
pack.itest.js`, `onboarding-defaults.itest.js`, `onboarding-
workflow.itest.js`, `onboarding.itest.js`, `onboarding-portal-
route.itest.js` — 6 suites, 193 tests, 0 failures.

No E2E spec: neither `e2e/tests/portal.spec.js` nor `tutorials.spec.js`
mentions "offer", "onboarding journey", or "letter of offer". No browser QA
entry either — `docs/qa/BROWSER_QA_RESULTS.md` has one onboarding row, but
it covers the employee-facing setup-card/profile flow, not the admin
journey board or offer-sending.

## Open tasks from tracker
- Stage 1 (todo) — checklist shows "editable preview", "preview/PDF/
  document look identical" and "Send button" as undone, but the located
  code already implements all three (`onboarding-journey-routes.js`'s
  preview/download/email routes, `onboarding-journey.js`'s editable preview
  and Send button). The tracker checklist looks stale against the code.
- Stage 2 (todo) — finalise documents into SharePoint + portal default
  categories; make the employee contract dynamic like the Letter of Offer.
  `documents/contract/generate` already exists and is said to "mirror the
  LOO", so this may be further along than the open checklist suggests too.
- Stage 3 (todo) — no detail recorded.

## Commits in this window
None — 0 commits since the last audit (2026-12-18); develop hasn't moved.

## Disagreement
The tracker stage (`idea`) and its own checklists understate what exists:
the backend is fully built, guarded, and unit-tested; the admin journey
board and Send-button UI are both implemented. What is actually missing is
the human step the tracker's own next_action asks for — opening the board
and sending one real test offer — plus any E2E/browser-QA record of that.
This is the reverse of the usual gap: evidence is *ahead* of the tracker's
checklist, not behind it.

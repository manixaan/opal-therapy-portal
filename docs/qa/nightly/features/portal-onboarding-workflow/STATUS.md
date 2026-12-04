# Portal Onboarding Workflow

Tracker stage: idea
Tracker environment: none
Evidence label: **tab-unproven** (Stage 1) / **needs-refinement** (Stage 2) /
**built-untested** (Stage 3, by the codebase's own definition of it)
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d`): no
Created at all: yes

## Stage 1 — Letter of Offer

- Located: `backend/onboarding-offer-letter.js`,
  `onboarding-offer-template.js`, `onboarding-offer-docx.js`,
  `onboarding-offer-pdf.js`, `onboarding-offer-email.js` (1324 lines
  total). Routes under `onboarding-defaults-routes.js`
  (`.../letter/download.pdf`, `.../letter/preview.docx`) and
  `onboarding-pack-routes.js`.
- Guard: `router.use('/api/onboarding/journey/defaults', requireAuth)` +
  `requirePermission('onboarding.view'|'onboarding.manage_packages')` per
  route (`onboarding-defaults-routes.js:89,91,104,139,156,169,193,223,255`).
- Tests: `npx jest tests/onboarding-offer-docx.test.js
  tests/onboarding-offer-pdf.test.js tests/onboarding-offer-template.test.js`
  → all pass (part of a 6-suite / 152-test run).
- Recency: none in window.
- Browser/E2E: none (see "Browser/E2E coverage" below).
- Classification: **tab-unproven** — backend built, guarded and tested,
  but the Journey board/offer-letter UI has never been through a browser
  or E2E check (corrected from an earlier pass's `proven` in this run).

## Stage 2 — onboarding documents, SharePoint, dynamic contract

- Located: `onboarding-contract-docx.js`,
  `onboarding-package-docs-routes.js`, `onboarding-defaults-routes.js`.
- SharePoint storage: **confirmed absent.**
  `grep -rli sharepoint backend/ frontend/current/ docs/` matches only
  Resource Hub files, nothing onboarding-specific.
- Default-categories display: **present** —
  `onboarding-package-docs-routes.js:93,125,134,140` select/return
  `category` ordered `ORDER BY d.category, d.title`.
- Dynamic contract from Letter of Offer: **present and verified in code** —
  `onboarding-contract-docx.js:21,62` requires `onboarding-offer-docx` and
  calls `offerDocx.buildScalars(...)` so the contract is filled from the
  same facts as the Letter of Offer (per the file's own header comment:
  "so the letter and the contract can never disagree").
- Guard: `onboarding-package-docs-routes.js:55` `requireAuth` +
  `requirePermission('onboarding.manage_packages')` throughout.
- Tests: `tests/onboarding-contract-docx.test.js` passes (in the 152-test
  run above). Integration: `onboarding.itest.js`,
  `onboarding-workflow.itest.js`, `onboarding-pack.itest.js` →
  **139/139 passed** (DB `therapy_scheduler_audit_onboarding_test`).
- Recency: none in window.
- Classification: **needs-refinement** — SharePoint storage is a real,
  confirmed gap; the dynamic-contract piece is further along than the
  bare tracker task title suggests.

## Stage 3

- The tracker's "stage 3" task has **no description at all.** The code
  itself defines its own "Stage 3" = Internal Induction & Access
  (`onboarding-journey.js:9,422-425`: policy/handbook acknowledgement +
  training, tracked via `onboarding_internal_tasks`, `STAGE3_STATUSES`
  actively used in `projectPortalInduction`) — a real, implemented concept
  that just isn't what the bare tracker task title describes.
- Classification: **built-untested** for the code's own Stage 3 concept —
  `onboarding-induction.itest.js` exists but was not run in this pass
  (scope/time budget); flagged for a follow-up run rather than guessed at.

## Guard summary

Every located onboarding route sits behind `requireAuth` +
`requirePermission('onboarding.*')`. The one `requireAuth`-only route
(`onboarding-employee-routes.js` `/api/onboarding/me/*`) is explicitly
documented self-scoped-by-design (lines 13-17: "AUTHENTICATED and
STRICTLY SELF-SCOPED... resolves the assignment from req.user.id and
nothing else") — matches the CLAUDE.md exception, not a defect.

## Browser/E2E coverage

None. No onboarding `*.spec.js` under `e2e/tests/`.

## Open tasks from the tracker

- "Stage 1" — todo (checklist mostly done: template reuse, wording,
  master version all ticked; editable preview, PDF/doc parity, Send
  button, full end-to-end test still open on the checklist despite the
  code existing and passing tests — worth re-checking the checklist
  against the actual code).
- "Stage 2" — todo (SharePoint finalise/store item still open; "show
  under default categories" already ticked and confirmed built).
- "stage 3" — todo, no description.

## Commits in the window touching this

None. `git log 5a27679..172c30d -- backend/onboarding-*.js
frontend/current/onboarding*.js` (the real 21-commit window) is empty.

## Disagreement

The tracker's existing `claude_update` claims (Stage 1 built+tested, Stage
2 SharePoint missing but contract piece working, Stage 3 nothing to check)
independently check out for Stages 1 and 2. Its claim that "Stage 3 has
nothing written to check it against yet" is only half right: the *tracker
task* has nothing written, but the *codebase* has a distinct, already-
implemented Stage 3 concept (Internal Induction & Access) the task
description should be updated to reference.

# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven** (correction — see below; an earlier
  draft of this file tonight said `proven`)
- Addressed this window (since last audit, 2026-12-14): no
- Created (any code located): yes

## Located files

- `backend/onboarding-journey-routes.js` — `requireAuth` on
  `/api/onboarding/journey`, plus extensive
  `requirePermission('onboarding.view'/'onboarding.assign'/'onboarding.review'/'onboarding.activate')`
  — delegated permissions, exactly the convention `backend-api.md`
  describes.
- `backend/onboarding-pack-routes.js` — same pattern.
- `backend/onboarding-routes.js`, `onboarding-employee-routes.js`,
  `onboarding-workflow-routes.js`, `onboarding-returns-routes.js`,
  `onboarding-defaults-routes.js`, `onboarding-package-docs-routes.js`,
  `onboarding-assignment-routes.js`, `onboarding-library-routes.js`
- `frontend/current/onboarding-journey.js/.css`, `onboarding.js/.css`,
  `onboarding.html`, `onboarding-invite.html`; ONBOARDING TAB banner
  (`mockup_v3.html:4675`)

## Tests

- Unit (27 of 28 onboarding files): 661 tests, 660 passed, 1 failed
  (explained below — a sandbox dependency gap, not a product defect)
- Integration (5 new suites): 173 tests, all pass

### The one unit test failure — a sandbox gap, not a verified defect

`onboarding-document-reader.test.js`, "the OCR language data is shipped
with the portal": fails to resolve `@tesseract.js-data/eng/package.json`
because neither `@tesseract.js-data` nor `tesseract.js` is installed in
this sandbox's `backend/node_modules`, despite both being declared in
`backend/package.json` (lines 29, 49). Could not verify this governance
property tonight — flag for a human to check on an environment with the
full dependency tree installed.

## Why this is tab-unproven, not proven

**The tracker's Stage 1/2/3 tasks describe the owner/admin-facing
"onboarding journey board"** — where an owner builds a Letter of Offer,
assigns a package, and tracks a new hire's documents
(`backend/onboarding-journey-routes.js`,
`frontend/current/onboarding-journey.js`). **The only browser evidence on
record, Browser QA row C, covers something different: a new therapist's
own first-login experience** ("Login routes new therapist to `/onboarding`;
review step 200; setup card renders..."). That's a real, useful check, but
it is not the admin-side journey board the tracker's tasks are actually
about — nobody has opened that board in a browser and confirmed it works.
This matches the finding independently reached the night before
(2026-12-14) — re-verified tonight, not taken on faith.

## Also not located (confirmed tonight after merging in 2026-12-14's finding)

**No SharePoint write-path.** `grep -i sharepoint backend/onboarding-*.js`
returns nothing. Stage 2's own task text asks for final documents to be
stored "in both SharePoint and the portal" — only the portal side exists
in code.

## Open tasks from the tracker

- Stage 1 (Letter of Offer) — todo
- Stage 2 (final documents + dynamic employee contract) — todo. The
  dynamic-contract part is built and tested (`onboarding-contract-docx.js`
  reads the Letter of Offer's own computed remuneration); the SharePoint
  storage part is not built at all (see above).
- stage 3 — todo, no description recorded

## Disagreement

Tracker shows Stage 1/2/3 all `todo`/idea, with Stage 3 having no
description at all. The backend is mature, heavily permissioned and well
tested for Stage 1/2 — but the one thing that would actually prove it
("someone opened the journey board and built an offer") hasn't happened.
Stage 3 remains a genuine open question for the team regardless.

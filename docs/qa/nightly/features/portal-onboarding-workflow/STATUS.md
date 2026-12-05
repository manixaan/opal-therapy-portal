# Portal Onboarding Workflow

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **needs-refinement** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- Stage 1 (Letter of Offer): backend/onboarding-offer-docx.js, onboarding-offer-pdf.js, onboarding-offer-template.js, onboarding-offer-email.js, backend/onboarding-pack-routes.js (requirePermission('onboarding.view'/'onboarding.assign'))
- Stage 2 (contract, defaults, SharePoint): backend/onboarding-contract-docx.js (dynamic, reads the Letter of Offer data — confirmed working, not a stub), backend/onboarding-defaults-routes.js, onboarding-package-docs-routes.js. SharePoint: NOT FOUND for onboarding documents specifically (SharePoint integration does exist, but in backend/resource-library-routes.js for the Resource Hub — not yet wired to onboarding Stage 2).
- Stage 3: no task description in the tracker. Candidate code: backend/onboarding-returns-routes.js / onboarding-lifecycle.js (post-signing returns/activation) looks like a distinct concept but is not confirmed as 'Stage 3' without a human decision.
- Frontend: ONBOARDING TAB (mockup_v3.html:4677), frontend/current/onboarding.js

## Tests

- Unit: 27 onboarding-*.test.js files — 653/654 pass; 1 could not run (onboarding-document-reader.test.js needs @tesseract.js-data/eng, missing from node_modules in this sandbox — an environment gap, not a code defect; npm install is not permitted for this audit)
- Integration: 10 integration files (onboarding-defaults/induction/journey/pack/payroll-xero/portal-route/returns/wizard-link/workflow + onboarding.itest.js) — 218/218 pass

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

Stage 1's Letter of Offer is built and tested but has never been browser-checked (no E2E spec, no fresh browser QA entry). Stage 2's dynamic employee-contract piece genuinely works and reads the Letter of Offer data as asked, but SharePoint storage for the finalised documents is not built. Stage 3 has no written description in the tracker even though the code may already have a distinct concept for it.

# Portal Onboarding Workflow

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **needs-refinement** (re-confirmed 2026-12-07 by re-reading the guards and re-running a representative slice of the tests fresh against commit `df80f88` — unchanged since 2026-12-05)
- Addressed this window (real window: `9e4a09b..df80f88`, 133 commits since the 2026-12-06 audit): **no**
- Created (any located code): **yes**

## Located

- Stage 1 (Letter of Offer): `backend/onboarding-offer-letter.js`, `onboarding-offer-docx.js`, `onboarding-offer-pdf.js`, `onboarding-offer-email.js`, `onboarding-offer-template.js`; routes in `onboarding-journey-routes.js` (`requireAuth` + `requirePermission('onboarding.view'/'onboarding.assign')`). Frontend: `frontend/current/onboarding-journey.js`.
- Stage 2 (documentation + SharePoint + dynamic contract): `onboarding-pack-routes.js`, `onboarding-package-docs-routes.js` (`requireAuth` + `requirePermission('onboarding.manage_packages')`), `onboarding-pack-db.js`, `onboarding-pack.js`. Dynamic contract: `onboarding-contract-docx.js` — confirmed it imports `onboarding-offer-docx` and calls `buildScalars({...})` to read the Stage-1 offer terms (remuneration etc.) automatically, exactly as asked. **SharePoint storage: still not found anywhere in the codebase** — re-searched tonight (`grep -rli sharepoint backend/*.js`); the only two hits are `resource-library-routes.js`'s metaphorical comment ("a SharePoint-style document library") and `outlook-embed.js`'s CSP allow-list entry for Outlook's own embedded SharePoint content, neither of which wires onboarding documents to real SharePoint. This matches the unchecked checklist item "Finalise the onboarding documents and store them in SharePoint."
- Stage 3: no explanation/checklist recorded in the tracker, but `backend/onboarding-journey.js` already implements a third stage in code (`projectPortalInduction()`/`projectInduction()`, the induction stage of the same three-stage projection) — the same code underlying the Inductions feature. Built, but undocumented in the tracker.
- `onboarding-employee-routes.js:292` → `requireAuth` only, but header comment documents it as strictly self-scoped to `req.user.id` — self-scoped by design, not a missing guard. All `onboarding.*` permission keys are legitimately defined as delegated, non-default permissions in `backend/permissions.js`.

## Tests

- Unit (8 files — onboarding-contract-docx, onboarding-journey-frontend-guards, onboarding-journey, onboarding-offer-docx, onboarding-offer-pdf, onboarding-offer-template, onboarding-pack, onboarding-workflow-guards): **199/199 pass**.
- Integration (`DB_NAME=therapy_scheduler_audit`, 3 files — onboarding-journey, onboarding-pack, onboarding-workflow): **116/116 pass**.
- This is a representative slice targeted at Stage 1/2/3 specifically (prior nights ran the fuller onboarding-* set — 27 unit files/653-654 tests, 10 integration files/218 tests — also all passing, bar one unit file that can't run in this sandbox without `npm install`, an environment gap not a code defect). Tonight's narrower re-run is consistent with that broader result.
- `node --check` on all onboarding-offer/contract/journey + route files: clean. No TODO/FIXME.

## Open tasks from the tracker

All three tasks (Stage 1, Stage 2, stage 3) are `todo`. Per-task nuance:
- **Stage 1**: built + tested, never browser-checked (tab-unproven in substance). `docs/qa/BROWSER_QA_RESULTS.md` row C covers general onboarding login flow but not the Letter of Offer editable-preview/send flow specifically.
- **Stage 2**: document-pack/categories UI and the dynamic-contract piece are built + tested; SharePoint storage is a genuine, specific, still-open gap.
- **Stage 3**: code exists (the induction stage of the journey projection) but the tracker card has no description at all — a real open question for a human, not a code defect.

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work unrelated to this feature.

## Reason

Stage 1's Letter of Offer is built and tested but has never been browser-checked. Stage 2's dynamic employee-contract piece genuinely works and reads the Letter of Offer data as asked, but SharePoint storage for the finalised documents is not built. Stage 3 has no written description in the tracker even though the code already has a distinct, working concept for it.

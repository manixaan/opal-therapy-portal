# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **no** — no
  onboarding/learning file was touched by any commit since the last audit (verified
  directly against `git log db75b44..origin/develop -- backend frontend/current`; an
  earlier draft of this file described the subsystem as "broadly active" against a wrong
  14-day lookback that reached past the last audit boundary — withdrawn).
- Created: yes — extensively built across all three stages.

## Located files
- Stage 1 (letter of offer): `backend/onboarding-offer-letter.js`, `backend/onboarding-offer-docx.js`/`-pdf.js`/`-template.js`
- Stage 2 (contract + starter packs): `backend/onboarding-contract-docx.js`, `backend/onboarding-starter-pack.js`, `backend/onboarding-package-docs-routes.js`, `backend/onboarding-catalogue.js`
- Stage 3: `backend/onboarding-journey.js`/`-routes.js`/`-db.js`, `backend/onboarding-workflow-routes.js`, `backend/onboarding-induction.js`
- Frontend: `frontend/current/onboarding.js`, `onboarding.html`, `onboarding-journey.js`, the `ONBOARDING TAB` block in `mockup_v3.html`.
- **No SharePoint document upload integration found anywhere in the backend** — grepped for "sharepoint" across all of `backend/`; the only hits are unrelated (resource-library routes).

## Guard check
- `onboarding-package-docs-routes.js:55` + `requirePermission('onboarding.manage_packages')` on every mutating route.
- `onboarding-workflow-routes.js:176-392` — every route carries `requireAuth` + `requirePermission('onboarding.assign'|'onboarding.view')`.
- `onboarding-payroll-routes.js` — every route carries `requirePermission('onboarding.payroll')`.
No unguarded route found; these are exactly the delegated `onboarding.*` permissions CLAUDE.md flags as not in any role's defaults except owner.

## Tests and results (re-run tonight by the orchestrating session itself)
- Unit: `tests/onboarding-contract-docx.test.js`, `onboarding-catalogue.test.js`, `onboarding-journey.test.js`, `onboarding-payroll.test.js`, `onboarding-offer-docx.test.js`, `onboarding-offer-pdf.test.js`, `onboarding-offer-template.test.js`, `onboarding-pack.test.js`, `onboarding-workflow-guards.test.js`, `onboarding-frontend-guards.test.js`, `onboarding-journey-frontend-guards.test.js`, `frontend-stage3-guards.test.js` — all pass (part of the 95-suite, 3,140-test, 0-failed unit batch).
- Integration: `tests/integration/onboarding.itest.js`, `onboarding-returns.itest.js`, `onboarding-workflow.itest.js`, `onboarding-journey.itest.js`, `onboarding-defaults.itest.js`, `onboarding-pack.itest.js`, `onboarding-portal-route.itest.js`, `onboarding-wizard-link.itest.js`, `stage2-pilot-readiness.itest.js`, `onboarding-induction.itest.js` — all pass.
- `tests/integration/onboarding-payroll-xero.itest.js` — pass, in the same batch as the accounting suite.

## Open tasks from the tracker
- **Stage 1** (todo) — letter of offer PDF, "editable preview that is exactly the same as the preview version."
- **Stage 2** (todo) — "finish the templated documents and upload to sharepoint as well as portal default packages under the edit onboarding tab" — **the SharePoint upload is the one confirmed gap**; the documents and default packages themselves are built and tested.
- **Stage 3** (todo) — no further detail recorded in this task.

## Disagreement
Tracker stage `idea` understates this: all three stages have real, guarded, heavily
tested backend code. The one concrete, confirmed gap is the Stage 2 SharePoint upload,
which genuinely does not exist.

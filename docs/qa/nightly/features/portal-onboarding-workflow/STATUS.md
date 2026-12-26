# Portal Onboarding Workflow

Tracker stage: idea · Tracker environment: none
Evidence label: **broken**
Addressed since the last real audit (2026-12-24): no — zero commits touch any onboarding/letter-of-offer/contract/invite/register file since 2026-12-17
Created (any located code at all): yes

## Located files
- Routes: `backend/onboarding-workflow-routes.js`, `backend/onboarding-pack-routes.js`, `backend/onboarding-package-docs-routes.js`, `backend/onboarding-employee-routes.js` (self-scoped `/api/onboarding/me/*`), `backend/onboarding-journey-routes.js`, `backend/onboarding-returns-routes.js`, `backend/onboarding-payroll-routes.js`, `backend/onboarding-defaults-routes.js`, `backend/onboarding-assignment-routes.js`, `backend/onboarding-library-routes.js`, `backend/onboarding-routes.js`. All mounted in `backend/server.js:582-599`.
- Letter of Offer (Stage 1): `backend/onboarding-offer-docx.js`, `onboarding-offer-pdf.js`, `onboarding-offer-template.js`, `onboarding-offer-email.js`, `onboarding-offer-letter.js`.
- Stage 2 contract engine: `backend/onboarding-contract-docx.js` — **already reads the Letter of Offer's own fields and fills remuneration, pay cycle, superannuation and probation dynamically** ("filled from the same facts as the Letter of Offer... so the letter and the contract can never disagree"), plus a pass-through for a practice-uploaded contract.
- OCR: `backend/onboarding-ocr.js`, `backend/onboarding-document-reader.js`, `backend/onboarding-extraction.js`.
- Frontend: `frontend/current/onboarding.js/.css/.html`, `onboarding-journey.js/.css`, `onboarding-invite.html`.

## Guard check
Pass. Workflow/pack/package-docs routes gate every route behind `requireAuth` + `requirePermission('onboarding.view'|'onboarding.assign'|'onboarding.review'|'onboarding.manage_packages')`. `onboarding-employee-routes.js:292` guards `/api/onboarding/me` with `requireAuth` only — self-scoped by design, documented in its own header ("every read and write resolves the assignment from `req.user.id`... there is no route here that takes a user id").

## Tests and results
- `npx jest tests/onboarding-document-reader.test.js` → **14 passed, 1 failed**: `the OCR language data is shipped with the portal, not fetched when a document arrives` — `Cannot find module '@tesseract.js-data/eng/package.json'`. Confirmed: `backend/node_modules/@tesseract.js-data` does not exist. This is the environmental gap the tracker's own next_action names; the package was **not** installed (forbidden for this audit). The rest of the OCR suite and the code it tests are otherwise consistent — a missing-dependency failure, not a logic bug.
- 26 further unit test files (offer docx/pdf/template, contract docx, workflow guards, frontend guards, journey, security, accounts, catalogue, crypto, document-check, engine, extraction, form-reader, pack, payroll, placeholder-check, practice, reconcile, returns-match, returns-zip, starter-pack, wizard-link, email layout/markup) → **710 passed, 0 failed**.
- Net unit total: **724 passed, 1 failed** (environmental).
- `npx jest --config jest.integration.config.js tests/integration/onboarding-defaults.itest.js tests/integration/onboarding-induction.itest.js tests/integration/onboarding-journey.itest.js tests/integration/onboarding-pack.itest.js tests/integration/onboarding-payroll-xero.itest.js tests/integration/onboarding-portal-route.itest.js tests/integration/onboarding-returns.itest.js tests/integration/onboarding-wizard-link.itest.js tests/integration/onboarding-workflow.itest.js tests/integration/onboarding.itest.js --runInBand` (isolated DB) → **10 suites, 225 passed, 0 failed**.

## Open tracker tasks
- Stage 1 — todo
- Stage 2 — todo
- stage 3 — todo

## Commits in the window
None since the real last audit (2026-12-24); none since 2026-12-17.

## Disagreement with tracker
Yes — the tracker's stage is `idea` with Stage 1/2 checklists mostly unchecked, but the code already implements most of what those checklists ask for (editable preview, identical PDF/doc output, send-by-email, dynamic contract fields). The evidence is **ahead of** the tracker here, the opposite direction from a false "complete" claim, but still worth a human's attention since the checklists will mislead anyone reading the tracker card at face value. This is the same gap prior nights have flagged, unchanged. Matches the established "broken" classification: a located test genuinely fails (missing npm dependency), which is enough to keep this at `broken` per the rule even though the rest of the subsystem is green and the fix is a one-line dependency install this audit is not permitted to run.

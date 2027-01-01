# Portal Onboarding Workflow

Tracker stage: idea · Tracker environment: none
Evidence label: **broken**
Addressed since the last audit (2026-12-30): no — zero commits touch any onboarding/letter-of-offer/contract/invite/register file since 2026-12-17
Created (any located code at all): yes

## Located files
- Routes: `backend/onboarding-workflow-routes.js`, `backend/onboarding-pack-routes.js`, `backend/onboarding-package-docs-routes.js`, `backend/onboarding-employee-routes.js` (self-scoped `/api/onboarding/me/*`), `backend/onboarding-journey-routes.js`, `backend/onboarding-returns-routes.js`, `backend/onboarding-payroll-routes.js`, `backend/onboarding-defaults-routes.js`, `backend/onboarding-assignment-routes.js`, `backend/onboarding-library-routes.js`, `backend/onboarding-routes.js`. All mounted in `backend/server.js:582-599`.
- Letter of Offer (Stage 1): `backend/onboarding-offer-docx.js`, `onboarding-offer-pdf.js`, `onboarding-offer-template.js`, `onboarding-offer-email.js`, `onboarding-offer-letter.js`.
- Stage 2 contract engine: `backend/onboarding-contract-docx.js` — already reads the Letter of Offer's own fields and fills remuneration, pay cycle, superannuation and probation dynamically, plus a pass-through for a practice-uploaded contract.
- OCR: `backend/onboarding-ocr.js`, `backend/onboarding-document-reader.js`, `backend/onboarding-extraction.js`.
- Frontend: `frontend/current/onboarding.js/.css/.html`, `onboarding-journey.js/.css`, `onboarding-invite.html`.

## Guard check
Pass. Workflow/pack/package-docs routes gate every route behind `requireAuth` + `requirePermission('onboarding.view'|'onboarding.assign'|'onboarding.review'|'onboarding.manage_packages')`. `onboarding-employee-routes.js:292` guards `/api/onboarding/me` with `requireAuth` only — self-scoped by design, documented in its own header.

## Tests and results (re-run fresh tonight, 2027-01-01)
- `npx jest tests/onboarding-*.test.js` (all 28 files) → **28 suites: 1 failed, 27 passed; tests: 1 failed, 702 passed, 703 total.** The one failure is unchanged from every prior night: `Cannot find module '@tesseract.js-data/eng/package.json'` — confirmed again tonight that `backend/node_modules/@tesseract.js-data` does not exist. Environmental (missing npm dependency this audit may not install), not a logic bug.
- No full suite ran tonight (Tuesday; weekly full-suite rule is Sunday-only, last ran 2026-12-27).
- Integration, run directly tonight: `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/onboarding-defaults.itest.js tests/integration/onboarding-induction.itest.js tests/integration/onboarding-journey.itest.js tests/integration/onboarding-pack.itest.js tests/integration/onboarding-portal-route.itest.js tests/integration/onboarding-returns.itest.js tests/integration/onboarding-wizard-link.itest.js tests/integration/onboarding-workflow.itest.js tests/integration/onboarding.itest.js --runInBand` → **9 suites / 217 tests passed** (run as part of a combined 15-suite/382-test batch tonight; every suite in that batch passed with no cross-contamination between files).

## Open tracker tasks
- Stage 1 — todo
- Stage 2 — todo
- stage 3 — todo

## Commits since 2026-12-17 (none since the last audit on 2026-12-30)
None. `origin/develop` is still at `b8dbc2e`, the same commit audited every night since 2026-12-17.

## Disagreement with tracker
Yes, unchanged from every prior night — the tracker's stage is `idea` with Stage 1/2 checklists mostly unchecked, but the code already implements most of what those checklists ask for (editable preview, identical PDF/doc output, send-by-email, dynamic contract fields). The evidence is ahead of the tracker here. Matches the established `broken` classification: a located test genuinely fails (missing npm dependency), which keeps this at `broken` per the rule even though the rest of the subsystem is green.

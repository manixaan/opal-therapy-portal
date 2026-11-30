# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Created (any located code): yes
- Addressed this window (commits touched its files): yes

## Located files
- Stage 1 (Letter of Offer): backend/onboarding-offer-docx.js, onboarding-offer-pdf.js, onboarding-offer-template.js, onboarding-offer-letter.js, onboarding-offer-email.js, wired into onboarding-journey-routes.js and onboarding-defaults-routes.js.
- Stage 2 (contract): backend/onboarding-contract-docx.js (fills the Contract of Employment from the same facts as the Letter of Offer — OPAL_COE_REMUNERATION, OPAL_COE_SUPERANNUATION tags), wired into onboarding-pack-routes.js and onboarding-document-reader.js; built from backend/onboarding-templates/stage2/contract-of-employment.docx.
- Stage 2 (SharePoint): NOT FOUND — grepped every .js file for "sharepoint"; only resource-library-routes.js and outlook-embed.js match, neither is onboarding. No onboarding file references SharePoint.
- Stage 3: backend/onboarding-induction.js ("PHASE 3 — readiness, Email 3, and completion"), onboarding-learning-bridge.js.

## Guard check
onboarding-journey-routes.js and onboarding-pack-routes.js both: router.use('/api/onboarding/journey', requireAuth) + requirePermission('onboarding.assign'|'onboarding.view') per route. No defect found anywhere in this feature.

## Tests and results
- Stage 1 unit: onboarding-offer-docx.test.js, onboarding-offer-pdf.test.js, onboarding-offer-template.test.js, onboarding-journey.test.js, onboarding-journey-frontend-guards.test.js — PASS (sampled). Integration (not run): onboarding-journey.itest.js, onboarding-portal-route.itest.js, onboarding.itest.js.
- Stage 2 unit: onboarding-contract-docx.test.js -> 7/7 PASS tonight.
- Stage 3 integration: onboarding-induction.itest.js -> 2/2 PASS, run tonight against therapy_scheduler_audit.
- Known failing test, confirmed still failing tonight (also failing as of last night's audit — not new): `tests/onboarding-document-reader.test.js` — 14/15 pass, one failure ("the OCR language data is shipped with the portal, not fetched when a document arrives"): `Cannot find module '@tesseract.js-data/eng/package.json'`. This looks like a missing optional package in this sandbox's `node_modules` rather than an application defect — `npm install`/`npm ci` are prohibited in this audit, so it could not be fixed or further diagnosed tonight. Flagging for a human to confirm whether a real install has this package.

## Browser / E2E evidence
docs/qa/BROWSER_QA_RESULTS.md row C ("Onboarding/profile chain"): login routes a new therapist to /onboarding, review step 200, setup card renders truthfully, state persists after reload — 7/7. Covers the general flow, not a specific hand-check of the Letter of Offer / contract documents themselves.

## TODO/FIXME found
None found in any onboarding-*.js file.

## Open tasks (from tracker)
- Stage 1 — todo (tracker checklist still shows editable-preview, identical-PDF/doc, Send-button items unticked, though the underlying code for all three already exists)
- Stage 2 — todo (SharePoint storage genuinely missing; dynamic contract already built)
- stage 3 — todo (code exists and passes tonight's integration test; needs a human walkthrough to fully confirm)

## Commits in the change window touching this feature
- `b57076a` test(onboarding): fixture AHPRA expiry moved to 2030 — the only commit since the real last audit (`400eee8`) touching this feature, and it is a test-fixture date bump, not a functional change.

## Disagreement with tracker
Important, flag prominently: last night's claude_update said Stage 2's "SharePoint storage and dynamic employee contract are confirmed still missing." That is only half right — SharePoint storage really is missing, but the dynamic employee contract is built, tested and wired in (onboarding-contract-docx.js, 7/7 tests passing). Last night also said "Stage 3 has no content at all" — also wrong: onboarding-induction.js is a real module with 2/2 integration tests passing tonight. Both corrections should replace the stale record.

_Last updated by nightly audit: 2026-11-30_

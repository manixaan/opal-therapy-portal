/opal-critical

## Idea
Portal Onboarding Workflow

## Why
(not yet written in the tracker)

## Who uses it
(not yet written in the tracker)

## What they see
(not yet written in the tracker)

## What should happen
(not yet written in the tracker)

## Outcome
(not yet written in the tracker)

## Decisions
(not yet written in the tracker)

## Where it lives today
- Stage 1 (Letter of Offer): backend/onboarding-offer-docx.js, onboarding-offer-pdf.js, onboarding-offer-template.js, onboarding-offer-letter.js, onboarding-offer-email.js, wired into onboarding-journey-routes.js and onboarding-defaults-routes.js.
- Stage 2 (contract): backend/onboarding-contract-docx.js (fills the Contract of Employment from the same facts as the Letter of Offer — OPAL_COE_REMUNERATION, OPAL_COE_SUPERANNUATION tags), wired into onboarding-pack-routes.js and onboarding-document-reader.js; built from backend/onboarding-templates/stage2/contract-of-employment.docx.
- Stage 2 (SharePoint): NOT FOUND — grepped every .js file for "sharepoint"; only resource-library-routes.js and outlook-embed.js match, neither is onboarding. No onboarding file references SharePoint.
- Stage 3: backend/onboarding-induction.js ("PHASE 3 — readiness, Email 3, and completion"), onboarding-learning-bridge.js.

## Start here
- The dynamic employee contract and Stage 3 readiness flow are already built and tested — do not rebuild them. Confirm this for yourself by running: DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/onboarding-induction.itest.js --runInBand (2/2 passing tonight).
- The real gap is Stage 2's SharePoint storage: open backend/onboarding-pack-routes.js (the file/attachment/preview/download/zip/email routes) and decide the SharePoint approach (Graph API upload vs. a shared-drive sync) before writing any code — per the tracker's own next_action.
- Separately, hand-check Stage 1's own checklist items (editable preview identical to PDF/doc, the Send button) in a browser, since the tracker still shows them unticked despite the code existing — follow the pattern of row C in docs/qa/BROWSER_QA_RESULTS.md.

## Done means
SharePoint document storage built for Stage 2 (the one genuinely missing piece), proven by a new integration test, reaching evidence label proven for the whole card.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

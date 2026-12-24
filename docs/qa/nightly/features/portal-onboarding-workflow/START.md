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

(none recorded)

## Where it lives today

`backend/onboarding-routes.js`, `backend/onboarding-offer-docx.js`, `backend/onboarding-offer-pdf.js`,
`backend/onboarding-offer-template.js`, `backend/onboarding-contract-docx.js`,
`backend/onboarding-workflow-routes.js`, `backend/onboarding-journey-routes.js`,
`backend/onboarding-journey.js`, `backend/onboarding-pack.js`, `backend/onboarding-document-reader.js`,
`backend/onboarding-ocr.js`, `frontend/current/onboarding.js`. All guarded with `requireAuth` plus a
permission/role check.

## Start here

1. `npx jest tests/onboarding-document-reader.test.js` fails with `Cannot find module
   '@tesseract.js-data/eng/package.json'`. Check `backend/package.json` for the declared dependency and
   whether it's meant to be a full or an optional/lazy-loaded data package; add it to `backend/node_modules`
   (normal `npm install` in a dev session, not from this audit) and re-run the test.
2. Separately, the Stage 1 checklist item "Add an editable preview on the portal" and Stage 2's "Check
   the flow from Stage 1 into Stage 2" are marked `todo` in the tracker, but `onboarding-offer-docx.js` /
   `onboarding-offer-pdf.js` / `frontend/current/onboarding.js` already implement an editable preview and
   PDF/doc generation. Open the tracker card and refresh those two checklists against what the code
   actually does before planning new work on top of them.
3. Copy the guard pattern already used in `onboarding-routes.js` (`requireAuth` + `requirePermission`)
   for anything new you add here.

## Done means

`npx jest tests/onboarding-document-reader.test.js` passes 15/15 (no missing-module failure), and the
Stage 1/2 tracker checklists match what the code does. Evidence label should move to `proven` once a
browser or E2E check also proves the Send-by-email path.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

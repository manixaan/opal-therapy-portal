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
`backend/onboarding-workflow-routes.js` and ten sibling route files, plus
`backend/onboarding-offer-*.js` (Letter of Offer) and `backend/onboarding-contract-docx.js`
(Stage 2 dynamic contract — already built). 724 of 725 unit tests and all 225
integration tests pass; the one failure is a missing npm dependency, not a
code defect.

## Start here
This touches employment/employee data, so it is CRITICAL. First, install the
missing `@tesseract.js-data/eng` package (this audit was not permitted to run
npm install) and re-run `npx jest tests/onboarding-document-reader.test.js`
to confirm it goes green. Then re-check the tracker's Stage 1/2/3 checklists
against what's already built — Stage 2's "dynamic contract from the Letter of
Offer" idea is already implemented in `onboarding-contract-docx.js` and should
likely be marked done, not left as a future design discussion.

## Done means
`tests/onboarding-document-reader.test.js` fully green (725/725), and the
Stage 1/2/3 tracker checklists updated to match what the code already does.
Evidence label moves from `broken` toward `proven`.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

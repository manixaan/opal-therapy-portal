/opal-feature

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

## Task context (from the tracker, verbatim)

**Stage 1**: "This task builds the Letter of Offer feature for onboarding. We
create one master version that looks identical whether edited, previewed, or
downloaded as a PDF or document. You can edit it on the portal, then send it by
email with the document attached. We reuse the portal's existing pages and
email sending where they already exist."

**Stage 2**: "This task finalises the onboarding documents and stores them in
both SharePoint and the portal, where they appear under the default categories
on the Edit Onboarding tab. It also checks the flow from Stage 1 into Stage 2,
makes sure every button works, and tidies the layout. The bigger piece is
making the employee contract dynamic, like the existing Letter of Offer, so it
reads the Letter of Offer and fills in details such as remuneration
automatically."

**stage 3**: (not yet written in the tracker)

## Where it lives today

`backend/onboarding-journey-routes.js`, `backend/onboarding-offer-docx.js`,
`backend/scripts/build-contract-template.js`, `frontend/current/onboarding.js`.
Letter of Offer and the dynamic contract are both built and guarded.

## Start here

Two real gaps, pick one: (1) SharePoint — nothing calls a SharePoint API today;
confirm with the team whether "stores in SharePoint" means an actual Graph/
SharePoint write or just the existing portal storage, then wire it the same way
`backend/outlook-oauth.js` wires Microsoft Graph if a real integration is
wanted. (2) Browser QA — walk the admin journey board (where a Stage 1/2 offer
and contract are created and sent) in a browser the way
`docs/qa/BROWSER_QA_RESULTS.md` row C did for the employee-facing onboarding
chain, and add a row for it. Either way, start by re-reading
`backend/onboarding-journey-routes.js` top-to-bottom; it already does more than
the tracker's checklist implies.

## Done means

`npx jest tests/onboarding-journey.test.js tests/onboarding-workflow-guards.test.js`
plus `DB_NAME=<yours>_test npx jest --config jest.integration.config.js
tests/integration/onboarding-journey.itest.js --runInBand` still pass, a
SharePoint write-path exists and is tested (if that's the chosen gap), and a
browser QA row exists for the admin journey board. Evidence label should reach
`proven`.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

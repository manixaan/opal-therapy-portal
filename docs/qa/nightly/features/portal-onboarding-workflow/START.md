/opal-feature

**Idea**: Portal Onboarding Workflow

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

(No decisions recorded.)

**Stage 1 notes** (verbatim): "will have the letter of offer as the key
requirement... when you download it when you preview it either as a PDF
or as a document it should all look the same... if you want to edit it on
the portal itself you should be able to edit and you should be able to
view the exact same copy... there are some buttons where if you click send
it allows you to send the email with the attached document --- simplify
this to high-level concepts"

**Stage 2 notes** (verbatim, condensed): "documents in stage 2 need to be
finalised and uploaded both to the sharepoint and the portal... Check the
workflow from stage 1 to 2 if the buttons all work... I want this
[employee contract] to also be quite dynamic similar to how we've done the
LOO... it needs to dynamically read the letter offer and fill in those
categories like remuneration... --- simplify this to high-level concepts"

**stage 3**: no notes recorded.

## Where it lives today

Stage 1 is built, guarded and tested (`backend/onboarding-offer-*.js`)
but `tab-unproven` — no browser or E2E check has ever exercised the
Journey board/offer-letter UI. Stage 2's dynamic-contract piece is proven in code
(`onboarding-contract-docx.js`) but SharePoint storage genuinely does not
exist yet. Stage 3's bare task title has no written description, though
the codebase already has its own distinct "Stage 3: Internal Induction &
Access" concept in `onboarding-journey.js`.

## Start here

1. For Stage 2's real gap: open `onboarding-package-docs-routes.js` and
   decide (with the person who wrote the task) whether SharePoint upload
   is still wanted now that the dynamic contract already works from the
   portal — the tracker's own `next_action` asks this.
2. For "stage 3": ask whoever wrote the card what it was meant to cover,
   and compare against `onboarding-journey.js`'s existing
   `STAGE3_STATUSES` concept — it may already be built under a different
   name.
3. Run `tests/integration/onboarding-induction.itest.js` (not yet run in
   this audit) to confirm Stage 3's existing code is actually tested.

## Done means

For the SharePoint decision: a written decision in the tracker (keep or
drop), then if kept, a passing extension of
`tests/onboarding-package-docs.test.js` covering the upload. For Stage 3:
clarity on what the card means, then `npx jest --config
jest.integration.config.js tests/integration/onboarding-induction.itest.js
--runInBand` passing.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

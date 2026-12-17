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

## Where it lives today

`onboarding-journey-routes.js` + sibling `onboarding-*-routes.js` files,
`onboarding-offer-{letter,docx,pdf,email,template}.js`,
`frontend/current/onboarding-journey.js` (admin journey board),
`frontend/current/onboarding.js` (employee wizard). Fully built, guarded
and tested (702/703 unit, 225/225 integration).

## Start here

Log in as owner/admin, open the admin journey board, build a Letter of
Offer for a test applicant end to end (edit, preview, download as PDF
and as a document, confirm they look identical, click Send), and log a
dated result in `docs/qa/BROWSER_QA_RESULTS.md`. While there, also check
off the Stage 1 checklist items the tracker already lists as unchecked
("add editable preview", "make downloads look identical", "add Send
button") if the walkthrough shows them already working — the code
appears to support all three.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or new E2E spec) showing
a full Letter of Offer built and sent end to end. Evidence label should
reach `proven`.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

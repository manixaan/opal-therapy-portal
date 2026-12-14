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

(none recorded in the tracker)

## Where it lives today

`backend/onboarding-offer-docx.js` + `onboarding-offer-template.js` +
`onboarding-offer-pdf.js` + `onboarding-offer-email.js` (Letter of Offer,
built and dynamic), and `backend/onboarding-contract-docx.js` (employee
contract — also dynamic: it reads `OPAL_COE_REMUNERATION` from the Letter of
Offer's own computed value, asserted by
`backend/tests/onboarding-contract-docx.test.js`). Admin side:
`backend/onboarding-journey.js` + `onboarding-journey-routes.js` +
`frontend/current/onboarding-journey.js`. Mounted in
`backend/server.js:582-599`. No SharePoint write-path exists anywhere in the
onboarding code — Stage 2's "store in SharePoint" item has no code behind it
at all.

## Start here

Get a decision on what "store in SharePoint" should mean technically (a
Microsoft Graph API write, a manual step, or something else) before writing
any SharePoint code — that decision blocks Stage 2. Separately, and not
blocked on that decision, open the admin journey board
(`frontend/current/onboarding-journey.js`) as an admin in a browser and walk
through it end to end, then log a dated entry in
`docs/qa/BROWSER_QA_RESULTS.md` — nothing currently proves this screen
renders or works (only the employee-side wizard has a QA entry). Stage 3 has
no description recorded in the tracker yet; a person needs to write one
before any work can start there.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry for the admin journey board
moves this feature to `proven`. The SharePoint write-path and Stage 3 remain
open until a person makes the decisions above.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

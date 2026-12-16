/opal-feature

**Idea**

Portal Onboarding Workflow

**Why**

(not yet written in the tracker)

**Who uses it**

(not yet written in the tracker)

**What they see**

(not yet written in the tracker)

**What should happen**

(not yet written in the tracker)

**Outcome**

(not yet written in the tracker)

**Decisions**

(none recorded in the tracker)

**Where it lives today**

`backend/onboarding-journey-routes.js` + sibling `onboarding-*-routes.js`
files (mounted `backend/server.js:582-599`), offer-letter generation in
`onboarding-offer-{letter,docx,pdf,email,template}.js`, admin UI in
`frontend/current/onboarding-journey.js`. Guarded with `requireAuth` +
`requirePermission('onboarding.view'/'onboarding.assign')`. 702/703 unit
tests and 225/225 integration tests pass (see STATUS.md for the one
environment-caused failure).

**Start here**

Open the onboarding journey board as owner/admin in a real browser and
build a test offer end to end — this is the one thing the extensive test
suite does not prove. Follow the pattern in `docs/qa/BROWSER_QA_RESULTS.md`
flow C for how to record a result, but note that record covers the
employee onboarding/profile setup card, not this admin journey board.
Then check the Stage 1 checklist items the tracker still shows open
(editable preview, identical PDF/doc/preview rendering, Send button) —
the code for all three exists; confirm by using it, not by reading it.

**Done means**

A logged browser walkthrough of the journey board building and sending a
real offer, plus the existing `onboarding-journey.itest.js` /
`onboarding-offer-*.test.js` suites staying green. Evidence label should
then move from `tab-unproven` to `proven`.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

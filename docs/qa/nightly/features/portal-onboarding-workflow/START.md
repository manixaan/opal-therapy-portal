/opal-critical

(Onboarding/offer data is employment-sensitive — CRITICAL per CLAUDE.md
§6.)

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

`backend/onboarding-journey-routes.js` + `onboarding-pack-routes.js`
(the admin journey board — Letter of Offer, package assignment, document
tracking), plus the supporting `onboarding-*-routes.js` family. Guarded
with delegated `onboarding.*` permissions, covered by 833 passing tests.
Frontend: `frontend/current/onboarding-journey.js`.

## Start here

Log in as an owner/admin and open the onboarding journey board
(`frontend/current/onboarding-journey.js`): create a draft record, build a
Letter of Offer, assign a package, and walk a document through to
"release". Follow `backend/tests/integration/onboarding-journey.itest.js`
for what each step is supposed to do. This is a verification task, not a
backend rebuild — Stage 1 and Stage 2 both look complete in the code.
Separately, ask the team what "stage 3" is meant to cover, since its
tracker description is empty.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or e2e spec) shows the
journey board working end to end for a test hire. Once that exists, this
feature moves to `proven`.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

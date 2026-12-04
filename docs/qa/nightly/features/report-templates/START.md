/opal-feature

## Idea

Report Templates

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

(No decisions recorded on this feature.)

## Where it lives today

FCA: `backend/fca-routes.js` + `backend/fca/`. Progress Letter:
`backend/letter-routes.js`. Client Agreement Form (and other Resource
Hub → Templates outputs): `backend/templates-routes.js`. All three
correctly exclude admin from client clinical data — confirmed by code
review and by this run's own fresh test run, including a unit test
literally titled "admin is excluded from client data" and an integration
test literally titled "admin... has no access at all", both passing. A
prior tracker note claiming admin could read this data does not hold up
— see STATUS.md.

## Start here

Log in as a therapist on staging, open the FCA report composer for a test
client, generate a preview, then do the same for a Progress Letter and a
Client Agreement Form/service agreement. Log the result as a new dated
section in `docs/qa/BROWSER_QA_RESULTS.md`. No code change is expected.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry covering the FCA/Letters/Templates
tabs (or new `e2e/tests/*.spec.js` specs) exists and passes; evidence
label moves from `tab-unproven` to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

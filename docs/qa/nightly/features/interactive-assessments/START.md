/opal-feature

## Idea

Interactive Assessments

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

`backend/assessments-routes.js` (catalogue + per-client assessment
records + share), `backend/whodas-routes.js` (WHODAS 2.0 instrument
administration), `backend/whodas/` support modules, the Assessment tab in
`frontend/current/mockup_v3.html`. Guarded correctly — admin is excluded
from client assessment data, confirmed by code review and by this run's
own fresh test run (two admin-focused tests pass:
`assessments.itest.js:412` and `:440`). A prior tracker note claiming
admin could read this data does not hold up — see STATUS.md.

## Start here

Log in as a therapist on staging, open the Assessment tab, start and
complete a WHODAS 2.0 assessment for a test client end to end (start →
answer → complete → view the generated document), then log the result as
a new dated section in `docs/qa/BROWSER_QA_RESULTS.md`. No code change is
expected — this is a verification task, same as the tracker's own
"Assessment Review" task.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry covering the Assessment tab (or a
new `e2e/tests/*.spec.js` spec) exists and passes; evidence label moves
from `tab-unproven` to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

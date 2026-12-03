/opal-critical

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

## Decisions
(not yet written in the tracker)

## Task notes (verbatim, from the tracker)
### Assessment Review
we've created a series of  assessments  inside the assessment TAB of which hudas 2.0  is the only one that has actually been currently configured  there are heaps and heaps and heaps of other assessments that are pending or to be confirmed it is Anne's job to analyze and understand which ones to remove   and to find the originals for the ones that we need to include and to try and  provide those Originals intuition point for then Anthony or Pauly to then added into the portal as an interactive workflow

## Where it lives today
- Assessment Review: backend/fca-routes.js, backend/whodas-routes.js, backend/letter-routes.js, backend/templates-routes.js, backend/assessments-routes.js, backend/fca/, backend/whodas/, backend/service-agreements/, frontend fca.js/css, whodas.js/css, letter.js/css, templates.js/css, assessment.js/css (overlays inside the Case Notes tab, no dedicated tab banner)

## Start here
This is a security fix, not a feature build. Open backend/splose-caseload.js's exempt() function and backend/fca-routes.js, whodas-routes.js, letter-routes.js, templates-routes.js, assessments-routes.js. Each file's own header comment says admin should have NO ACCESS to this clinical data, but none of them call requirePermission/requireRole to enforce it — only requireAuth + the caseload check, which treats admin as practice-wide. Add the missing role check (follow the pattern in backend/accounting-routes.js's ownerOnly) and add a regression test asserting admin gets 403 on each of these five route files.

## Done means
A new permission test asserts admin is refused on FCA/WHODAS/letters/templates/assessments, and it passes.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

/opal-critical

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

## Decisions
(not yet written in the tracker)

## Task notes (verbatim, from the tracker)
## Where it lives today
- FCA: backend/fca-routes.js, backend/fca/
- Progress Letter: backend/letter-routes.js
- Client Agreement Form: backend/templates-routes.js, backend/service-agreements/

## Start here
Same fix as Interactive Assessments — this card's three tasks (FCA, Progress Letter, Client Agreement Form) share the exact same five-file admin-guard gap. Fix it once in backend/splose-caseload.js / the five route files, and the same regression test covers all three tasks.

## Done means
Same regression test as Interactive Assessments passes for all three tasks here too.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

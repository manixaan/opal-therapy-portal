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
(none recorded)

## Where it lives today
`backend/whodas-routes.js` (gated by `ENABLE_WHODAS_ASSESSMENT`) and
`backend/assessments-routes.js` (ungated framework), reached via the Resource
Hub's "Assessments" destination. Fully guarded, 484 unit + 81 integration tests pass.

## Start here
This is CRITICAL (clinical assessment data). First confirm
`ENABLE_WHODAS_ASSESSMENT` is actually `true` wherever this is tested — it
defaults to `false`. Then, as a therapist or owner, run one full WHODAS
assessment for a synthetic test client in a browser (Resource Hub →
Assessments → WHODAS), and log the result in `docs/qa/BROWSER_QA_RESULTS.md`.
Separately, Assessment Review (the tracker's open task) is a curation job for
a human, not a coding task — sorting placeholder assessments into keep/remove.

## Done means
A logged browser run of a real WHODAS assessment for a test client, with
`tests/whodas-scoring.test.js` and `tests/integration/whodas.itest.js` still
green. Evidence label moves from `tab-unproven` to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

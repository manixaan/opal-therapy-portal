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

## Decisions
(none recorded)

## Where it lives today
`backend/fca-routes.js`, `backend/letter-routes.js`, `backend/templates-routes.js`
and the `fca/` and `templates/` composition engines. Guarded, 644 unit tests
and 68 integration tests pass clean. This was the most actively developed
subsystem in the last two weeks (FCA report content rewritten several times).

## Start here
Don't touch the composition code — it's solid and heavily tested. As a
therapist or owner, generate an FCA report, a Progress Letter and a Client
Agreement Form for a test client in a browser, open each resulting document,
and log the result in `docs/qa/BROWSER_QA_RESULTS.md` — exactly what the
tracker's next_action asks for.

## Done means
A logged browser-generated FCA report, Progress Letter and Client Agreement
Form for a test client, with `tests/fca-docx-engine.test.js` and
`tests/integration/fca-reports.itest.js` still green. Evidence label moves
from `tab-unproven` to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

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
(none recorded)

## Where it lives today

FCA: `backend/fca-routes.js` + `backend/fca/` + `frontend/current/fca.js`.
Progress Letter: `backend/letter-routes.js` + `frontend/current/letter.js`.
Client Agreement Form: `backend/templates-routes.js` +
`backend/templates/catalogue.js` (`service_agreement` entry) +
`frontend/current/templates.js` — note the task's name doesn't match any
file name directly.

## Start here

Log in as a clinical role in a browser, open a test client, and generate
one real FCA report, one Progress Letter and one Client Agreement Form
(via the `service_agreement` template) end to end — preview, download,
and (if applicable) send. Record the result in
`docs/qa/BROWSER_QA_RESULTS.md` with today's date. Copy the pattern of
an existing entry there (e.g. flow H) for format.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry covering all three
documents, or a new E2E spec exercising them. Evidence label should
reach `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

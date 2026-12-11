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
FCA (`backend/fca-routes.js`, `backend/fca/`), Progress Letter
(`backend/letter-routes.js`), and Client Agreement Form
(`backend/templates-routes.js` + `backend/templates/service-agreement-map.js`,
the `service_agreement` template type) are all built, guarded and tested —
774 tests passing across the three. None has a browser or E2E proof of its
screen.

## Start here
This is a verification task, not a build task, for all three now. Add an
`e2e/tests/` spec (follow `tutorials.spec.js`'s pattern) or a dated entry in
`docs/qa/BROWSER_QA_RESULTS.md` walking through opening the FCA wizard, the
progress-letter wizard, and the Client Agreement Form (`frontend/current/templates.js`)
from the Case Notes tab for a test client. Separately — not blocking —
confirm with the team whether the unwired
`backend/service-agreements/templates/` folder should be removed now that
`templates-routes.js` serves Client Agreement Form for real.

## Done means
All three reach `proven` once a browser or E2E proof exists; the existing
16 unit suites + 3 integration suites already pass.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

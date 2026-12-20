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

## Where it lives today
`backend/whodas-routes.js`, `backend/assessments-routes.js`, the WHODAS
panel inside the Case Notes client-profile area (`#whodas-root`,
`whodas.js`), gated by `ENABLE_WHODAS_ASSESSMENT`. Guarded and covered by
6 unit + 3 integration test files — see `STATUS.md`. Only WHODAS 2.0 is
fully configured; every other assessment in the catalogue is pending, as
the tracker's own notes say.

## Start here
Confirm `ENABLE_WHODAS_ASSESSMENT` is actually `true` in the relevant live
environment (an ops check, not code), then as a test client in a browser
run a full WHODAS assessment end to end — exactly the tracker's own
next_action. Log the result in `docs/qa/BROWSER_QA_RESULTS.md` following
the format of its existing flows (A–J).

## Done means
A dated entry in `docs/qa/BROWSER_QA_RESULTS.md` covering a completed WHODAS
assessment walkthrough. The backend side already passes
`backend/tests/integration/whodas.itest.js` and `assessments.itest.js`;
once the browser walkthrough is logged, this feature reaches `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

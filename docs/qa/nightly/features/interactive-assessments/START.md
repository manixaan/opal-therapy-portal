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

## Decisions

(none recorded in the tracker)

## Where it lives today

`backend/assessments-routes.js`, `backend/whodas-routes.js`,
`backend/fca-routes.js`, and `frontend/current/assessment.js`, `whodas.js`,
`fca.js`. All three are guarded and have deep, passing unit + integration
test coverage (863 tests total). Nothing proves any of the three pages
render or work in a real browser.

## Start here

Open `frontend/current/whodas.js` (the one the tracker's own notes say is
"fully set up") and walk it through a browser session as a therapist: start
a WHODAS assessment for a test client, complete it, confirm it saves and
scores correctly. Follow the pattern `e2e/tests/tutorials.spec.js` uses for
browser-level acceptance. Then repeat for FCA (`frontend/current/fca.js`) —
it has just as much test depth as WHODAS despite the tracker task assuming
otherwise.

## Done means

A WHODAS (and ideally FCA) run-through is logged in
`docs/qa/BROWSER_QA_RESULTS.md`, or a new `e2e/tests/assessments.spec.js`
exists and passes. Once either exists, this feature moves to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

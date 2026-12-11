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
FCA (`backend/fca-routes.js`, `backend/fca/`, `frontend/current/fca.js`) and
Progress Letter (`backend/letter-routes.js`, `frontend/current/letter.js`)
are both fully built, guarded and heavily tested (416 unit + 96 integration
tests passing). Client Agreement Form has nothing beyond static template
files in `backend/service-agreements/templates/` — no route, no page.

## Start here
This feature has two different starting points. For Client Agreement Form:
copy the FCA/Letter pattern — a guarded `*-routes.js` using
`requireClinicalRead`/`requireClinicalWrite`, a docx-generation module like
`backend/fca/docx-engine.js`, and a frontend overlay like `fca.js` — rather
than starting from scratch. For FCA/Progress Letter, the backend is done;
the only gap is proof the UI actually renders: add an E2E spec under
`e2e/tests/` (following `tutorials.spec.js`'s pattern) or a manual entry in
`docs/qa/BROWSER_QA_RESULTS.md` walking through opening the FCA and letter
wizard overlays from the Case Notes tab.

## Done means
FCA/Progress Letter reach `proven` once an E2E spec or a
`docs/qa/BROWSER_QA_RESULTS.md` entry proves the wizard overlays render and
save correctly; the existing 9 unit suites + 2 integration suites already
pass. Client Agreement Form reaches at least `built-untested` once
`backend/service-agreement-routes.js` exists, is mounted in `server.js`, and
a first test is added under `backend/tests/`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

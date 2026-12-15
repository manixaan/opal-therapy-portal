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

(none recorded in the tracker)

## Where it lives today

`backend/fca-routes.js` (shared with Interactive Assessments),
`backend/letter-routes.js`, `backend/templates-routes.js` +
`backend/templates/service-agreement-map.js`. All guarded, all covered by
passing tests (369 + 82 here, plus 741 + 122 already proven for FCA under
Interactive Assessments). Nothing proves any of the three render in a
browser.

## Start here

Open `frontend/current/letter.js` (Progress Letter) as a therapist in a
browser: generate a progress letter for a test client and confirm the
.docx/PDF comes out correctly, following the pattern in
`backend/tests/integration/progress-note-letters.itest.js`. Then do the
same for the Client Agreement Form via `frontend/current/templates.js` and
`backend/templates/service-agreement-map.js`. Separately, point the team at
the `CLAUDE.md`/`frontend.md` map mismatch noted in STATUS.md
(`service-agreement-routes.js` / `service-agreement-sign.html` don't exist).

## Done means

A generated Progress Letter and Client Agreement Form are logged in
`docs/qa/BROWSER_QA_RESULTS.md`, or an e2e spec covers them. Once that
exists, this feature moves to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

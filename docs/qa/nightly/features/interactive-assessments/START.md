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
(none recorded)

## Where it lives today
`backend/whodas-routes.js` + `backend/whodas/` (the only fully built assessment
type, gated by `ENABLE_WHODAS_ASSESSMENT`), `backend/assessments-routes.js` +
`backend/assessments/` (general plumbing for other assessment types),
`backend/fca-routes.js` + `backend/fca/` (shared with Report Templates),
`frontend/current/whodas.js/.css`, `frontend/current/assessment.js/.css` in the
Assessment tab of `mockup_v3.html`.

## Start here
The API and integrity tests are solid (pass: `tests/feature-flags.test.js`,
`tests/integration/whodas.itest.js`, `tests/integration/assessments.itest.js`).
What's missing is proof the Assessment tab actually works end to end in a
browser. Add an E2E spec under `e2e/tests/` (copy the structure of
`e2e/tests/tutorials.spec.js`) that: logs in as a therapist, opens the
Assessment tab, picks WHODAS 2.0 for a test client, completes a minimal
assessment, and confirms the document generates — or do the same walkthrough
manually and log it in `docs/qa/BROWSER_QA_RESULTS.md`. Separately, Ann's
"Assessment Review" tracker task (sorting which of the other pending assessment
types to keep) is a human documentation job, not a coding one — it doesn't
block this.

## Done means
An E2E spec or a dated `docs/qa/BROWSER_QA_RESULTS.md` entry proves the WHODAS
2.0 flow renders and completes in a real browser. Evidence label should then
move from `tab-unproven` to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

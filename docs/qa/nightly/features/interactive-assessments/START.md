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

`backend/assessments-routes.js`, `backend/whodas-routes.js` +
`backend/whodas/`, `frontend/current/whodas.js` / `assessment.js`. Fully
built, guarded and tested for WHODAS 2.0 — the only instrument wired in.

## Start here

Before touching code: check whether `ENABLE_WHODAS_ASSESSMENT` is set to
`true` in the environment you're testing against (`backend/.env.example`
defaults it to `false`, pending WHO copyright clearance). With it on, log
into the portal as a clinical role, open the Assessment tab, run a WHODAS
assessment for a test client end to end, and write a dated result into
`docs/qa/BROWSER_QA_RESULTS.md`. Only after that is logged does this
reach `proven`.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or new E2E spec) showing a
WHODAS assessment run end to end in a browser. Evidence label should
reach `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

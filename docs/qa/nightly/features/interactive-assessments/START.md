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
- `backend/whodas-routes.js` + `backend/whodas/` — WHODAS 2.0 instrument, scoring, templates. Guarded, unit- and integration-tested.
- `backend/assessments-routes.js` + `backend/assessments/` — the wider assessments catalogue (availability/definitions/share). Guarded, unit- and integration-tested.
- `frontend/current/whodas.js` mounts into the Case Notes tab's client panel (`#cp-assessments` → `#whodas-root`), behind the `ENABLE_WHODAS_ASSESSMENT` flag. No standalone "Assessments" tab exists.

## Start here
Everything that can be proven from code and tests already is. The one gap is that nobody has ever opened the Case Notes panel as a therapist, started a WHODAS 2.0 assessment for a test client, and confirmed it renders and completes. Do that first — log it as a line in `docs/qa/BROWSER_QA_RESULTS.md` (follow the existing format in that file) or write a minimal Playwright spec under `e2e/tests/`. Don't change any code to do this; it's a verification step, not a build step.

## Done means
A browser QA entry or an `e2e/tests/*.spec.js` exists proving the WHODAS flow renders and saves inside the Case Notes panel. That alone moves this feature from `tab-unproven` to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

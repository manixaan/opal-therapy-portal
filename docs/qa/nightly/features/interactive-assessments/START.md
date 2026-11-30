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
(not yet written in the tracker)

## Where it lives today
- backend/whodas-routes.js (15 endpoints; feature-gated behind ENABLE_WHODAS_ASSESSMENT) + backend/whodas/ (build-instrument-data, completed-pdf, extract-templates, instrument, scoring, template-registry, field-maps/, templates/)
- backend/assessments-routes.js (5 endpoints — catalogue + client records + sharing) + backend/assessments/ (availability, definitions, share)
- Frontend: whodas.js/.css, assessment.js/.css — mount into client-profile panel #whodas-root inside #cp-assessments (mockup_v3.html:21466-21535), not a standalone top-level tab; renders nothing unless the server reports the feature enabled.

## Start here
- Confirm ENABLE_WHODAS_ASSESSMENT=true is set wherever you run the check (it feature-flags to a 404 otherwise).
- Open a real test client's profile panel, find #cp-assessments, and complete a WHODAS 2.0 assessment start to finish.
- Record the result in docs/qa/BROWSER_QA_RESULTS.md, same pattern as row G (Resource Hub).
- Separately, Ann's "Assessment Review" task (keep/remove the other pending assessments) is a human triage job, not a coding task — flag it back to her unchanged.

## Done means
A therapist opens the WHODAS tab with a real test client and completes an assessment end to end, recorded in docs/qa/BROWSER_QA_RESULTS.md, reaching evidence label proven.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

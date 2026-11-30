# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- backend/whodas-routes.js (15 endpoints; feature-gated behind ENABLE_WHODAS_ASSESSMENT) + backend/whodas/ (build-instrument-data, completed-pdf, extract-templates, instrument, scoring, template-registry, field-maps/, templates/)
- backend/assessments-routes.js (5 endpoints — catalogue + client records + sharing) + backend/assessments/ (availability, definitions, share)
- Frontend: whodas.js/.css, assessment.js/.css — mount into client-profile panel #whodas-root inside #cp-assessments (mockup_v3.html:21466-21535), not a standalone top-level tab; renders nothing unless the server reports the feature enabled.

## Guard check
Both guarded: router-level requireAuth + requireClinicalRead/requireClinicalWrite (WHODAS) and + requireCatalogue (assessments) per route. No defect found.

## Tests and results
- Unit: assessment-catalogue.test.js, whodas-external-completion.test.js, whodas-frontend-guards.test.js, whodas-scoring.test.js, whodas-templates.test.js — all PASS (part of the 1025-test combined run).
- Integration (located, not run tonight): assessments.itest.js, whodas.itest.js.

## Browser / E2E evidence
No "WHODAS" or "Assessment" match anywhere in docs/qa/BROWSER_QA_RESULTS.md. No e2e spec exercises it.

## TODO/FIXME found
None found.

## Open tasks (from tracker)
- Assessment Review — todo

## Commits in the change window touching this feature
(none)

## Disagreement with tracker
Yes — tracker stage "idea" understates a complete, well-tested WHODAS 2.0 implementation, exactly as the tracker's own task notes already say ("the only one that has actually been currently configured"). The gap is purely the missing human/browser proof.

_Last updated by nightly audit: 2026-11-30_

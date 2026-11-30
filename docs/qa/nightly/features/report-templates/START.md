/opal-critical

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
(not yet written in the tracker)

## Where it lives today
- FCA: backend/fca-routes.js (12 endpoints) + backend/fca/ (client-search, data-layers, docx-engine, letter-blocks, template-map, preview-pagination, resolve-scalars, manifest, templates/)
- Progress Letter: backend/letter-routes.js (9 endpoints)
- Client Agreement Form: backend/templates-routes.js (13 endpoints) + backend/templates/service-agreement-map.js (NDIS Service Agreement v2.2) — no file literally named "Client Agreement Form"; this is the closest match.
- Frontend: fca.js, letter.js, templates.js — mounted globally into client-profile panels/modals, not a standalone top-level tab.

## Start here
- Open backend/fca-routes.js and run the FCA generation endpoint for one real test client; download the resulting docx and open it.
- Repeat for backend/letter-routes.js (Progress Letter) and backend/templates-routes.js (Service Agreement, the closest match to "Client Agreement Form").
- Record pass/fail for each as a new row in docs/qa/BROWSER_QA_RESULTS.md, same pattern as row C.
- If any one fails, the failing module already has unit tests (fca-docx-engine.test.js, letter-docx-engine.test.js, templates-export-boundary.test.js) — start there to localise the defect.

## Done means
All three flows (FCA, Progress Letter, Client Agreement/Service Agreement) hand-run through to a downloaded file, recorded in docs/qa/BROWSER_QA_RESULTS.md, reaching evidence label proven.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

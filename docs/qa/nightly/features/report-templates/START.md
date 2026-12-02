/opal-feature

**Idea:** Report Templates

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

No decisions recorded.

**Where it lives today:** `backend/fca-routes.js` + `backend/fca/` (FCA,
`/api/fca`), `backend/letter-routes.js` (Progress Letter, `/api/letters`),
`backend/templates-routes.js` + `backend/templates/service-agreement-map.js`
(Client Agreement Form, `/api/templates`). Frontend: `frontend/current/fca.js`,
`letter.js`, `templates.js`.

**Start here:** The API and generation code for all three is already built,
guarded and unit/integration tested — this is a proof gap, not a build gap.
Follow the pattern in `docs/qa/BROWSER_QA_RESULTS.md` Flow G/H: log in as a
therapist, generate one FCA report, one progress letter and one Client
Agreement Form end-to-end, download each file, and add a Flow entry to that
doc (or a Playwright spec under `e2e/tests/`) recording the real downloaded
bytes. No backend change is expected to be needed.

**Done means:** a recorded browser/E2E pass for each of the three flows (or
a passing new E2E spec), after which the label moves from `tab-unproven` to
`proven`. Backend proof already in place: `npx jest tests/fca-docx-engine.test.js
tests/letter-docx-engine.test.js tests/templates-routes.test.js` plus
`tests/integration/fca-reports.itest.js`, `progress-note-letters.itest.js`,
`templates.itest.js` (all pass on a clean run).

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

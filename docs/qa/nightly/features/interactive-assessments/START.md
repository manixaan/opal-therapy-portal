/opal-feature

**Idea:** Interactive Assessments

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

No decisions recorded.

Task "Assessment Review" notes, quoted verbatim: "We've created a series of
assessments inside the Assessment tab, of which WHODAS 2.0 is the only one
that has actually been currently configured. There are heaps of other
assessments that are pending or to be confirmed. It is Ann's job to analyse
which ones to remove, and to find the originals for the ones that we need to
include, and to provide those originals for Anthony or Pauly to add into the
portal as an interactive workflow."

**Where it lives today:** `backend/whodas-routes.js` + `backend/whodas/`
(`/api/whodas`, flag-gated by `ENABLE_WHODAS_ASSESSMENT`),
`backend/assessments-routes.js` + `backend/assessments/` (`/api/assessments`,
the catalogue). Frontend: `frontend/current/whodas.js`,
`frontend/current/assessment.js`, mounted per-client (no standalone tab).

**Start here:** The curation half of this card (choosing which other
instruments to keep, sourcing originals) is Ann's job, not a coding task —
skip it here. The coding-relevant half, WHODAS 2.0 itself, is already built,
guarded and tested; the only gap is proof. Follow `docs/qa/BROWSER_QA_RESULTS.md`'s
existing Flow pattern: log in as a therapist, open a client, complete a real
WHODAS 2.0 assessment end-to-end, generate its document, and record the flow
(or add a Playwright spec under `e2e/tests/`). No backend change is expected.

**Done means:** a recorded browser/E2E pass of a completed WHODAS 2.0
assessment, moving the label from `tab-unproven` to `proven`. Backend proof
already in place: `npx jest tests/whodas-scoring.test.js
tests/whodas-templates.test.js` plus `tests/integration/whodas.itest.js`
(53/53 pass).

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

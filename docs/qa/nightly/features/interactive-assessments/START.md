/opal-feature

**Idea:** Interactive Assessments

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

(No decisions recorded on this feature yet.)

## Where it lives today
`backend/whodas-routes.js` (WHODAS 2.0, fully built) and `backend/assessments-routes.js`
(the catalogue listing every assessment, honestly marking the rest as not yet built),
with `frontend/current/whodas.js` and `frontend/current/assessment.js`. 480 unit +
integration tests pass. Guarded with `requireAuth` + `requireClinicalRead/Write`/
`requireCatalogue`.

## Start here
Log into a staging/local build as a therapist with `ENABLE_WHODAS_ASSESSMENT` on, open
a test client's workspace, and open the Assessment catalogue, then start a WHODAS 2.0
assessment through to completion. Add a row to `docs/qa/BROWSER_QA_RESULTS.md`'s flow
table (copy row G's style) recording that the catalogue renders correctly (WHODAS
administrable, others shown as source-required) and that a WHODAS record completes.
Separately, Ann's own review task (sorting the catalogue into keep/remove and finding
source material) is a human task, not a Claude Code task — leave that to her.

## Done means
A browser QA row (or Playwright spec) exists showing the Assessment catalogue renders
correctly and a WHODAS 2.0 assessment can be completed end to end. Evidence label
should then read `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

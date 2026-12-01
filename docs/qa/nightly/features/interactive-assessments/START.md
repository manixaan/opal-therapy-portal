/opal-feature

**Idea:** Interactive Assessments
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

**From the "Assessment Review" task's own notes (verbatim):**
> we've created a series of assessments inside the assessment TAB of which [WHO]DAS 2.0
> is the only one that has actually been currently configured there are heaps and heaps
> and heaps of other assessme[nts]

## Where it lives today
`backend/whodas-routes.js`/`backend/whodas/` (fully configured), `backend/assessments-routes.js`/
`backend/assessments/` (the general catalogue — other assessment types not yet configured).

## Start here
No new backend code is needed to prove WHODAS 2.0 — the smallest next step is a human
(or Playwright) walkthrough: open the Assessments tab as a therapist in staging, run a
WHODAS 2.0 assessment against a test client end to end, and add the result to
`docs/qa/BROWSER_QA_RESULTS.md`. Separately, the task's own text flags that most other
assessment types in the catalogue aren't configured yet — that's a real backlog, not a bug.

## Done means
A browser QA entry for the Assessments tab exists, and
`backend/tests/integration/whodas.itest.js` keeps passing.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

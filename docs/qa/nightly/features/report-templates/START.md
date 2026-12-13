/opal-feature

**Idea:** Report Templates

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

(No decisions recorded on this feature yet.)

## Where it lives today
`backend/fca-routes.js`, `backend/letter-routes.js`, `backend/templates-routes.js`
and their matching `frontend/current/{fca,letter,templates}.js/.css` overlays,
opened from inside a client's workspace (not a top-level tab). 749 unit +
integration tests pass. Guarded with `requireAuth` + `requireClinicalRead/Write`
or `requireTemplateRead/Write`.

## Start here
Log into a staging/local build as a therapist, open a test client's case file,
and open each of the three overlays in turn: the FCA wizard, the Progress Letter
(Letters) composer, and a Client Agreement Form from the Templates picker. Click
through to a preview for each. Add one row per overlay to
`docs/qa/BROWSER_QA_RESULTS.md`'s flow table (copy the existing row style, e.g.
row G for Resource Hub). If any overlay fails to open or render, that's the real
defect to fix next — not new feature work.

## Done means
A browser QA row (or a new Playwright spec under `e2e/tests/`) exists for FCA,
Progress Letter and Client Agreement Form, each showing the overlay opening and
generating a document for a test client. Evidence label should then read `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

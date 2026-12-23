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

`backend/whodas-routes.js` + `backend/whodas/`, mounted as an overlay inside the Case Notes assessment
panel. Guarded, fail-closed behind `ENABLE_WHODAS_ASSESSMENT`, and fully unit-tested.

## Start here

1. Confirm `ENABLE_WHODAS_ASSESSMENT=true` is set wherever you're testing (it 404s otherwise by
   design).
2. As a therapist test account, open a test client's Case Notes and complete a full WHODAS 2.0
   assessment end to end.
3. Run `tests/integration/whodas.itest.js` by itself (not alongside another integration-test run — a
   shared test database elsewhere in this audit produced spurious contention failures) to confirm it's
   clean before relying on it.
4. Log the browser result in `docs/qa/BROWSER_QA_RESULTS.md`.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry proving a WHODAS assessment renders and completes correctly
for a test client. Evidence label moves to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371

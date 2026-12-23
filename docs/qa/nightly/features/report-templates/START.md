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

(none recorded)

## Where it lives today

`backend/fca-routes.js` + `backend/fca/` (FCA report), `backend/letter-routes.js` (Progress Letter),
`backend/templates-routes.js` + `backend/templates/` including `service-agreement-map.js` (Client
Agreement Form). `frontend/current/fca.js` and `frontend/current/templates.js` as overlays inside Case
Notes. All guarded, all unit-tested green after last week's FCA refactor.

## Start here

1. As a logged-in therapist/admin test account, open a test client's Case Notes, generate one FCA
   report, one Progress Letter and one Client Agreement Form, and confirm each one actually produces
   a correct document (not just a 200 response).
2. Log the result — pass or fail, with what you saw — in `docs/qa/BROWSER_QA_RESULTS.md` (it currently
   has no entry for this feature at all; the file predates the FCA refactor).
3. If anything breaks, the eight FCA/templates commits from 2026-12-16 (`8fa0121` through `b047a9c`)
   are the most likely place to look — they rewrote the FCA document structure and added the live
   heading-outline preview.
4. Before trusting the integration test suite for this area, re-run `tests/integration/fca-reports.itest.js`
   and `tests/integration/templates.itest.js` alone (not alongside another test run) — a concurrent
   nightly-audit process produced spurious failures here from shared-database contention, not a code
   defect.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry proving all three document types generate correctly for a test
client. Evidence label moves to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003

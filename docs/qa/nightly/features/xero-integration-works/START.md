/opal-critical

## Idea
Xero Integration Works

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
`backend/accounting-routes.js` + `backend/finance-routes.js` + the `xero-*.js`
service layer. Full OAuth connect/refresh/disconnect, reconciliation, contact
mapping, payroll mapping/sync, all owner-gated, all unit/integration tested
against mocked Xero calls. Zero evidence of a live Xero connection ever
exercised in a browser.

## Start here
This is CRITICAL (accounting/Xero, real money). The code is complete and
tested against mocks — do not add more mocked coverage. The actual next step
is exactly what the tracker's next_action says: connect a real Xero sandbox
org as owner, confirm the Finance tab renders real figures, and test one real
payroll push, then log the result in `docs/qa/BROWSER_QA_RESULTS.md`. Do not
attempt to connect Xero yourself without the user's explicit sign-off — this
is an external-system action, not a normal code change.

## Done means
A logged real Xero sandbox connection and one logged payroll push, with
`tests/xero-payroll-sync.test.js` and `tests/integration/accounting-routes.itest.js`
still green. Evidence label moves from `built-untested` to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

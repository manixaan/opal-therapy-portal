/opal-critical

(Accounting/Xero work is CRITICAL-level per CLAUDE.md §6.)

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

(none recorded in the tracker)

## Where it lives today

`backend/finance-routes.js` + `accounting-routes.js` (Financial Dashboard);
`backend/onboarding-payroll-routes.js` + the `xero-payroll-*.js` family
(Payroll Automation). Both guarded and fully covered by passing unit +
integration tests. Neither has ever been exercised against a live Xero
connection in a browser.

## Start here

Connect a Xero sandbox/test org as the owner on staging, open the Finance
tab, and confirm the dashboard actually pulls and renders live figures
(income, expenses, outstanding invoices) rather than just returning
guarded 403s for non-owners. Follow the pattern in
`backend/tests/integration/finance-routes.itest.js` for what "working" is
expected to mean. Do the same for one Payroll Automation sync run via
`backend/onboarding-payroll-routes.js`. Separately, flag
`backend/billing/xero-invoice-push.js` to the team — it's being actively
built (9 commits this window) under neither of this feature's two tasks.

## Done means

A logged browser session shows the Finance tab rendering real Xero figures,
and/or a payroll sync completing end to end against a real Xero connection.
Once logged in `docs/qa/BROWSER_QA_RESULTS.md`, this feature moves to
`proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

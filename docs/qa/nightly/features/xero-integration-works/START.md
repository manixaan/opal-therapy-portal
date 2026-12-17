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

Financial Dashboard: `backend/finance-routes.js`, `accounting-db.js`,
`accounting-exceptions.js`, `xero-sync.js`, `frontend/current/finance.js`
(Finance tab) and `backend/accounting-routes.js` (Accounting tab, Xero
OAuth). Payroll Automation: `backend/xero-payroll-{api,connection,db,
mapping,sync}.js`, `backend/onboarding-payroll-routes.js`.

## Start here

Log in as owner, connect a real Xero sandbox organisation through the
Accounting tab's OAuth flow, confirm the Finance tab renders real
figures (income/expenses/outstanding/tax), then run one real payroll
push through the Onboarding payroll-setup step and confirm the figures
land correctly inside Xero. Record both results in
`docs/qa/BROWSER_QA_RESULTS.md` with today's date — this is CRITICAL
work (accounting), so keep the audit trail (`finance.*` rows) in view
while testing.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry showing a connected Xero
sandbox, real figures rendering, and one successful payroll push.
Evidence label should reach `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

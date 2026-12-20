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

## Where it lives today
`backend/finance-routes.js` (Financial Dashboard), `backend/accounting-routes.js`,
`backend/onboarding-payroll-routes.js` + `xero-payroll-*.js` (Payroll
Automation), all owner-only gated and covered by unit + integration tests
(mocked Xero) — see `STATUS.md`. Nothing has ever run against a real Xero
org.

## Start here
This is CRITICAL-level (Xero/accounting). As the owner, connect a real Xero
**sandbox** org (never production) via the existing OAuth flow in
`backend/accounting-routes.js`, open the Finance tab, and confirm the
figures it renders (income, expenses, outstanding/late invoices, tax) match
the sandbox data — the tracker's own next_action for "Financial Dashboard".
Separately, run one real payroll push through `onboarding-payroll-routes.js`
against the same sandbox and confirm it appears correctly in Xero.

## Done means
A logged result (in `docs/qa/BROWSER_QA_RESULTS.md` or a dedicated note)
showing a real Xero sandbox connection with the Finance tab rendering real
figures and one real payroll push landing correctly in Xero — only then
does this reach `proven`. The unit/integration side already passes.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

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

`backend/accounting-routes.js` + `backend/accounting-db.js` (Financial Dashboard, owner-only),
`backend/xero-payroll-*.js` + `backend/onboarding-payroll-routes.js` (Payroll Automation, gated behind
the delegated `onboarding.payroll` permission). Both guarded, both unit-tested green.

## Start here

1. Connect a Xero **sandbox** organisation as the owner role and confirm the Finance tab renders real
   figures (income, expenses, outstanding/late invoices, tax) rather than placeholder data.
2. Separately, run one real payroll push to the same sandbox org end to end and confirm the figures
   land correctly inside Xero.
3. `tests/integration/onboarding-payroll-xero.itest.js` ran clean alone tonight (8/8) — earlier nights'
   deadlock/truncate races came from a concurrent nightly-audit process sharing the same `DB_NAME`, not
   a real failure. Keep running it alone.
4. Log both walkthroughs in `docs/qa/BROWSER_QA_RESULTS.md`.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry proving a real Xero connection renders correct dashboard
figures and a real payroll push succeeds. Evidence label moves to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

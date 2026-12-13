/opal-feature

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

`backend/accounting-routes.js`, `backend/finance-routes.js`,
`backend/onboarding-payroll-routes.js`, `backend/xero-api.js`,
`backend/xero-payroll-sync.js`, the Finance tab in
`frontend/current/mockup_v3.html` (owner-only) plus `finance.js`. Backed
by 7 passing unit suites (79 tests) and 4 passing integration suites
(39 tests) tonight.

## Start here

This is not a build task for either checklist item — the Financial
Dashboard and the Xero payroll sync both already exist and are tested.
Log in as the practice owner on staging, connect (or confirm the
connection to) Xero, open the Finance tab and check the dashboard's
figures against a known invoice, then open the onboarding payroll-setup
screen for an in-progress employee record and confirm it reads/writes
Xero correctly. Record both in `docs/qa/BROWSER_QA_RESULTS.md` — the
existing entry there only checked that the Accounting tab is hidden from
non-owners, never the figures or the payroll screen.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or `e2e/` spec) that
exercises the Finance dashboard's real figures and the payroll-setup
screen with a live or realistically-mocked Xero connection. That moves
this feature from `tab-unproven` to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

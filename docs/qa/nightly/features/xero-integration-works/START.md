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
(not yet written in the tracker)

## Where it lives today
- backend/accounting-routes.js, accounting-db.js, accounting-exceptions.js, finance-routes.js
- backend/xero-api.js, xero-sync.js, xero-payroll-api.js, xero-payroll-connection.js, xero-payroll-db.js, xero-payroll-mapping.js, xero-payroll-sync.js
- backend/onboarding-payroll-routes.js (requirePermission('onboarding.payroll'))
- frontend/current/finance.js / finance.css — FINANCE TAB (mockup_v3.html:5878, owner-only, data-owner-only="1")

## Start here
- Open backend/xero-api.js and backend/accounting-routes.js — the OAuth client and scope handling were just fixed tonight (3d63d14) but never exercised live.
- Follow the existing Xero sandbox setup doc (if any under docs/), connect one real/sandbox Xero org from the owner-only Accounting tab, and confirm `connected:true` is returned by GET /api/accounting/xero/status.
- Record the result (pass/fail, what you saw) as a new row in docs/qa/BROWSER_QA_RESULTS.md, following the existing row-H pattern.
- Only once that is proven, start on the two open tracker tasks (Financial Dashboard, Payroll Automation) — both already have working backend code and tests to build the UI against.

## Done means
A completed live Xero sandbox OAuth connection confirmed from the Accounting/Finance tab, recorded in docs/qa/BROWSER_QA_RESULTS.md, reaching evidence label proven.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

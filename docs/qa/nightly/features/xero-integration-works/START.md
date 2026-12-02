/opal-critical

**Idea**
Xero Integration Works

**Why**
(not yet written in the tracker)

**Who uses it**
(not yet written in the tracker)

**What they see**
(not yet written in the tracker)

**What should happen**
(not yet written in the tracker)

**Outcome**
(not yet written in the tracker)

**Decisions**
(not yet written in the tracker)

**Task: Financial Dashboard (todo)**
"Want to create a finance dashboard on the owner portal that has all the
expenses, income, revenue, outstanding invoices, late invoices, accumulated
tax and any other useful metrics. Combination of Xero API and internal
invoicing that will form this dashboard. This will only be accessible on the
owner portal."

**Task: Payroll Automation (todo)**
"From stage 2 — we should have all the necessary info to trigger the payroll
automation which includes gathering the data from the documents, collating it
in the format that the Xero API requires and then transferring it to Xero via
API. Need to integrate the company secure connection to the portal so that
Xero can work."

## Where it lives today

`backend/accounting-routes.js` / `accounting-db.js` (Xero OAuth, sync,
candidates), `backend/finance-routes.js` / `finance-db.js` / `finance-flags.js`
(the actual Financial Dashboard route + payroll overview + invoicing summary),
`backend/xero-payroll-*.js` and `backend/onboarding-payroll*.js` (the Payroll
Automation pipeline), `frontend/current/finance.js` + the Finance tab in
`mockup_v3.html`. See `docs/qa/nightly/features/xero-integration-works/STATUS.md`
for the full file list and test results — most of both tasks already exists,
is guarded owner-only, and has passing unit + integration tests.

## Start here

Both tracker tasks say `todo`, but the code disagrees — treat this as a
"close the gap" task, not a build-from-scratch one. Open
`backend/finance-routes.js` and compare its dashboard metrics (revenue,
recurring bills, P&L) against the tracker's wishlist (outstanding/late
invoices, accumulated tax) — add what's missing to `finance-db.js`'s
`computeFinancials`, following the existing aggregate pattern there. For
Payroll Automation, read `backend/onboarding-payroll-routes.js`'s
sync/approve/retry flow and confirm it covers "gathering data from the
documents … transferring it via API" end to end; if a step is still manual,
that's the real remaining work, not a new connection.

## Done means

`npx jest tests/finance-routes.test.js` and
`DB_NAME=<your_session>_test DB_PASSWORD=audit npx jest --config
jest.integration.config.js tests/integration/finance-routes.itest.js
--runInBand` still pass after the change, and the specific dashboard metric or
payroll step you added has its own new test. Evidence label should move from
`needs-refinement` to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

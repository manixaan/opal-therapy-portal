/opal-critical

**Idea:** Xero Integration Works

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

(No decisions recorded.)

Tracker task notes, verbatim — **Financial Dashboard**: "Want to create a finance dashboard on the
owner portal that has all the expenses, income, revenue, oustanding invoices, late invoices,
accumulated tax and any other USEFUL metrics. Combination of xero API and internal invoicing that
will form this dashboard. This will only be accessible on the owner portal." **Payroll Automation**:
"we should have all the necessary info to trigger the payroll automation which includes gathering
the data from the documents, collating it in the format that the xero API requires and then
transferring it to XERO via API."

## Where it lives today

`backend/accounting-routes.js`, `backend/finance-routes.js`, `backend/xero-api.js`,
`backend/xero-payroll-*.js`. 111 tests pass; the gap is a live connection, not missing code.

## Start here

This is accounting/Xero — CRITICAL level. As the owner in staging (or a Xero sandbox org), go to
Settings → Accounting and connect a real Xero organisation through
`GET /api/accounting/xero/connect`. Confirm the callback completes, the connection survives a token
refresh (`POST /api/accounting/xero/refresh`), and the dashboard
(`GET /api/accounting/dashboard`) shows real data. Record the result as a new row in
`docs/qa/BROWSER_QA_RESULTS.md`'s Accounting section. Only after a connection is proven live should
Payroll Automation be built further.

## Done means

A real Xero connection stays connected through a token refresh cycle, recorded in
`docs/qa/BROWSER_QA_RESULTS.md`. Evidence label reaches `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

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
(not yet written in the tracker)

## Task notes (verbatim, from the tracker)
### Financial Dashboard
Want to create a finance dashboard on the owner portal that has all the expenses, income, revenue, oustanding invoices, late invoices, accumulated tax and any other USEFUL metrics. Combination of xero API and internal invoicing that will form this dashboard. This will only be accessible on the owner portal

### Payroll Automation
From stage 2 - we should have all the necessary info to trigger the payroll automation which includes gathering the data from the documents, collating it in the format that the xero API requires and then transferring it to XERO via API. Need to intergate the company secure connection to the portal so that XERO can work. Be worth understanding the requirements and what can be automated and what needs to be manually done. FInd the API handbook or dictionary from xero and then upload that to claude and ask the limiations and features we could have

## Where it lives today
- Financial Dashboard: backend/accounting-routes.js (mounted server.js:671; webhook :670), backend/accounting-db.js, backend/accounting-exceptions.js, backend/xero-api.js, backend/xero-sync.js, backend/xero-payroll-{api,connection,db,mapping,sync}.js, 'ACCOUNTING TAB' (mockup_v3.html:5821) and a separate 'FINANCE TAB' (mockup_v3.html:5911, added 427a063 2026-09-17)
- Payroll Automation: backend/onboarding-payroll-routes.js (mounted server.js:593)

## Start here
Code and tests for both tasks already pass. The open item is purely a browser-proof: walk the Finance tab (mockup_v3.html:5911) as the owner against a local or staging build — view the dashboard, run payroll automation once — and log it as a new section in docs/qa/BROWSER_QA_RESULTS.md, since only the older Accounting tab was ever checked.

## Done means
A new docs/qa/BROWSER_QA_RESULTS.md entry records the Finance tab walkthrough, and Financial Dashboard's evidence label reaches proven.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

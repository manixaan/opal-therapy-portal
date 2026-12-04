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

(No decisions recorded on this feature.)

## Where it lives today

Financial Dashboard: `backend/finance-routes.js` + `frontend/current/
finance.js` (Finance tab, owner-only). Payroll Automation:
`backend/onboarding-payroll-routes.js` + `backend/xero-payroll-*.js`
(payroll-setup panel inside the onboarding journey). Both are built,
guarded (`requireRole('owner')` / `requirePermission('onboarding.
payroll')`) and fully covered by passing tests. Neither has ever been
through a browser or E2E check — see STATUS.md.

## Start here

Log in as the owner on staging, open the Finance tab, view the dashboard
figures, then open an onboarding record's payroll-setup panel and walk
through it once (no need to actually run payroll against real Xero — a
dry walkthrough is enough to prove the page renders and the dashboard
figures load). Log the result as a new dated section in `docs/qa/
BROWSER_QA_RESULTS.md`.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry covering the Finance tab and the
payroll-setup panel exists and passes; evidence label moves from
`tab-unproven` to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

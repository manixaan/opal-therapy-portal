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
Both named tasks are already built: the Financial Dashboard lives in
`backend/accounting-routes.js` / `backend/xero-api.js` behind the owner-only
Accounting/Finance tabs, and Payroll Automation lives in
`backend/onboarding-payroll-routes.js` / `backend/xero-payroll-*.js` inside
the onboarding journey. Both are covered by passing unit and integration
tests. The Financial Dashboard side already has a manual browser-QA entry
(`docs/qa/BROWSER_QA_RESULTS.md`, section H); the payroll setup screen does
not.

## Start here
This is a verification gap, not a build gap. Walk through the onboarding
payroll-setup screen (reached from `/api/onboarding/journey/records/:id/
payroll-setup` — see `backend/onboarding-payroll-routes.js`) as an owner
account, confirm the health/reference/sync/retry actions render and behave
as the existing integration test `tests/integration/onboarding-payroll-
xero.itest.js` expects, then add an entry to
`docs/qa/BROWSER_QA_RESULTS.md` in the same style as section H. This is
CRITICAL-level work (accounting/Xero) — run under `/opal-critical`, and do
not make a real Xero connection.

## Done means
Evidence label reaches `proven` once a `docs/qa/BROWSER_QA_RESULTS.md`
entry (or an E2E spec) for the payroll-setup screen exists alongside the
already-passing `tests/integration/onboarding-payroll-xero.itest.js`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

/opal-critical

## Idea
(not yet written in the tracker — the card's `idea` field is empty; the title is "Xero Integration Works")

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

Financial Dashboard: `backend/accounting-routes.js` (`/api/accounting/dashboard` and the rest of the Xero/accounting API, owner-only), `backend/xero-api.js`, `backend/xero-sync.js`, and the Finance tab in `frontend/current/mockup_v3.html` (`#view-finance`, Dashboard/Payroll/Invoicing sub-nav).

Payroll Automation: `backend/onboarding-payroll-routes.js` (gated by `requirePermission('onboarding.payroll')`), `backend/xero-payroll-*.js`, and the payroll-setup panel inside `frontend/current/onboarding-journey.js`.

Both are built, correctly owner/permission-gated, and pass every targeted unit and integration test (Xero itself mocked in tests — no live credentials used).

## Start here

Nothing to build — this is a verification gap, not a missing feature. As the owner, in a browser against staging:
1. Open the **Finance** tab (not the older Accounting tab) and click through Dashboard → Payroll → Invoicing sub-nav.
2. Open an onboarding journey record that has reached payroll setup and walk the payroll-setup panel (`onboarding-journey.js`) end to end.
3. Log the result in `docs/qa/BROWSER_QA_RESULTS.md` (it is 4+ months stale and only ever covered the old Accounting tab).
Copy the owner-login pattern already used for the Accounting tab checks in `e2e/tests/portal.spec.js` if adding an automated check instead of a manual one.

## Done means

A browser QA entry or a new `e2e/tests` spec that actually opens `#view-finance` and the payroll-setup panel as the owner and asserts they render real data (not just that they're hidden from other roles). That moves this from `tab-unproven` to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

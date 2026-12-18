/opal-critical

**Idea**: Xero Integration Works

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim (titles only, no further detail recorded):**
- "Financial Dashboard"
- "Payroll Automation"

## Where it lives today
`backend/accounting-routes.js` + `backend/xero-api.js` (OAuth connect),
`backend/finance-routes.js` + `frontend/current/finance.js` (dashboard),
`backend/onboarding-payroll-routes.js` + `backend/xero-payroll-*.js`
(payroll). All guarded (owner-only / `onboarding.payroll` permission) and
unit/integration-tested. CRITICAL-level — financial data and a real
external OAuth connection — use `/opal-critical`.

## Start here
Log in as owner, connect a real Xero sandbox org through the Accounting
tab's OAuth flow (`backend/accounting-routes.js`), confirm the Finance tab
(`frontend/current/finance.js`) renders real figures, then run one real
payroll push via the onboarding payroll-setup step (`backend/onboarding-
payroll-routes.js`, `backend/xero-payroll-*.js`). Log a dated result in
`docs/qa/BROWSER_QA_RESULTS.md`.

## Done means
A dated `docs/qa/BROWSER_QA_RESULTS.md` entry showing a connected sandbox
org, real figures on the Finance tab, and one completed real payroll push.
That moves this feature from `tab-unproven` to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

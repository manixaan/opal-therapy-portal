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

(none recorded in the tracker)

**Where it lives today**

`backend/finance-routes.js` + `accounting-routes.js` (Financial
Dashboard), `backend/xero-payroll-{api,connection,db,mapping,sync}.js` +
`onboarding-payroll-routes.js` (Payroll Automation). Owner-only,
guarded, audited (every state-changing action writes a `finance.*`
audit row). Unit + integration tests pass — see STATUS.md. Flagged
CRITICAL because this touches real money and Xero's own ledger.

**Start here**

Connect a Xero SANDBOX org (never production) as owner and confirm the
Finance tab (`frontend/current/finance.js`) renders real figures from
`finance-routes.js`'s dashboard/payroll-overview endpoints. Separately,
test one payroll sync through `xero-payroll-sync.js` and confirm it
reaches the sandbox Xero org correctly. Also resolve with the team
whether the invoice-push work (handled elsewhere in the invoicing
subsystem) belongs on this card or a different one.

**Done means**

A logged result of real figures rendering from a connected Xero sandbox,
and one real payroll push completing, with `finance-routes.itest.js` and
`onboarding-payroll-xero.itest.js` staying green. Evidence label should
then move from `tab-unproven` to `proven`.

Tracker: 3d5da727-ee76-4195-8954-2a6486844d77

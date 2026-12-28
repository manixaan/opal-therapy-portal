# Xero Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **built-untested**
Addressed since the last audit (2026-12-27): no — zero commits touch any Xero/accounting/payroll file since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/accounting-routes.js` (Xero connect/sync/reconciliation/invoicing/contacts, 26 endpoints) and `backend/finance-routes.js` (owner Finance dashboard/payroll-overview/invoicing-summary, 5 endpoints).
- `backend/accounting-db.js`, `accounting-exceptions.js`, `xero-api.js`, `xero-sync.js`, `xero-payroll-api.js`, `xero-payroll-connection.js`, `xero-payroll-db.js`, `xero-payroll-mapping.js`, `xero-payroll-sync.js`, `backend/onboarding-payroll-routes.js` (the actual payroll push path: `POST /Employees`, configure, pay template, via `requirePermission('onboarding.payroll')`).
- Frontend: Accounting tab inline in `mockup_v3.html` (`#view-accounting`); Finance tab via `frontend/current/finance.js/.css` (`#view-finance`).

## Guard check
Pass. `const ownerOnly = [requireAuth, requireRole('owner')]` on every `/api/accounting/*` and `/api/finance/*` route. The OAuth callback (`GET /api/accounting/xero/callback`) can't carry role middleware since it's a Xero redirect target, but the handler itself checks `req.user?.role !== 'owner'` and validates the OAuth `state` param (CSRF) before doing anything — equivalent protection, confirmed by reading the code. `onboarding-payroll-routes.js` requires the delegated `onboarding.payroll` permission. `node --check` clean on all 9 files; no TODO/FIXME.

## Tests run tonight
- `npx jest tests/finance-flags.test.js tests/finance-routes.test.js tests/onboarding-payroll.test.js tests/xero-payroll-api.test.js tests/xero-payroll-mapping.test.js tests/xero-payroll-sync.test.js tests/xero-scopes.test.js` → **7 suites, 79 passed**.
- `DB_NAME=therapy_scheduler_audite DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/accounting-phase2.itest.js tests/integration/accounting-routes.itest.js tests/integration/finance-routes.itest.js tests/integration/onboarding-payroll-xero.itest.js --runInBand` → **4 suites, 39 passed**. Live Xero calls correctly stub/skip with "xero offline in test" rather than attempting a real connection.
- Same results as every prior night back to when this subsystem last changed — re-confirmed, not assumed.

## Tab coverage
`docs/qa/BROWSER_QA_RESULTS.md` entries H/J exercise the owner-only Accounting tab in a real browser: therapist/read-only get the tab and `/api/accounting/*` hidden/403; owner gets the tab with `data-owner-only="1"` and every write flag (`xeroWrite`, `draftInvoiceCreate`) false because **no Xero connection was attempted and no write action was exercised**. That proves the access control; it does not prove live figures render correctly or that a payroll push reaches Xero.

## Open tracker tasks
- Financial Dashboard — todo (6 checklist items, all unchecked)
- Payroll Automation — todo (6 checklist items, all unchecked)

## Commits in the window
None since the last audit (2026-12-27); none since 2026-12-17 — the 38 commits in the last 14 days are entirely induction content and FCA/templates work.

## Disagreement with tracker
None in the "tracker claims more than the evidence" direction. If anything the gap runs the other way: the tracker's next_action reads as if nothing exists yet ("Connect a Xero sandbox org... test a real payroll push"), but there's a complete, guarded, heavily-tested dashboard and payroll-sync pipeline already built. Kept at `built-untested` rather than `proven` because every test here runs against mocked Xero calls only — this code has never run against a real connected Xero org, which is a step below "tested but no browser proof." CRITICAL-level work (accounting/Xero, real money) — any follow-up should stay at that level, and a live sandbox connection needs the user's explicit sign-off before anyone attempts it.

# Xero Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **built-untested**
Addressed since the last audit (2026-12-30): no — zero commits touch any Xero/accounting/payroll file since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/accounting-routes.js` (Xero connect/sync/reconciliation/invoicing/contacts, 26 endpoints) and `backend/finance-routes.js` (owner Finance dashboard/payroll-overview/invoicing-summary, 5 endpoints).
- `backend/accounting-db.js`, `accounting-exceptions.js`, `xero-api.js`, `xero-sync.js`, `xero-payroll-api.js`, `xero-payroll-connection.js`, `xero-payroll-db.js`, `xero-payroll-mapping.js`, `xero-payroll-sync.js`, `backend/onboarding-payroll-routes.js`.
- Frontend: Accounting tab inline in `mockup_v3.html` (`#view-accounting`); Finance tab via `frontend/current/finance.js/.css` (`#view-finance`).

## Guard check
Pass. `const ownerOnly = [requireAuth, requireRole('owner')]` on every `/api/accounting/*` and `/api/finance/*` route. The Xero OAuth callback checks `req.user?.role !== 'owner'` and validates the OAuth `state` param before doing anything. `onboarding-payroll-routes.js` requires the delegated `onboarding.payroll` permission. `node --check` clean on all 9 files.

## Tests run tonight (re-run fresh, 2027-01-01)
- `npx jest tests/finance-flags.test.js tests/finance-routes.test.js tests/onboarding-payroll.test.js tests/xero-payroll-api.test.js tests/xero-payroll-mapping.test.js tests/xero-payroll-sync.test.js tests/xero-scopes.test.js` → **7 suites, 79 passed**.
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/accounting-phase2.itest.js tests/integration/accounting-routes.itest.js tests/integration/finance-routes.itest.js tests/integration/onboarding-payroll-xero.itest.js --runInBand` → **4 suites, 39 passed** (part of tonight's combined 25-suite/352-test batch). Live Xero calls correctly stub/skip with "xero offline in test" rather than attempting a real connection.

## Tab coverage
`docs/qa/BROWSER_QA_RESULTS.md` entries H/J exercise the owner-only Accounting tab: therapist/read-only get the tab and `/api/accounting/*` hidden/403; owner gets the tab with every write flag false because no Xero connection was attempted.

## Open tracker tasks
- Financial Dashboard — todo (6 checklist items, all unchecked)
- Payroll Automation — todo (6 checklist items, all unchecked)

## Commits in the window
None since the last audit (2026-12-30); none since 2026-12-17.

## Disagreement with tracker
None in the "tracker claims more than the evidence" direction. There's a complete, guarded, heavily-tested dashboard and payroll-sync pipeline already built. Kept at `built-untested` rather than `proven` because every test runs against mocked Xero calls only — never against a real connected Xero org. CRITICAL-level work (accounting/Xero, real money) — any follow-up should stay at that level, and a live sandbox connection needs the user's explicit sign-off first.

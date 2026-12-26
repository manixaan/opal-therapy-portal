# Xero Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **built-untested**
Addressed since the last real audit (2026-12-24): no — zero commits touch any Xero/accounting/payroll file since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/accounting-routes.js` (older Accounting tab: Xero connect/sync/reconciliation/invoicing/contacts, 26 endpoints) and `backend/finance-routes.js` (newer owner Finance dashboard/payroll-overview/invoicing-summary, 5 endpoints).
- `backend/accounting-db.js`, `accounting-exceptions.js`, `xero-api.js`, `xero-sync.js`, `xero-payroll-api.js`, `xero-payroll-connection.js`, `xero-payroll-db.js`, `xero-payroll-mapping.js`, `xero-payroll-sync.js`.
- Frontend: Accounting tab inline in `mockup_v3.html` (`#view-accounting`, several sub-sections "Coming soon"); newer Finance tab via `frontend/current/finance.js/.css` (`#view-finance`).

## Guard check
Pass. `const ownerOnly = [requireAuth, requireRole('owner')]` on every `/api/accounting/*` route; `onboarding-payroll-routes.js` requires the delegated `onboarding.payroll` permission (not in any role's defaults except owner). The OAuth callback uses `requireAuth` at router level plus an explicit inline owner check, OAuth-state CSRF validation and audit logging inside the handler.

## Tests and results (re-run fresh tonight)
- `npx jest tests/finance-flags.test.js tests/finance-routes.test.js tests/onboarding-payroll.test.js tests/xero-payroll-api.test.js tests/xero-payroll-mapping.test.js tests/xero-payroll-sync.test.js tests/xero-scopes.test.js` → **7 suites, 79 passed**
- `npx jest --config jest.integration.config.js tests/integration/accounting-phase2.itest.js tests/integration/accounting-routes.itest.js tests/integration/finance-routes.itest.js tests/integration/onboarding-payroll-xero.itest.js --runInBand` (isolated DB, run serially) → **4 suites, 39 passed**

## Open tracker tasks
- Financial Dashboard — todo (6 checklist items: metrics decision, Xero connection check, data-gathering, page build, display, accuracy test)
- Payroll Automation — todo (6 checklist items: Xero docs review, field decision, secure connection, data reshaping, send+confirm, full test run)

## Commits in the window
None since the real last audit (2026-12-24); none since 2026-12-17.

## Disagreement with tracker
None. Matches the established "built-untested" classification — distinct from `tab-unproven` because every test here runs against mocked Xero calls only; this code has never run against a real connected Xero org at all, which is a step below "tested but no browser proof" and is why this card is tracked as built-untested rather than tab-unproven. `docs/qa/BROWSER_QA_RESULTS.md` confirms only a disconnected-state walkthrough was ever logged; no real Xero write has been exercised. CRITICAL-level work (accounting/Xero) — any follow-up should stay at that level.

## Note for whoever runs this next
`tests/integration/onboarding-payroll-xero.itest.js` and `tests/integration/finance-routes.itest.js` both run clean when run alone — avoid sharing a `DB_NAME` with other integration-test work.

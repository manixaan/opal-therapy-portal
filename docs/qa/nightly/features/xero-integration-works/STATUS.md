# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed since the last audit (2026-12-23): no
- Created (any code exists): yes

## Located files

- `backend/accounting-routes.js`, `backend/accounting-db.js`, `backend/accounting-exceptions.js`
- `backend/xero-api.js`, `backend/xero-sync.js`
- `backend/xero-payroll-api.js`, `backend/xero-payroll-sync.js`, `backend/xero-payroll-mapping.js`,
  `backend/xero-payroll-connection.js`, `backend/xero-payroll-db.js`
- `backend/onboarding-payroll-routes.js`
- `mockup_v3.html` Finance tab — confirmed owner-only in the markup itself

## Guard

Every `/api/accounting/*` route uses `ownerOnly = [requireAuth, requireRole('owner')]`. Payroll routes
in `onboarding-payroll-routes.js` require the delegated `onboarding.payroll` permission, which per
CLAUDE.md is not in any role's defaults except owner. Re-checked tonight — unchanged.

## Tests and results (re-run fresh tonight, 2026-12-24)

- `npx jest tests/finance-flags.test.js tests/finance-routes.test.js tests/onboarding-payroll.test.js
  tests/xero-payroll-api.test.js tests/xero-payroll-mapping.test.js tests/xero-payroll-sync.test.js
  tests/xero-scopes.test.js` → pass (79/79)
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
  tests/integration/finance-routes.itest.js --runInBand` → pass (3/3, run alone/clean tonight)
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
  tests/integration/onboarding-payroll-xero.itest.js --runInBand` → **pass (8/8)**, run alone/clean
  tonight. Previously flagged "inconclusive" on nights it ran concurrently with other integration
  suites sharing the same `DB_NAME` — a clean serial run resolves that; this is real evidence, not a
  label change (still `built-untested`, since it has never run against a real connected Xero org).

## Open tasks from the tracker

"Financial Dashboard" — all 6 checklist items `todo` (metrics decision, Xero connection check,
data-gathering, page build, display, accuracy test). "Payroll Automation" — all 6 checklist items
`todo` (Xero docs review, field decision, secure connection, data reshaping, send+confirm, full test
run).

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch any Xero/accounting/payroll
file since 2026-12-17.

## Disagreement

No — matches the tracker's own prior read. `docs/qa/BROWSER_QA_RESULTS.md` confirms only a
disconnected-state walkthrough was ever logged for this area; no real Xero write has been exercised.

## Note for whoever runs this next

`tests/integration/onboarding-payroll-xero.itest.js` and `tests/integration/finance-routes.itest.js`
both run clean when run alone — avoid running them alongside other integration-test work sharing the
same `DB_NAME`.

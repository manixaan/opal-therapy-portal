# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed since the last audit (2026-12-22): no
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
CLAUDE.md is not in any role's defaults except owner.

## Tests and results

- `npx jest tests/finance-flags.test.js tests/finance-routes.test.js tests/onboarding-payroll.test.js
  tests/xero-payroll-api.test.js tests/xero-payroll-mapping.test.js tests/xero-payroll-sync.test.js
  tests/xero-scopes.test.js` → pass (79/79)
- `tests/integration/finance-routes.itest.js` → pass on a clean retry (11/11); first attempt hit a
  Postgres deadlock from a concurrent nightly-audit process sharing the same test database, not a code
  defect.
- `tests/integration/onboarding-payroll-xero.itest.js` → **inconclusive**. Every attempt hit either a
  shared-database deadlock or a truncate-mid-test race, a different test failing each time — this is
  the same shared-`DB_NAME` contention noted above, not a reported failure. Needs an isolated, serial
  re-run before anyone treats a result from it as real.

## Open tasks from the tracker

"Financial Dashboard" — all 6 checklist items `todo` (metrics decision, Xero connection check,
data-gathering, page build, display, accuracy test). "Payroll Automation" — all 6 checklist items
`todo` (Xero docs review, field decision, secure connection, data reshaping, send+confirm, full test
run).

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

None. No commit since 2026-12-09 touches any Xero/accounting/payroll file.

## Disagreement

No — matches the tracker's own prior read. `docs/qa/BROWSER_QA_RESULTS.md` confirms only a
disconnected-state walkthrough was ever logged for this area; no real Xero write has been exercised.

## Note for whoever runs this next

`tests/integration/onboarding-payroll-xero.itest.js` should be re-run alone, not alongside other
integration-test runs, to get a trustworthy pass/fail before relying on it.

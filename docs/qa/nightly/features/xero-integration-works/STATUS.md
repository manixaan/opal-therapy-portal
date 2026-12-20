# Xero Integration Works

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** built-untested (both sub-features — see split below)
**Addressed this window:** no (the core Xero/Finance files have 0 commits in
the last 14 days; a related but distinct file, `backend/billing/xero-invoice-push.js`
— NDIS invoice→Xero sync, not payroll/dashboard — changed 3 times this window)
**Created (any code exists):** yes, for both sub-features

## Located

- Routes: `backend/accounting-routes.js` (Xero connect/sync/reconciliation/pricing, owner-only), `backend/finance-routes.js` (Financial Dashboard: `/api/finance/dashboard`, `/api/finance/payroll/overview`, owner-only), `backend/onboarding-payroll-routes.js` (Payroll Automation — pushes payroll setup to Xero via `xero-payroll-api.js`/`xero-payroll-sync.js`/`xero-payroll-mapping.js`)
- Data access: `backend/xero-payroll-db.js`, `backend/xero-payroll-connection.js`
- Frontend: `mockup_v3.html` — `<!-- ACCOUNTING TAB (owner-only) -->` (L5831), `<!-- FINANCE TAB (owner-only) -->` (L5921). No dedicated payroll-push UI found beyond the onboarding journey screen.

## Guard check

Pass. `accounting-routes.js`/`finance-routes.js` use
`ownerOnly = [requireAuth, requireRole('owner')]` on every route (the file
header documents this contract explicitly). The one route without that
array, `GET /api/accounting/xero/callback`, is an OAuth redirect target
that manually checks `req.user?.role !== 'owner'` plus CSRF state —
correctly guarded, not a defect. `onboarding-payroll-routes.js` nests
under `requireAuth` and every payroll-setup route additionally requires
`requirePermission('onboarding.payroll')` (a delegated permission no role
holds by default except owner).

## Tests and results

- `node --check`: clean on all 10 located files.
- Unit — `tests/finance-flags.test.js`, `finance-routes.test.js`,
  `xero-payroll-api.test.js`, `xero-payroll-mapping.test.js`,
  `xero-payroll-sync.test.js`, `xero-scopes.test.js`,
  `onboarding-payroll.test.js`: **all pass** (weekly full unit run).
- Integration — `tests/integration/accounting-phase2.itest.js`,
  `accounting-routes.itest.js`, `finance-routes.itest.js`,
  `onboarding-payroll-xero.itest.js`: **all pass** (weekly full
  integration run: 108/109 suites passed overall; the one failure is
  unrelated — see Professional Development's STATUS.md).

## TODO/FIXME

None found in any located file.

## Why `built-untested`, not `proven`

Both "Financial Dashboard" and "Payroll Automation" are built with real
unit + integration coverage (presumably mocking Xero), but neither has ever
been run against a **live Xero sandbox or org**, and no E2E spec covers
either. `docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01) flow H confirms
`connected:false`, no write exercised, tab visible/owner-gated — that
finding still looks accurate since the gating code has not changed since.
This matches the tracker's own next_action: "Connect a Xero sandbox org as
owner, confirm the Finance tab renders real figures, and test a real
payroll push."

## Open tracker tasks

- "Financial Dashboard" — `todo`, full checklist unstarted (confirm exact
  metrics, check live Xero connection, build the page, test with real
  figures).
- "Payroll Automation" — `todo`, full checklist unstarted (learn Xero's API
  limits, confirm secure connection, run one real payroll end to end).

## Disagreement

None.

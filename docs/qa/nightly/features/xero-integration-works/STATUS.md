# Xero Integration Works

Re-verified independently tonight, 2026-12-13 (Sunday UTC). `develop` is at
the exact same commit (`5bcac10`) as the 2026-12-12 audit — zero commits
landed in between, so this is a quiet-night re-check of unchanged code, not
new work. Every finding below was re-derived fresh tonight (re-located the
code, re-ran the guard check, re-ran every test file) rather than copied
forward; the result matches 2026-12-12's label exactly.

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in change window (since 2026-12-12): no
- Created (any code at all): yes

## What this looked like in the tracker

Idea/why/who/what fields are empty. Two tasks: "Financial Dashboard" (a
Finance page in the owner portal pulling Xero + Opal invoicing figures into
cards) and "Payroll Automation" (sending payroll data from the portal into
Xero).

## Located files

- Routes: `backend/accounting-routes.js` (Xero connect/callback/status,
  owner-only), `backend/finance-routes.js` (dashboard/payroll/invoicing,
  owner-only, read-only over Xero), `backend/onboarding-payroll-routes.js`
  (payroll setup inside the onboarding journey, gated by the delegated
  `onboarding.payroll` permission).
- Core logic: `backend/xero-api.js`, `backend/xero-sync.js`,
  `backend/xero-payroll-api.js`, `backend/xero-payroll-sync.js`,
  `backend/xero-payroll-mapping.js`, `backend/xero-payroll-connection.js`,
  `backend/xero-payroll-db.js`, `backend/accounting-db.js`,
  `backend/accounting-exceptions.js`, `backend/onboarding-payroll.js`.
- Frontend: Finance tab (`frontend/current/mockup_v3.html`, banner at
  line 5921, owner-only), `frontend/current/finance.js`; Accounting tab
  (line 5831) for the extraction-status view.
- Tests: `finance-flags.test.js`, `finance-routes.test.js`,
  `onboarding-payroll.test.js`, `xero-payroll-api.test.js`,
  `xero-payroll-mapping.test.js`, `xero-payroll-sync.test.js`,
  `xero-scopes.test.js`, plus integration files
  `accounting-phase2.itest.js`, `accounting-routes.itest.js`,
  `finance-routes.itest.js`, `onboarding-payroll-xero.itest.js`.

## Guard check

`accounting-routes.js` and `finance-routes.js` use `ownerOnly = [requireAuth,
requireRole('owner')]` on every route; the one exception
(`/api/accounting/xero/callback`, an OAuth redirect target that can't carry
query-string middleware cleanly) checks `req.user?.role !== 'owner'` inline
with its own 403 page — functionally equivalent, not a gap.
`onboarding-payroll-routes.js` gates every payroll-setup route behind the
delegated `requirePermission('onboarding.payroll')`, consistent with
`.claude/rules/backend-api.md`. No unguarded route found. `node --check` is
clean on every located file tonight; no TODO/FIXME in any of them.

## Tests run tonight

Integration tests used an isolated audit database
(`therapy_scheduler_auditB_test`, this worker's assigned suffix for tonight's
four-way parallel run).

| File | Kind | Result |
|---|---|---|
| tests/finance-flags.test.js | unit | pass |
| tests/finance-routes.test.js | unit | pass |
| tests/onboarding-payroll.test.js | unit | pass |
| tests/xero-payroll-api.test.js | unit | pass |
| tests/xero-payroll-mapping.test.js | unit | pass |
| tests/xero-payroll-sync.test.js | unit | pass |
| tests/xero-scopes.test.js | unit | pass |
| tests/integration/accounting-phase2.itest.js | integration | pass |
| tests/integration/accounting-routes.itest.js | integration | pass |
| tests/integration/finance-routes.itest.js | integration | pass |
| tests/integration/onboarding-payroll-xero.itest.js | integration | pass |

Totals: 7 unit suites / 79 tests passed; 4 integration suites / 39 tests
passed — identical counts to 2026-12-12.

## Recency

No commits since the 2026-12-12 audit (same `develop` commit, `5bcac10`).
Nothing in this subsystem has changed.

## Disagreement

Yes. Tracker stage is `idea`, but the Xero/accounting/payroll backend is
fully built, correctly owner-gated, and backed by passing unit and
integration tests. The gap is browser proof: `docs/qa/BROWSER_QA_RESULTS.md`
(2026-08-01) only checked that the Accounting tab is owner-gated and shows
Xero as disconnected — it never walked the Finance dashboard's figures, a
live Xero connection, or the onboarding payroll-setup screen, and it is
over 4 months old regardless. No `e2e/` spec covers any of this.

## Open tracker tasks

- Financial Dashboard (todo) — all 6 checklist items unticked; the page and
  its data-gathering already exist, so the open items are really "confirm
  it in the browser with real figures," not a build task.
- Payroll Automation (todo) — all 6 checklist items unticked; the Xero
  payroll sync and mapping modules already exist and are tested, but the
  checklist's framing ("learn what Xero needs", "set up the secure
  connection") suggests whoever wrote it may not know this already exists.

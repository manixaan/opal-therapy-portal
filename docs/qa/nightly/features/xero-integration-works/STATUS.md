# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any code found): yes
- Addressed in this change window (`5bcac10..5bcac10`, since the 2026-12-09
  audit — **zero commits**, nothing has landed on `develop` overnight): no

## Located files

Financial Dashboard:
- `backend/accounting-routes.js` — mounted at `/` in `backend/server.js` (owner-only module comment at line 669)
- `backend/accounting-db.js`, `backend/accounting-exceptions.js`
- `backend/xero-api.js`, `backend/xero-sync.js`
- Frontend: `FINANCE TAB (owner-only)` in `frontend/current/mockup_v3.html` (`#view-finance`, Dashboard/Payroll/Invoicing sub-nav)
- Legacy, separate: `ACCOUNTING TAB (owner-only)` in the same file (`#view-accounting`) — still live, still guarded, not the same page as Finance

Payroll Automation:
- `backend/onboarding-payroll-routes.js` — mounted via `app.use('/', require('./onboarding-payroll-routes'))`
- `backend/xero-payroll-api.js`, `backend/xero-payroll-connection.js`, `backend/xero-payroll-db.js`, `backend/xero-payroll-mapping.js`, `backend/xero-payroll-sync.js`
- Frontend: payroll-setup panel inside `frontend/current/onboarding-journey.js` (the Owner's onboarding journey record view)

## Guard check

- Every `accounting-routes.js` route uses `ownerOnly = [requireAuth, requireRole('owner')]`, except the Xero OAuth callback (`/api/accounting/xero/callback`), which is `requireAuth` only — correct, since it only completes a redirect handshake and does not expose data.
- Every `onboarding-payroll-routes.js` route sits behind `requireAuth` (router-level) plus `requirePermission('onboarding.payroll')` — the delegated onboarding permission CLAUDE.md flags as owner-default-only, applied per-route rather than role-only. No defect.

## Tests run tonight

Unit (`backend/`, no DB) — 7 files, 77 tests, all pass:
`finance-routes.test.js`, `finance-flags.test.js`, `xero-payroll-api.test.js`,
`xero-payroll-mapping.test.js`, `xero-payroll-sync.test.js`,
`xero-scopes.test.js`, `event-billing-status-routes.test.js`.

Integration (`DB_NAME=therapy_scheduler_audit_a`, Xero HTTP layer mocked
throughout — no live Xero credentials used) — 4 files, 39 tests, all pass:
`accounting-phase2.itest.js`, `accounting-routes.itest.js`,
`finance-routes.itest.js`, `onboarding-payroll-xero.itest.js`. This is a
wider sweep than the 2026-12-09 run (which covered 5 unit / 2 integration
files); every additional file picked up tonight also passes.

Not run: `wfa-accounts.itest.js`, `account-access-hardening.itest.js` (out
of scope for a nightly spot-check).

## Recency

Zero commits in the real window — `origin/develop` HEAD is still `5bcac10`,
identical to what the 2026-12-09 audit already examined. None of the files
above have changed since that audit.

## Tab evidence

No E2E spec and no browser QA record exercises the **Finance** tab.
`docs/qa/BROWSER_QA_RESULTS.md` is dated **2026-08-01** (over 4 months old)
and its one relevant row ("H — Accounting extraction status") tests the
older, separate **Accounting** tab only. `e2e/tests/portal.spec.js` has two
negative tests against the Accounting tab, again not Finance. Unchanged
from the 2026-12-09 finding.

## Disagreement

None — tracker stage is `idea`, the lowest possible stage, so it cannot
overstate the evidence. Worth flagging separately (not a disagreement by
the strict rule): the evidence is well beyond `idea` for both sub-pieces.

## Continuity note

Unchanged from the 2026-12-09 audit in every respect except a broader test
sweep (all newly-included files pass). No regression, no new finding.

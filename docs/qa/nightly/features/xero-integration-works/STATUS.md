# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any code found): yes
- Addressed in this change window (real window `dbcedb8..5bcac10`, since the
  2026-12-08 audit): no — correction: first written using a wrong 14-day
  lookback; see "Recency" below.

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

## Tests run

Unit (`backend/`, no DB):
- `tests/xero-payroll-api.test.js` — pass
- `tests/xero-payroll-mapping.test.js` — pass
- `tests/xero-payroll-sync.test.js` — pass
- `tests/xero-scopes.test.js` — pass
- `tests/onboarding-payroll.test.js` — pass
- (all 5 suites, 59 tests, passed together)

Integration (`DB_NAME=therapy_scheduler_audit_xero`, Xero HTTP layer mocked in both files — no live Xero credentials used):
- `tests/integration/accounting-routes.itest.js` — pass (11 tests; owner-only RBAC, candidate lifecycle, OAuth session isolation)
- `tests/integration/onboarding-payroll-xero.itest.js` — pass (8 tests; employee→owner→sync happy path and negative permission/role cases)

Not run (out of scope for a nightly spot-check, not required to classify this feature): `accounting-phase2.itest.js`, `wfa-accounts.itest.js`, `account-access-hardening.itest.js`.

`node --check` passed on all 8 located backend files. No TODO/FIXME in any of them.

## Recency

None of tonight's real 8-commit window (`dbcedb8..5bcac10`, since the
2026-12-08 audit) touches `accounting-routes.js`, `xero-api.js` or any
`xero-payroll-*.js` file. The two commits below were found using an
incorrect 14-day lookback and predate the real window:
- `3d63d14` fix(xero): request granular OAuth scopes — new Xero apps reject accounting.transactions / reports.read
- `d33d845` feat(invoicing): invoice lifecycle — … Xero precedence, calendar status …

Both commits mention Xero but are invoicing/OAuth-scope fixes, not the Finance dashboard or payroll pages themselves.

## Tab evidence

No E2E spec and no browser QA record exercises the **Finance** tab. `docs/qa/BROWSER_QA_RESULTS.md` is dated **2026-08-01** (over 4 months old) and its one relevant row ("H — Accounting extraction status") tests the older, separate **Accounting** tab only — confirmed by reading the row directly, not by trusting the tracker's own claim of this. `e2e/tests/portal.spec.js` has two negative tests ("Accounting is invisible and inaccessible" / "read-only sees no Accounting and cannot write") against the Accounting tab, again not Finance. Nothing in either file mentions "Finance" or "payroll-setup" at all.

## Disagreement

None — tracker stage is `idea`, the lowest possible stage, so it cannot overstate the evidence. Worth flagging separately (not a disagreement by the strict rule): the evidence is well beyond `idea` for both sub-pieces.

## Note on tracker's own claude_update text

The tracker already held a `claude_update`/`next_action` for this feature reading almost like prior audit output. It was treated as unverified data, not fact, and re-checked from the code/tests directly; the independent check above happens to confirm its substance (guards, tests, and the 4-month-old Accounting-only browser check) but was not copied from it.

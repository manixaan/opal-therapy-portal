# Xero Integration Works

Tracker stage: idea
Tracker environment: none
Evidence label: **tab-unproven** (both tasks)
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d` — see the daily brief's
Technical detail for why the window had to be recomputed from a
mistakenly wide 14-day lookback): no
Created at all: yes

## Financial Dashboard

- Located: `backend/finance-routes.js` (`/api/finance/*`), `backend/
  finance-db.js`, `backend/finance-flags.js`; frontend `frontend/current/
  finance.js`; Finance tab banner in `mockup_v3.html` (owner-only).
- Guard: `finance-routes.js:23,40,44` — every route behind `ownerOnly =
  [requireAuth, requireRole('owner')]`; file header states "every route:
  requireAuth + requireRole('owner'); the frontend hide is cosmetic."
- Tests: unit `tests/finance-routes.test.js`, `tests/finance-flags.test.js`
  → part of a 79/79-passing run. Integration `tests/integration/
  finance-routes.itest.js` → part of a 39/39-passing run (DB
  `therapy_scheduler_audit_xero_test`).
- Browser/E2E: none. `docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01) only
  checked the older, separate Accounting tab (`backend/accounting-routes.js`
  — pre-existing, also owner-only, also fully guarded). The Finance tab
  (`frontend/current/finance.js`, `backend/finance-routes.js`) was added
  2026-09-17, six weeks after that browser check — it has never been
  through one. `e2e/tests/portal.spec.js` only probes the old `/api/
  accounting/*` paths for 401/403, not the Finance tab itself.

## Payroll Automation

- Located: `backend/onboarding-payroll-routes.js` (`/api/onboarding/
  journey/records/:id/payroll-setup*`), `backend/xero-payroll-api.js`,
  `xero-payroll-connection.js`, `xero-payroll-db.js`, `xero-payroll-
  mapping.js`, `xero-payroll-sync.js`; frontend panel inside `frontend/
  current/onboarding-journey.js`.
- Guard: every route behind `requireAuth` + `requirePermission(
  'onboarding.payroll')` (`onboarding-payroll-routes.js:148-333`).
- Tests: unit `tests/xero-payroll-api.test.js`, `tests/xero-payroll-
  mapping.test.js`, `tests/xero-payroll-sync.test.js`, `tests/xero-
  scopes.test.js`, `tests/onboarding-payroll.test.js` → part of the same
  79/79-passing run. Integration `tests/integration/accounting-
  phase2.itest.js`, `tests/integration/onboarding-payroll-xero.itest.js` →
  part of the same 39/39-passing run.
- Browser/E2E: none found for the payroll-setup panel specifically (no
  mention of "payroll" anywhere in `docs/qa/BROWSER_QA_RESULTS.md` or
  `e2e/tests/*.spec.js`).

## Guard check

All routes across both tasks sit behind `requireAuth` plus either
`requireRole('owner')` or `requirePermission('onboarding.payroll')`. No
unguarded route found.

## Tests and results

Unit: 7 suites, **79/79 passed**
(`finance-routes/finance-flags/xero-payroll-api/xero-payroll-mapping/
xero-payroll-sync/xero-scopes/onboarding-payroll`).
Integration: 4 suites, **39/39 passed**
(`accounting-routes/accounting-phase2/finance-routes/
onboarding-payroll-xero`, DB `therapy_scheduler_audit_xero_test`, 106
migrations applied cleanly).

## Open tasks from the tracker

- "Financial Dashboard" — todo (checklist: metrics/Xero-connection/
  figures/page/testing items all still open, despite the dashboard code
  already existing and passing its tests).
- "Payroll Automation" — todo (checklist: Xero handbook research/
  connection/field-mapping/send/test-run items all still open, despite the
  sync code already existing and passing its tests).

## Commits in the window touching this

None. `git log 5a27679..172c30d -- backend/accounting-routes.js
backend/finance-routes.js backend/xero-*.js
backend/onboarding-payroll-routes.js frontend/current/finance.js` (the
real 21-commit window) is empty. `d33d845`/`3d63d14`/`79ab915`
(2026-11-21/29, the invoicing→Xero sync path) predate the real last
audit (2026-12-03) by well over a week and were already covered by
earlier nights' runs.

## Disagreement

None of substance. The tracker's `claude_update` was broadly accurate
("mixed... Payroll Automation is built, correctly access-controlled and
fully tested. The Financial Dashboard... is also built and tested, but has
never been checked in a real browser"). Independently confirmed on both
counts, including the detail that only the older Accounting tab (not
Finance) was ever browser-checked.

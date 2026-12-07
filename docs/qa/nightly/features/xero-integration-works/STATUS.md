# Xero Integration Works

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-07 by re-reading the guards and re-running the tests fresh against commit `df80f88` — unchanged since 2026-12-05)
- Addressed this window (real window: `9e4a09b..df80f88`, 133 commits since the 2026-12-06 audit): **no** — every commit in the window touches invoicing/billing/timesheets/calendar/owner-cal work, not this feature's located files (see "Commits in this window" below)
- Created (any located code): **yes**

## Located

- Financial Dashboard: `backend/finance-routes.js` — every route `[requireAuth, requireRole('owner')]` (file header states the frontend hide is cosmetic, the backend check is the real one). Frontend: FINANCE TAB, owner-only nav button (`mockup_v3.html:4649`) and its `id="view-finance"` section banner (`mockup_v3.html:5912`), `frontend/current/finance.js`.
- Payroll Automation: `backend/onboarding-payroll-routes.js` — every `/api/onboarding/journey/records/:id/payroll-setup*` route `requirePermission('onboarding.payroll')`; backing logic in `backend/xero-payroll-api.js`, `xero-payroll-sync.js`, `xero-payroll-mapping.js`, `xero-payroll-connection.js`, `xero-payroll-db.js`.
- `backend/accounting-routes.js` — `[requireAuth, requireRole('owner')]` throughout; the OAuth callback route uses `requireAuth` alone but does its own inline `req.user?.role !== 'owner'` check (self-scoped by design, not a missing guard). This is the older, separate Accounting tab (`mockup_v3.html:5822`).

## Tests

- Unit: `finance-flags.test.js`, `finance-routes.test.js`, `onboarding-payroll.test.js`, `xero-payroll-api.test.js`, `xero-payroll-mapping.test.js`, `xero-payroll-sync.test.js`, `xero-scopes.test.js` — 7 suites, **79/79 pass**.
- Integration (`DB_NAME=therapy_scheduler_audit`): `accounting-phase2.itest.js`, `accounting-routes.itest.js`, `finance-routes.itest.js`, `onboarding-payroll-xero.itest.js` — 4 suites, **39/39 pass**.
- `node --check` on all located files: clean.

## Open tasks from the tracker

Both recorded tasks (Financial Dashboard, Payroll Automation) are `todo` — tracker bookkeeping only; the code behind both is built, guarded and tested (see Reason).

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work (an already-shipped subsystem, not one of the 13 tracker ideas) — none touch `finance-routes.js`, `accounting-routes.js`, `onboarding-payroll-routes.js` or the `xero-payroll-*` files.

## Reason

Both the Financial Dashboard and Payroll Automation are built, access-controlled and fully tested, but neither has ever been checked in a real browser — only the older, separate Accounting tab was, and that was months ago (`docs/qa/BROWSER_QA_RESULTS.md`, flow H).

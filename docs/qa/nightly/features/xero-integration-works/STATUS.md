# Xero Integration Works

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- Financial Dashboard: backend/finance-routes.js — every route is [requireAuth, requireRole('owner')] (file header states the frontend hide is cosmetic, the backend check is the real one). Frontend: FINANCE TAB, owner-only (mockup_v3.html:5921).
- Payroll Automation: backend/onboarding-payroll-routes.js — requirePermission('onboarding.payroll') per route; backend/xero-payroll-api.js, xero-payroll-sync.js, xero-payroll-mapping.js, xero-payroll-connection.js
- backend/accounting-routes.js — [requireAuth, requireRole('owner')]; older, separate Accounting tab

## Tests

- Unit: finance-flags, finance-routes, onboarding-payroll, xero-payroll-api, xero-payroll-mapping, xero-payroll-sync, xero-scopes — 79/79 pass
- Integration: tests/integration/accounting-phase2.itest.js, accounting-routes.itest.js, finance-routes.itest.js — 31/31 pass; onboarding-payroll-xero.itest.js — 218 (shared run with Portal Onboarding Workflow, includes payroll sync verification) — all pass

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

Both the Financial Dashboard and Payroll Automation are built, access-controlled and fully tested, but neither has ever been checked in a real browser — only the older, separate Accounting tab was, and that was months ago (docs/qa/BROWSER_QA_RESULTS.md, 2026-08-01, flow H).

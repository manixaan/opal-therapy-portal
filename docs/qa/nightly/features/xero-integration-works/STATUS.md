# Xero Integration Works

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: Financial Dashboard
- Classification: **tab-unproven** — Code and tests are solid, but the Finance tab (added 17 Sep, after the only browser QA run) has never been through browser QA or E2E — only the older, separate Accounting tab was checked, in August.
- Located files:
  - backend/accounting-routes.js (mounted server.js:671; webhook :670)
  - backend/accounting-db.js
  - backend/accounting-exceptions.js
  - backend/xero-api.js
  - backend/xero-sync.js
  - backend/xero-payroll-{api,connection,db,mapping,sync}.js
  - 'ACCOUNTING TAB' (mockup_v3.html:5821) and a separate 'FINANCE TAB' (mockup_v3.html:5911, added 427a063 2026-09-17)
- Guard check: All accounting-routes.js endpoints require requireAuth + requireRole('owner') except /api/accounting/xero/callback (requireAuth only — an OAuth redirect endpoint, acceptable).
- Tests:
  - unit — onboarding-payroll, xero-payroll-api, xero-payroll-mapping, xero-payroll-sync, xero-scopes (5 files): 59/59 pass
  - integration — accounting-phase2, accounting-routes, onboarding-payroll-xero (3 files): 36/36 pass (isolated database)
- Recency: No commits since the last audit (2026-12-02) touched this subsystem. 3d63d14 (29 Nov, Xero OAuth scope fix) and the invoicing-side Xero-copy commits (79ab915/0a17228/d33d845) all predate the last audit and were already covered by it.

## Task: Payroll Automation
- Classification: **needs-refinement** — Code is built, correctly guarded, and fully tested, but the tracker task is still todo.
- Located files:
  - backend/onboarding-payroll-routes.js (mounted server.js:593)
- Guard check: requireAuth + requirePermission('onboarding.payroll') throughout.
- Tests:
  - Covered by the same 59 unit + 36 integration tests above.
- Recency: No commits since the last audit touched this subsystem.

## Tracker tasks and status
- Financial Dashboard — status: `todo`
- Payroll Automation — status: `todo`

## Decisions recorded in the tracker
- (none recorded)


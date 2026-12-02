Feature: Xero Integration Works
Tracker stage: idea | Tracker environment: none
Evidence label: needs-refinement
Addressed in change window (2026-11-18 to 2026-12-02): yes
Created (any located code): yes — substantial

## Located

Backend:
- `backend/accounting-routes.js`, `backend/accounting-db.js`, `backend/accounting-exceptions.js`
  — Xero OAuth connect/callback/disconnect, sync, candidate review, draft-invoice
  creation (fail-closed flags), reconciliation, pricing rules, service mappings,
  contact mapping. Mounted in `backend/server.js` at line ~668.
- `backend/xero-api.js`, `backend/xero-sync.js` — low-level Xero API client/token refresh.
- `backend/finance-routes.js`, `backend/finance-db.js`, `backend/finance-flags.js`
  — owner-only, read-only finance portal: `/api/finance/status`,
  `/api/finance/dashboard` (the "Financial Dashboard" task), `/api/finance/payroll/overview`,
  `/api/finance/payroll/pay-runs/:id`, `/api/finance/invoicing/summary`. Mounted
  in `server.js` at line ~672.
- `backend/xero-payroll-api.js`, `backend/xero-payroll-connection.js`,
  `backend/xero-payroll-sync.js`, `backend/xero-payroll-mapping.js`,
  `backend/xero-payroll-db.js` — Xero Payroll AU custom connection, pay-run sync,
  mapping (the "Payroll Automation" task's Xero side).
- `backend/onboarding-payroll.js`, `backend/onboarding-payroll-routes.js`
  — gathers payroll data from onboarding records, approves/syncs it to Xero
  payroll (sync, retry, duplicate resolution, manual actions). This is most of
  task 2's "gathering data from documents … transferring it to Xero via API".
- Related but not this feature's core: `backend/invoicing-routes.js`,
  `backend/event-billing-status-routes.js` (NDIS/Splose invoicing, separately
  tracked billing surface that also writes to Xero).

Frontend:
- `frontend/current/finance.js`, `frontend/current/finance.css`
- `frontend/current/mockup_v3.html` — nav button `data-tab="finance"
  data-owner-only="1"` (~line 4629); `<!-- ============ FINANCE TAB (owner-only)
  ============ -->` (~line 5881); feature-flag display block (~line 9392).

Tests found:
- Unit: `tests/finance-routes.test.js`, `tests/finance-flags.test.js`,
  `tests/xero-payroll-api.test.js`, `tests/xero-scopes.test.js`,
  `tests/xero-payroll-mapping.test.js`, `tests/xero-payroll-sync.test.js`,
  `tests/onboarding-payroll.test.js`.
- Integration: `tests/integration/finance-routes.itest.js`,
  `tests/integration/accounting-routes.itest.js`,
  `tests/integration/accounting-phase2.itest.js`,
  `tests/integration/onboarding-payroll-xero.itest.js`.
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` §"Accounting/Xero extraction
  status" (item H, 9/9) — owner-gated tab visible, therapist/read-only sees tab
  hidden and gets 403 from `/api/accounting/*`; connection left untouched, no
  write exercised.

## Guard check

Every accounting/finance/payroll route checked is `requireAuth` +
`requireRole('owner')` (accounting-routes.js, finance-routes.js) or
`requireAuth` + `requirePermission('onboarding.payroll')`
(onboarding-payroll-routes.js). The Xero OAuth callback uses `requireAuth`
alone at the route declaration but does its own inline owner check before any
token exchange (confirmed by test "callback with wrong role is 403"). No
unguarded route found. Frontend hide (`data-owner-only="1"`) is cosmetic only,
per repo convention — the enforcement is server-side.

## Tests run

Unit (from `backend/`): `npx jest tests/finance-routes.test.js
tests/finance-flags.test.js tests/xero-payroll-api.test.js
tests/xero-scopes.test.js tests/xero-payroll-mapping.test.js
tests/xero-payroll-sync.test.js tests/onboarding-payroll.test.js`
→ **7 suites, 79 tests, all passed.**

Integration: `DB_NAME=<isolated>_test DB_PASSWORD=audit npx jest --config
jest.integration.config.js tests/integration/finance-routes.itest.js
tests/integration/accounting-routes.itest.js
tests/integration/accounting-phase2.itest.js
tests/integration/onboarding-payroll-xero.itest.js --runInBand`
→ **4 suites, 39 tests, all passed.**

Note: the first two runs against the shared `therapy_scheduler_audit` test
database (as given in the task's example command) showed 401s on login,
foreign-key violations and a Postgres deadlock, with different tests failing
each run — classic cross-session corruption on a shared `_test` database per
`.claude/rules/tests.md`, not an application defect (other nightly-audit
workers were very likely running integration tests against the same DB name
concurrently). Re-run against a session-private database name came back fully
green with no code changes. `node --check` passed on all 16 located backend
files.

## Open tasks (from tracker)

1. Financial Dashboard — status: todo
2. Payroll Automation — status: todo

Both tasks are marked `todo` in the tracker even though the dashboard route,
payroll overview/pay-run routes, and most of the payroll-sync pipeline already
exist, are guarded, and pass their tests.

## Commits in window (2026-11-18 to 2026-12-02)

- `d33d845` feat(invoicing): invoice lifecycle — revert, email with view link,
  SMS (off), bulk send, manual paid/cancel, Xero precedence, calendar status
- `3d63d14` fix(xero): request granular OAuth scopes — new Xero apps reject
  accounting.transactions / reports.read
- `79ab915` feat(invoicing): every sent invoice is copied to Xero once, with
  the same number
- `c4a4156` feat(calendar): three-tab Sync popup, outside-event quality
  control, night mode

## Disagreement

Yes — significant. The tracker lists the whole idea at stage `idea` with
empty why/who/what/outcome and both tasks `todo`, as if nothing exists yet.
The code shows a mature, guarded, well-tested Xero integration: OAuth
connect/disconnect/refresh, a read-only owner finance dashboard, payroll
overview and pay-run detail, invoicing summary, candidate review and
reconciliation workflows, and a payroll-sync/approve/retry pipeline feeding
Xero from onboarding records — plus a passing browser QA entry for the tab's
access control. The gap is not "does the code exist" but "is every piece of
it finished and wired to real production data" (several write paths are
deliberately fail-closed behind flags, e.g. `ENABLE_XERO_WRITE`,
`ENABLE_XERO_DRAFT_INVOICE_CREATE`), which is why this lands on
`needs-refinement` rather than `proven`, not `untouched`/`idea`.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.

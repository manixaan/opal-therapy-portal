# Xero Integration Works

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **needs-refinement**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **yes** — one new commit
- Created (any located code): **yes**
- **CRITICAL-level area** (accounting/Xero) per `.claude/rules/backend-api.md`.

## Located files

Routes: `backend/accounting-routes.js` (`/api/accounting/*` — Xero OAuth connect/callback/
disconnect/refresh/sync, dashboard, invoice candidates), `backend/finance-routes.js`
(owner-only finance dashboard, per its own header: "every route: requireAuth + requireRole('owner')").
Supporting: `backend/xero-api.js`, `backend/xero-sync.js`, `backend/xero-payroll-api.js`,
`backend/xero-payroll-connection.js`, `backend/xero-payroll-db.js`, `backend/xero-payroll-mapping.js`,
`backend/xero-payroll-sync.js`, `backend/accounting-db.js`, `backend/finance-db.js`,
`backend/finance-flags.js`. Onboarding payroll bridge: `backend/onboarding-payroll-routes.js`.

## Guard check

`accounting-routes.js:62` — `ownerOnly = [requireAuth, requireRole('owner')]`, applied to every
route except the OAuth callback (`/api/accounting/xero/callback`, line 102), which instead checks
`req.user?.role !== 'owner'` inline at the top of the handler, before any token exchange — correctly
guarded, with its own comment flagging the deliberate exception ("Owner-only, even though this is a
redirect target"). `finance-routes.js` applies the same `ownerOnly` pattern throughout. No unguarded
route found.

## Tests and results (re-run tonight by the orchestrating session itself, CRITICAL-level area)

Unit: `tests/finance-flags.test.js`, `tests/finance-routes.test.js`, `tests/xero-payroll-api.test.js`,
`tests/xero-payroll-mapping.test.js`, `tests/xero-payroll-sync.test.js`, `tests/xero-scopes.test.js`
— all pass (**72/72** across two runs: the 5 xero files inside the 95-suite unit batch, plus
`finance-flags`/`finance-routes` run separately, 20/20). No dedicated unit file for
`accounting-routes.js`/`xero-api.js`'s OAuth plumbing itself — that is covered at the integration
level instead.

Integration: `accounting-phase2`, `accounting-routes`, `onboarding-payroll-xero`, `finance-routes`
— **39/39 passed**, confirmed twice: once inside the 59-file batch run, and again in an isolated
re-run of just these four files (36/36 + 3/3) to rule out any batching artefact for this
CRITICAL-level area. `node --check` clean on every located file; no TODO/FIXME found.

Browser: `docs/qa/BROWSER_QA_RESULTS.md` row H ("Accounting extraction status") confirms the Accounting
tab is owner-only and correctly hidden/403'd for other roles, and reports `xeroConnected:false` —
but explicitly notes "no Xero connection attempted, no write action exercised." Nobody has completed
a real (or sandbox) Xero OAuth connection and confirmed it stays connected.

## Open tasks from the tracker

- **Financial Dashboard** (todo) — income/expenses/revenue/outstanding/late invoices/tax, combining
  Xero with internal invoicing, owner-only.
- **Payroll Automation** (todo) — send payroll data from the portal to Xero via its API,
  understanding what Xero's connection guide requires and automating what can be automated.

## Commits in the window that touched it

Only one commit lands strictly after the last audit's boundary (`db75b44`, 2026-11-30):
`feat(invoicing): invoice lifecycle — revert, email with view link, SMS (off), bulk send, manual
paid/cancel, Xero precedence, calendar status` (touches `accounting-routes.js` and
`backend/billing/xero-invoice-push.js`). The OAuth granular-scopes fix and the "every sent
invoice copied to Xero once" change were both already in place *before* `db75b44` — they were
real but are not new this window; an earlier draft of this file wrongly counted them as "in the
window" against a 14-day lookback that reached past the last audit's boundary.

## Disagreement

Tracker stage `idea` understates this: the OAuth client, scope handling and payroll plumbing are
built and pass 72 unit + 39 integration tests (re-run tonight), and the granular OAuth scope fix
(prior to this window) is exactly the kind of refinement an `idea`-stage card wouldn't normally
have behind it. The real, and only, gap matches the tracker's own task: nobody has completed a
live Xero connection yet.

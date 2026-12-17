# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-16): no
- Created at all (any located code): yes — both tasks already have
  substantial code, not just an idea

## Located files

Financial Dashboard: `backend/finance-routes.js`, reading
`accounting-db.js`, `accounting-exceptions.js`, `xero-sync.js`. Frontend:
`FINANCE TAB (owner-only)` (Dashboard/Payroll/Invoicing subnav),
`frontend/current/finance.js`. Separate `ACCOUNTING TAB (owner-only)`
backs `backend/accounting-routes.js` (Xero OAuth connect/sync/
reconciliation/exceptions).

Payroll Automation: `backend/xero-payroll-{api,connection,db,mapping,
sync}.js`, consumed by `backend/onboarding-payroll-routes.js` and
`finance-routes.js`. Lives inside the Onboarding journey's payroll-setup
step plus the Finance→Payroll subview — there is no separate standalone
"Payroll Automation" tab; a naming/scope mismatch for the tracker card to
resolve, not a missing feature.

## Guard check

`finance-routes.js` — `const ownerOnly = [requireAuth,
requireRole('owner')]` applied to every route; header comment documents
"the frontend hide is cosmetic, the guard is real". `accounting-routes.js`
— same pattern, and every state-changing action calls a local `audit()`
helper writing `finance.*` audit rows — the CRITICAL-level audit trail
CLAUDE.md requires for Xero/accounting work is present.
`onboarding-payroll-routes.js` — `requireAuth` + the delegated
`requirePermission('onboarding.payroll')` on every route.

## Tests (re-run tonight)

- Unit: **passed** — `finance-flags.test.js`, `finance-routes.test.js`,
  `onboarding-payroll.test.js`, `xero-payroll-api.test.js`,
  `xero-payroll-mapping.test.js`, `xero-payroll-sync.test.js`,
  `xero-scopes.test.js` (ran together with the 30-file Splose+Xero batch:
  30 suites, 406 tests, all passed).
- Integration: **passed** — `finance-routes.itest.js` (ran together with
  the 10-file Splose+Outlook+Finance batch: 10 suites, 107 tests, all
  passed), `onboarding-payroll-xero.itest.js` (part of the 10-file
  onboarding integration batch: 225 tests, all passed).
- No E2E spec. `docs/qa/BROWSER_QA_RESULTS.md` flow H (2026-08-01)
  confirms the Accounting tab is correctly owner-gated and Xero reports
  `connected:false` for a disconnected account, but explicitly states "no
  Xero connection attempted, no write action exercised" — the live Xero
  round-trip remains unproven.

## Open tasks from the tracker

- todo — Financial Dashboard: connect a Xero sandbox org as owner and
  confirm the Finance tab renders real figures.
- todo — Payroll Automation: connect a Xero sandbox org, confirm what
  Xero allows/needs via its own connection guide; also resolve whether
  the invoice-push work belongs on this card.

## Commits in the window touching this

None — `finance-routes.js`, `accounting-routes.js`, `xero-payroll-*.js`,
`xero-sync.js`, `onboarding-payroll-routes.js`, `finance.js` all show 0
hits in the 1-day change list since 2026-12-16.

## Disagreement note

Reverse disagreement: both tasks already have real, guarded, audited,
tested code — well past "idea". What's missing is a connected Xero
sandbox session proving live figures and a live payroll push, which is
exactly what the tracker's own `next_action` already asks for.

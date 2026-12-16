# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-02): no
- Created at all (any located code): yes — both tasks already have
  substantial code, not just an idea

## Located files

Financial Dashboard: `backend/finance-routes.js`, reading
`accounting-db.js`, `accounting-exceptions.js`, `xero-sync.js`. Frontend:
`FINANCE TAB (owner-only)` (`mockup_v3.html:5921`, Dashboard/Payroll/
Invoicing subnav), `frontend/current/finance.js`. Separate
`ACCOUNTING TAB (owner-only)` (`:5831`) backs `backend/accounting-routes.js`
(Xero OAuth connect/sync/reconciliation/exceptions).

Payroll Automation: `backend/xero-payroll-{api,connection,db,mapping,sync}.js`,
consumed by `backend/onboarding-payroll-routes.js` and `finance-routes.js`.
This lives inside the Onboarding journey's payroll-setup step plus the
Finance→Payroll subview — there is no separate standalone "Payroll
Automation" tab; this is a naming/scope mismatch for the tracker card to
resolve, not a missing feature.

## Guard check

`finance-routes.js:44` — `const ownerOnly = [requireAuth, requireRole('owner')]`
applied to every route; header comment documents "the frontend hide is
cosmetic, the guard is real". `accounting-routes.js:62` — same pattern,
and every state-changing action calls a local `audit()` helper writing
`finance.*` audit rows (xero_connected, draft_invoice_created,
exception_approved/rejected, etc.) — the CRITICAL-level audit trail
CLAUDE.md requires for Xero/accounting work is present.
`onboarding-payroll-routes.js:148` — `requireAuth` + the delegated
`requirePermission('onboarding.payroll')` on every route.

## Tests

- Unit: **passed** (part of the 30-file / 406-test Splose+Xero batch) —
  `finance-flags.test.js`, `finance-routes.test.js`,
  `onboarding-payroll.test.js`, `xero-payroll-api.test.js`,
  `xero-payroll-mapping.test.js`, `xero-payroll-sync.test.js`,
  `xero-scopes.test.js`.
- Integration: **passed** — `finance-routes.itest.js` (part of the 10-file
  / 107-test Splose+Outlook+Finance batch), `onboarding-payroll-xero.itest.js`
  (part of the onboarding 225-test batch).
- No E2E spec. `docs/qa/BROWSER_QA_RESULTS.md` flow H (2026-08-01) confirms
  the Accounting tab is correctly owner-gated and Xero reports
  `connected:false` for a disconnected account, but explicitly states "no
  Xero connection attempted, no write action exercised" — the live
  Xero round-trip remains unproven.

## Open tasks from the tracker

- todo — Financial Dashboard: connect a Xero sandbox org as owner and
  confirm the Finance tab renders real figures.
- todo — Payroll Automation: connect a Xero sandbox org, confirm what
  Xero allows/needs via its own connection guide; also resolve whether
  the invoice-push work belongs on this card.

## Commits in the window touching this

None — `finance-routes.js`, `accounting-routes.js`, `xero-payroll-*.js`,
`xero-sync.js`, `onboarding-payroll-routes.js`, `finance.js` all show 0
hits in the 14-day change list. All recent activity in this period was in
the related-but-distinct invoicing/calendar/travel/timesheets subsystem.

## Disagreement note

Reverse disagreement: both tasks already have real, guarded, audited,
tested code — this is well past "idea". What's missing is a connected
Xero sandbox session proving live figures and a live payroll push, which
is exactly what the tracker's own `next_action` already asks for.

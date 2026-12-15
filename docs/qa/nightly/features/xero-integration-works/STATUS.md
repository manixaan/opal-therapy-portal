# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window (since 2026-12-01): no (for the two tracker tasks) — see disagreement for a related subsystem that WAS heavily touched
- Created (any code located): yes

## Located files

- **Financial Dashboard**: `backend/finance-routes.js` (every route
  `requireAuth` + `requireRole('owner')` per its own header comment),
  `backend/accounting-routes.js` (Xero OAuth callback + accounting data,
  owner-only), `frontend/current/finance.js/.css`; FINANCE TAB + ACCOUNTING
  TAB banners (`mockup_v3.html:5831`, `5921`)
- **Payroll Automation**: `backend/onboarding-payroll-routes.js`
  (`requireAuth` + `requirePermission('onboarding.payroll')` — a delegated
  permission, per `backend-api.md`), `backend/xero-payroll-api.js`,
  `xero-payroll-sync.js`, `xero-payroll-mapping.js`,
  `xero-payroll-connection.js`, `xero-payroll-db.js`

## Tests

- Unit (6 suites, 72 tests, all pass): `finance-flags`, `finance-routes`,
  `xero-payroll-api`, `xero-payroll-mapping`, `xero-payroll-sync`,
  `xero-scopes`
- Integration (4 suites, 39 tests, all pass): `accounting-phase2`,
  `accounting-routes`, `finance-routes`, `onboarding-payroll-xero`

## Open tasks from the tracker

- Financial Dashboard — todo
- Payroll Automation — todo

## Commits in the window touching this feature

The Financial Dashboard and Payroll Automation files themselves were not
touched this window. **However**, a third, related Xero capability that the
tracker doesn't mention at all saw heavy activity: `backend/billing/xero-invoice-push.js`
(pushing Opal-generated invoices into Xero as AUTHORISED copies) had 9
commits in the window — `13f4d2a`, `bbf6821`, `cb723b5`, `e5ebf05`,
`1e01566`, `8f351d5`, `fff2848`, `8433904`, `fc7e749` — covering invoice
renumbering, voiding, line ordering, and exact-time billing against Xero.
Its `billing-engine.test.js` (58 tests) passes.

## Disagreement

Two-part: (1) the tracker's two tasks are both `todo`/idea with no evidence
of having started per the tracker text, yet the code shows substantial,
tested infrastructure for both. (2) There is active, untracked development
on automatic Opal→Xero invoice pushing that doesn't belong to either task —
this is a subsystem that changed but has no matching tracker feature. Worth
raising with the team so it gets its own card.

## Browser/E2E evidence

`docs/qa/BROWSER_QA_RESULTS.md` row **H — Accounting extraction status**
(9/9): confirms the tab is correctly guarded and that Xero shows
`connected:false` on staging — **no Xero connection or write was ever
attempted in a browser session**. `portal.spec.js` references accounting
checks. No dashboard-rendering or payroll-run proof exists.

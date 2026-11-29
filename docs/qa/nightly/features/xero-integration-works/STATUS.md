# Xero Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since last audit (2026-11-28, commit `d8c861c`): **yes** — 7 new commits tonight
Created (any located code): yes

## Located files
- `backend/accounting-routes.js`, `backend/invoicing-routes.js`, `backend/finance-routes.js`
- `backend/xero-api.js`, `backend/xero-sync.js`
- `backend/xero-payroll-api.js`, `backend/xero-payroll-mapping.js`, `backend/xero-payroll-sync.js`,
  `backend/xero-payroll-connection.js`, `backend/xero-payroll-db.js`
- `backend/billing/` (invoice-generation, session-billing, billing-settings, run-jobs,
  invoice-pdf, engine)
- `backend/event-cancel.js` (new tonight — a cancelled session is charged only when the
  cancellation says so; see Portal - Splose - Outlook Integration Works for the booking side)
- Frontend: `ACCOUNTING TAB`, `FINANCE TAB`, `INVOICING TAB` (all owner-only) in `mockup_v3.html`

## Guard check
`requireAuth` + `requirePermission`/`requireRole` on every route in accounting-routes.js,
invoicing-routes.js and finance-routes.js. No missing guards found.

## Tonight's change — OAuth scope fix (commit `3d63d14`)
`backend/xero-api.js`'s `SCOPES` list changed from the broad
`accounting.transactions(.read)` / `accounting.reports.read` to granular
`accounting.invoices(.read)` / `accounting.payments.read` /
`accounting.reports.profitandloss.read`. The commit message states new Xero apps (created
after 2 March 2026) reject the old broad scopes outright — this is a direct, necessary
prerequisite fix for the one gap every prior night has flagged (no real sandbox connection has
ever been confirmed live). A new unit file, `tests/xero-scopes.test.js`, pins the exact
granular scope list. This fix moves the real-connection gap closer to being closeable, but
does not close it: nothing tonight actually attempts a live OAuth connection.

## Tests (run tonight)
- Unit: `xero-scopes.test.js` (new) plus the existing 8 suites (xero-payroll-api/mapping/sync,
  invoicing-billing-mark, invoicing-run-jobs, billing-engine, finance-flags, finance-routes) —
  **9 suites / 132 tests passed**. `invoicing-run-jobs.test.js` also gained coverage for the
  new background-draft job (commit `888a98e`).
- Integration (`DB_NAME=therapy_scheduler_audit`): the same 6 suites as before (accounting-
  phase2, accounting-routes, finance-routes, invoicing-quick-fix, invoicing-splose, invoicing)
  — **6 suites / 96 tests passed**. Logs showed `WARN finance: ... "xero offline in test"` —
  every Xero-touching test still mocks the Xero client; nothing here exercises a real
  connection. (The new `event-cancel.itest.js` is a Calendar/booking test — it is counted
  under Portal - Splose - Outlook Integration Works, not here, even though the cancellation
  charge logic it exercises lives in the shared `billing/` code this card also covers.)
- *Reconfirmed via tonight's weekly full-suite run (Sunday UTC):* `npm test` and
  `npm run test:integration` both ran clean for every file above — no regression from the
  scope change or the invoicing changes. See the morning brief's Technical detail for the
  full-suite totals.
- `node --check`: all located files OK, including `xero-api.js` and `event-cancel.js`. No
  TODO/FIXME found.

## Browser/tab evidence
`docs/qa/BROWSER_QA_RESULTS.md` row H (2026-08-01): owner sees the Accounting tab, correctly
gated; `xeroWrite:false`, `xero connected:false`; explicitly "no Xero connection attempted,
no write action exercised." No E2E spec covers it. A real Xero sandbox connection has still
never been confirmed live, in a browser, with a real account — this is the specific, narrow
gap driving the `tab-unproven` label tonight, same as every prior night. Tonight's scope fix
has not been browser-verified either (no dev server was started this run, per this audit's
hard limits).

## Open tasks from the tracker
- **Financial Dashboard** (todo) — every checklist item unchecked (confirm metrics,
  confirm Xero connection, build the page, show figures, test with real figures).
- **Payroll Automation** (todo) — every checklist item unchecked (learn Xero's API,
  decide fields, set up the connection, map data, send and confirm).

## Disagreement
Both tasks' checklists read as if nothing has started, but the Accounting/Finance/
Invoicing tabs and the full Xero payroll pipeline (api/mapping/sync/connection/db)
already exist, are guarded, and are heavily tested. The tracker undersells what is
built. The one thing genuinely missing, on both the task list and the evidence, is a
**real** Xero sandbox connection proven live — every test still mocks it, and tonight's scope
fix, while real progress, has not changed that.

## Commits since last audit (2026-11-28, commit d8c861c)
7 commits touch this card tonight: `3d63d14` `fix(xero)` (granular OAuth scopes — see above),
`007a87a` `chore(xero)` (the staging config script now also takes `prod`, and the owner-action
checklist's production redirect URI is now the real `opal-portal-prod.azurewebsites.net`
callback instead of a placeholder — deploy/ only, not actioned by this audit), plus 5
`feat(invoicing)` commits carried over from the wider calendar/invoicing change set —
`888a98e` (live drafts follow the calendar in the background), `6e2e90a` (one-click Dismiss),
`da0c421` (online sessions never bill travel; invoice tidy-ups), `4964e39` (remove Invoice-a-
trip header button while trips hidden), `5fe99ca` (only Invoices/Needs-attention tabs shown).
None of the invoicing commits touch the real Xero-connection question; the OAuth scope fix and
the deploy-checklist correction are the two commits that materially move it forward — both
are groundwork for a person to actually attempt the live connection, not the connection itself.

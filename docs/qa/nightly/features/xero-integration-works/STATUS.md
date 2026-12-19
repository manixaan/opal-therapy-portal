Feature: Xero Integration Works
Tracker stage: idea · Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (since last audit, 2026-12-18): no — 0 commits
touched `backend`/`frontend/current` since the last audit; `develop` is
unchanged.
Created (any located code): yes — extensively, including real Xero API client code

## Located files

**Financial Dashboard** (Xero read-side): `backend/finance-routes.js`
(`/api/finance/status`, `/dashboard`, `/payroll/overview`, `/payroll/pay-
runs/:id`, `/invoicing/summary`) + `finance-db.js`, `finance-flags.js`,
`xero-api.js`, `xero-payroll-api.js`, `xero-payroll-connection.js`.
Frontend: `frontend/current/finance.js`/`.css`, "FINANCE TAB (owner-only)"
banner at `mockup_v3.html:5921`.

**Payroll Automation**: `backend/onboarding-payroll-routes.js`
(`/api/onboarding/journey/records/:id/payroll-setup*`) + `xero-payroll-
db.js`, `xero-payroll-sync.js`, `xero-payroll-mapping.js`. Real external
calls: `xero-payroll-api.js` hits `https://api.xero.com/payroll.xro/1.0`,
`xero-payroll-connection.js` hits `https://api.xero.com/connections`, both
via axios with token encryption/refresh.

**Accounting module** (Xero OAuth + sync, same subsystem):
`backend/accounting-routes.js` — full OAuth connect/callback/disconnect/
refresh, sync, candidates, reconciliation, pricing rules, service
mappings, exceptions, webhook. `backend/xero-api.js` implements a genuine
OAuth2 authorization-code flow against `login.xero.com` / `identity.xero.
com` / `api.xero.com`. "ACCOUNTING TAB (owner-only)" banner at
`mockup_v3.html:5831`; no separate `accounting.js` — its logic is inline in
`mockup_v3.html`.

**Separate from this card**: `backend/billing/*` (34 files) is the NDIS/
travel calendar-invoicing engine, mounted via `invoicing-routes.js` and
`event-billing-status-routes.js`. It only touches Xero at the edges
(`billing/xero-invoice-push.js`, flag-gated behind
`ENABLE_XERO_INVOICE_PUSH`) and is a pre-existing subsystem that predates/
parallels the Xero integration card — not the same work, and it has no
tracker card of its own (see the brief's "What changed" section).

## Guard check
`finance-routes.js`: every route behind `ownerOnly = [requireAuth,
requireRole('owner')]`. `accounting-routes.js`: every route owner-only
except `/callback` (OAuth redirect, `requireAuth` only — correct, Xero
can't carry a role check mid-redirect) and the webhook (verified by
signature instead). `onboarding-payroll-routes.js`: every route behind
`requirePermission('onboarding.payroll')`. `invoicing-routes.js` /
`event-billing-status-routes.js` (the separate billing subsystem): every
route behind `requireAuth, requirePermission('manage_billing')`, one route
additionally `requireRole('owner')`. No unguarded routes anywhere. No
TODO/FIXME in any of the Xero/finance/accounting/billing files checked.

## Tests and results
Unit — ran tonight, **all pass**: 21 suites covering finance routes/flags,
Xero payroll API/scopes/mapping/sync, billing engine, event-billing-
status, invoicing (start/run-jobs/finalise/billing-mark/detail-race/
audit/split-panel/calendar-toasts), Splose billing source, reconciliation,
pricing engine, onboarding payroll, contact matching — 239 tests, 0
failures.

Integration — ran tonight against `therapy_scheduler_audit`, scoped to the
files that actually exercise Xero/accounting code (not the separate
billing/invoicing engine — see "Located files" above): `accounting-
phase2.itest.js`, `accounting-routes.itest.js`, `finance-routes.itest.js`,
`onboarding-payroll-xero.itest.js`, `reconcile-safety.itest.js`,
`invoicing-pricing-rules.itest.js` — **6 suites, 53 tests, 0 failures**.

**Correction to last night's number**: last night's brief reported "15
suites, 213 tests" for this card's integration coverage, apparently by
also counting `invoicing.itest.js`, `invoicing-splose.itest.js`,
`invoicing-quick-fix.itest.js`, `invoicing-addons-g1..g4.itest.js`,
`invoice-lifecycle.itest.js`, `invoice-list-filters.itest.js`, and
`invoice-list-order.itest.js` — but this STATUS.md's own "Located files"
section (both last night's and tonight's) says that billing/invoicing
engine is "**separate from this card**... not the same work." Folding its
tests into this card's count contradicted the card's own stated boundary.
Tonight's 6/53 figure is scoped to only the Xero/accounting/payroll files;
it does not mean coverage shrank — the billing engine's own tests still
exist and pass, they simply belong to a different (tracker-card-less)
subsystem.

Browser QA — `docs/qa/BROWSER_QA_RESULTS.md` logs an owner-session
walkthrough of the Finance/Accounting tabs: tab visible to owner, Xero
`connected:false`, `xeroWrite:false`, `draftInvoiceCreate:false`
confirmed, "no Xero connection attempted, no write action exercised." That
proves the tab renders and is correctly gated — it does not prove it
renders *real figures* or that a payroll push works, which is what the
tracker's own next_action actually asks for. E2E — `portal.spec.js`
confirms "Accounting is invisible and inaccessible" to non-owners (another
guard check, not a feature-works check).

**What hasn't happened**: no live Xero sandbox org has ever been
connected, so "Finance tab renders real figures" and "a real payroll push"
remain unverified against a live Xero account. `xero-api.js` carries a
`staging-placeholder-not-configured` client-ID sentinel, confirming
`XERO_CLIENT_ID`/`SECRET` aren't set to anything real in this environment.

## Open tasks from tracker
- "Financial Dashboard" (todo), "Payroll Automation" (todo) — no further
  detail recorded on either.

## Commits in this window
None — 0 commits since the last audit (2026-12-18); `develop` hasn't
moved.

## Disagreement
The tracker stage (`idea`) undersells what's built: this is a complete,
correctly-guarded, OAuth-capable Xero integration with real API clients,
not a stub. The actual gap is exactly what the next_action says — connect
a real sandbox org and prove it end to end — which is an operational step,
not missing implementation.

## Note on this audit's own history
This audit initially classified this feature `proven` tonight, reasoning
that the logged owner-session browser check was enough. On review, that
check only proves the tab renders and is gated correctly while Xero is
*disconnected* — it doesn't prove the dashboard shows real figures or that
payroll automation works, which is the actual substance of the tracker's
next_action. Corrected to `tab-unproven`, matching the 2026-12-17 audit's
classification (code is unchanged since then).

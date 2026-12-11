# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no
- Created (any code located): yes

## Located files

**Financial Dashboard** (owner-only Finance/Accounting area):
- `backend/accounting-routes.js` — every route guarded by an `ownerOnly`
  stack (`requireAuth` + `requireRole('owner')`), except the OAuth
  `/api/accounting/xero/callback` redirect target, which correctly uses
  `requireAuth` alone (the standard pattern for an OAuth callback)
- `backend/accounting-db.js`, `backend/accounting-exceptions.js`
- `backend/xero-api.js`, `backend/xero-sync.js`
- Frontend: `ACCOUNTING TAB (owner-only)` and `FINANCE TAB (owner-only)`
  banners in `frontend/current/mockup_v3.html`

**Payroll Automation** (reshapes onboarding stage-2 payroll data into Xero):
- `backend/onboarding-payroll-routes.js` — guarded with
  `router.use('/api/onboarding/journey', requireAuth)` plus
  `requirePermission('onboarding.payroll')` on every route — this is the
  delegated `onboarding.*` permission the top-level backend rule calls out
  as not in any role's defaults except owner, used correctly here
- `backend/xero-payroll-api.js`, `backend/xero-payroll-connection.js`,
  `backend/xero-payroll-db.js`, `backend/xero-payroll-mapping.js`,
  `backend/xero-payroll-sync.js`

## Guard check

No finding. All routes sit behind `requireAuth` plus either
`requireRole('owner')` or `requirePermission('onboarding.payroll')`.

## Tests

Unit (all pass): `tests/onboarding-payroll.test.js`,
`tests/xero-payroll-api.test.js`, `tests/xero-payroll-mapping.test.js`,
`tests/xero-payroll-sync.test.js`, `tests/xero-scopes.test.js` — 5 suites,
59 tests.

Integration (all pass): `tests/integration/accounting-phase2.itest.js`,
`tests/integration/accounting-routes.itest.js`,
`tests/integration/onboarding-payroll-xero.itest.js` — 3 suites, 36 tests
(run against `therapy_scheduler_audit4_test`; a `WARN
ONBOARDING_ENCRYPTION_KEY is not set` log is expected test-environment
behaviour — `onboarding-crypto.js` falls back to `TOKEN_ENCRYPTION_KEY` by
design and `env-validation.js` enforces the real key in production).

## Browser QA

`docs/qa/BROWSER_QA_RESULTS.md` section **H — Accounting extraction
status** covers the Financial Dashboard side: therapist sees the tab
hidden and gets 403 on `/api/accounting/*`; read-only is hidden + 403; owner
sees the tab, gated by `data-owner-only="1"`, with Xero `connected:false`
and every write flag false — **no live Xero connection or write was
exercised**, by design. Section **J** confirms unauthenticated requests to
accounting endpoints get 401. There is no equivalent browser-QA or E2E entry
for the Payroll Automation setup screen inside the onboarding journey.

## Recency

Zero commits since the last real audit (2026-12-10) — `origin/develop` has
not moved. `d33d845` (invoice lifecycle — Xero precedence, calendar
status) and `3d63d14` (granular Xero OAuth scopes), found by tonight's
incorrect 14-day lookback, both predate the currently-audited commit and
are already covered by an earlier brief.

## Open tasks from the tracker

- "Financial Dashboard" (todo) and "Payroll Automation" (todo) — both
  described in the tracker as not-yet-built; see Disagreement below.

## Disagreement

**Yes — significant.** The tracker card is `idea` stage with no strategy or
technical plan recorded, describing the Financial Dashboard and Payroll
Automation as work to be started from scratch. The evidence shows a mature,
owner-gated accounting/Xero subsystem already built, correctly guarded, and
covered by 95 passing unit+integration tests, with the Financial Dashboard
side already manually verified in `docs/qa/BROWSER_QA_RESULTS.md`. Only the
Payroll Automation setup screen inside onboarding still lacks any
browser/E2E proof, which is why the overall label is `tab-unproven` rather
than `proven`.

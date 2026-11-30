# Xero Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- backend/accounting-routes.js, accounting-db.js, accounting-exceptions.js, finance-routes.js
- backend/xero-api.js, xero-sync.js, xero-payroll-api.js, xero-payroll-connection.js, xero-payroll-db.js, xero-payroll-mapping.js, xero-payroll-sync.js
- backend/onboarding-payroll-routes.js (requirePermission('onboarding.payroll'))
- frontend/current/finance.js / finance.css — FINANCE TAB (mockup_v3.html:5878, owner-only, data-owner-only="1")

## Guard check
All routes guarded: Finance/Accounting -> [requireAuth, requireRole('owner')]; Payroll setup -> requireAuth + requirePermission('onboarding.payroll'). No defect found.

## Tests and results
- Unit: tests/finance-flags.test.js, finance-routes.test.js, xero-payroll-api.test.js, xero-payroll-mapping.test.js, xero-payroll-sync.test.js, xero-scopes.test.js -> 6 suites / 72 tests, all PASS.
- Integration (located, not run tonight — targeted level only): accounting-phase2.itest.js, accounting-routes.itest.js, finance-routes.itest.js, onboarding-payroll-xero.itest.js.

## Browser / E2E evidence
docs/qa/BROWSER_QA_RESULTS.md row H: Finance tab gated correctly for owner/therapist/read-only, Xero shows connected:false — 9/9 checks pass, but explicitly "no Xero connection attempted, no write action exercised." No entry for payroll.

## TODO/FIXME found
None found.

## Open tasks (from tracker)
- Financial Dashboard — todo
- Payroll Automation — todo

## Commits in the change window touching this feature
- (none since the real last audit, commit `400eee8` on 2026-11-29) — `3d63d14` (the Xero OAuth scope fix) landed *before* that audit and was already reported then. Nothing new for this card tonight.

## Disagreement with tracker
Yes — tracker stage is "idea" but the OAuth client, scope handling, payroll mapping/sync and owner-gated Finance tab are already built and heavily unit-tested. The real gap named in the card's own title ("works") is a live OAuth handshake that has never been completed.

_Last updated by nightly audit: 2026-11-30_

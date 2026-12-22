# Professional Development

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** broken
**Addressed this window:** no
**Created (any code exists):** yes (shares code with "Employee Personal Page")

## Locate — this card is ambiguous

This tracker card has no `idea`/`why`/`who_uses_it`/`what_they_see`/
`what_should_happen`/`outcome` text and no tasks — only a `next_action`:
"Run tests/integration/readonly-and-hardening.itest.js in real CI (non-root)
and report whether the D-6/D-7 storage-failure case passes." Two things were
investigated:

1. **`backend/tests/integration/readonly-and-hardening.itest.js`** exists
   (150 lines) — a regression suite for 5 named defects (D-2, D-3, D-6, D-7,
   D-10) in `backend/profile-routes.js`. The D-6/D-7 block simulates
   storage failure with `fs.chmodSync` to force an unwritable directory,
   then expects the upload to fail with a 5xx and leave no orphaned
   `pd_documents` row. **This actually failed when run tonight** as part
   of the weekly full integration suite — the single failure across all
   109 integration test files (2240 tests, 2239 passed, 1 failed):
   `expect(fail.status).toBeGreaterThanOrEqual(500)` received `201`
   instead (test file line 121). The code is unchanged across the last
   five audits (`develop`'s HEAD is still `b8dbc2e`), and this exact case
   has now failed the same way on the 2026-12-19, -20, -21 and tonight's
   (2026-12-22) audits — the fourth night running — which traced it to **this
   sandbox running as root** (confirmed with `id` tonight too):
   `fs.chmodSync` does not block a root-owned process from writing, so the
   simulated storage failure never actually happens here and the upload
   succeeds (201) instead of failing (5xx). That is a theory carried over
   from the prior audit, not a fresh confirmation — real, non-root CI
   still needs to run this test and report which way it goes, per the
   tracker's own next_action. Recorded here as `broken` because a located
   test genuinely fails in this environment; the root-sandbox explanation
   is plausible but unconfirmed.
2. The actual "Professional Development" *feature* in the codebase is CPD
   activities and PD documents/credentials inside `backend/profile-routes.js`
   — the same file the "Employee Personal Page (My Profile Tab)" tracker
   card's tasks describe. There is no separate PD-specific route file; this
   card looks like a narrow verification ask riding on code owned by that
   other tracker card, not a distinct subsystem.

## Located

- Routes: `backend/profile-routes.js` (CPD `/api/profile/cpd*`, documents/credentials `/api/profile/documents*`, `/api/profile/credentials*`)
- Frontend: `frontend/current/mockup_v3.html:4701` `<!-- ============ PROFILE TAB ============ -->`

## Guard check

Guarded, but by a non-standard pattern. All `/api/profile/*` routes carry
`requireAuth`. Approval/verification routes (`leave/:id/approve`,
`leave/:id/reject`, `cpd/:id/approve`, `cpd/:id/reject`,
`credentials/:id/verify`) do **not** use `requireRole`/`requirePermission`
middleware — each instead calls an inline `canApprove(req.user)` helper
(`profile-routes.js:35`, restricted to `role === 'owner'`, dated "RBAC
2026-08-06"). Functionally equivalent to `requireRole('owner')` and
enforced correctly, but it deviates from `.claude/rules/backend-api.md`'s
documented convention ("adding a permission means adding it there
[permissions.js], not checking a role inline"). Recorded as "guarded,
non-standard pattern" rather than "broken" — correct behaviour, inconsistent
style. One route does use the standard middleware:
`work-schedule/:userId` → `requirePermission('view_all_travel')`.

## Tests and results

- `node --check`: clean on `profile-routes.js`.
- Unit — `tests/credential-surface-guards.test.js`, `tests/security.test.js`,
  `tests/smart-route-backend.test.js`: **all pass** (weekly full unit run).
- Integration — `tests/integration/audit.itest.js`,
  `credential-scans.itest.js`, `documents.itest.js`,
  `stage2-pilot-readiness.itest.js`: **pass** (weekly full integration
  run, 2026-12-20). `readonly-and-hardening.itest.js`: **4 of 5 cases
  pass; D-6/D-7 fails** — see above. Re-run again tonight
  (2026-12-22, targeted, not the full suite — today is not Sunday):
  identical result, 4/5 pass, same D-7 failure (`201` instead of `>=500`).

## TODO/FIXME

None found in `profile-routes.js`.

## Also true, separately from the `broken` label

No E2E spec and no entry in `docs/qa/BROWSER_QA_RESULTS.md` specifically
covers the CPD/credentials/documents approval workflow (flow I only checked
that the setup card/profile sections render, not leave/CPD submission or
owner approval) — this would be `tab-unproven` on its own, but the failing
test takes priority for the overall label.

## Open tracker tasks

None recorded on this card.

## Commits in the change window touching this feature

None of the located files changed in the last 14 days.

## Disagreement

None.

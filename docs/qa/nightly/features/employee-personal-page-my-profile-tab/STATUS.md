# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested** (correction — see below; an earlier
  draft of this file tonight said `proven`)
- Addressed this window (since last audit, 2026-12-14): no — `develop` has
  not moved since `5bcac10` (2026-12-09)
- Created (any code located): yes

## Located files

- `backend/profile-routes.js` — `requireAuth` on every route; approve
  actions (leave, CPD, credential verify) are gated by an inline
  `canApprove(req.user)` helper rather than a `requireRole` middleware.
  **Precision check tonight:** `canApprove()` is `user?.role === 'owner'`
  — literally owner-only; an admin does not pass this gate either. The
  code looks correct by inspection, but see below for why that alone
  isn't enough to call it proven.
- `frontend/current/profile.js`; PROFILE TAB banner (`mockup_v3.html:4701`)

## Tests

- Unit (6 suites, 405 tests, all pass): `credential-surface-guards`,
  `frontend-stage2-guards`, `frontend-stage3-guards`, `onboarding-security`,
  `security`, `smart-route-backend`
- Integration (8 suites, 89 tests, 88 passed / 1 failed — see the
  sandbox-root note below): `audit`, `credential-scans`, `documents`,
  `onboarding-portal-route`, `onboarding-returns`, `onboarding-wizard-link`,
  `readonly-and-hardening`, `stage2-pilot-readiness`

### Why this is built-untested, not proven

**Confirmed by direct search tonight: zero test files anywhere in
`backend/tests/` or `backend/tests/integration/` reference
`/api/profile/leave/:id/approve`, `/api/profile/cpd/:id/approve`, or
`canApprove`.** The 405+89 passing tests above exercise documents,
credentials, and general security surfaces — none of them hit the
owner-only leave/CPD/credential-verify approval gate. This is exactly the
kind of endpoint `backend-api.md` calls CRITICAL ("Sensitive-data
endpoints... check auditing and permissions, not just the happy path"),
and right now nobody has. The code is almost certainly correct (a plain
read of `canApprove()` shows a simple owner check), but "almost certainly
correct by inspection" is not the same as "a passing test exercises it,"
which the `proven` label requires. This matches the finding independently
reached the night before (2026-12-14) — re-verified tonight, not taken on
faith.

The one unrelated integration failure: `readonly-and-hardening.itest.js`
"D-7: unwritable storage → 5xx" expects a `chmod 0o000` write to fail;
this sandbox runs Node as **root**, which ignores POSIX permission bits, so
the write succeeded (201) instead. Sandbox artifact, not a confirmed
product defect — but also not yet proven in an environment that matters.
**Next action for a human: confirm the deployed Azure App Service process
runs as a non-root user.**

## Open tasks from the tracker

- Review Portal Structure — todo (a manual click-through test, not a build task)

## Disagreement

The tracker's one task already assumes this is built and just needs manual
verification — that's roughly right, but the specific gap (zero tests on
the approval gate) is worth calling out explicitly rather than leaving
"should be reviewed" vague.

## Browser/E2E evidence

`docs/qa/BROWSER_QA_RESULTS.md` rows **C** and **I** cover general
rendering of the profile sections (documents, leave/CPD display), but
neither row describes an owner actually approving another user's
leave/CPD/credential — the one-sided single-session walkthrough those rows
describe can't exercise a cross-user approval.

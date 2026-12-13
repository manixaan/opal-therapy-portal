# Employee Personal Page (My Profile Tab)

Re-verified independently tonight, 2026-12-13 (Sunday UTC). `develop` is at
the exact same commit (`5bcac10`) as the 2026-12-12 audit — zero commits
landed in between, so this is a quiet-night re-check of unchanged code, not
new work. Every finding below was re-derived fresh tonight (re-located the
code, re-ran the guard check, re-ran every test file) rather than copied
forward; the result matches 2026-12-12's label exactly.

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed this window (since 2026-12-12): no
- Created (any located code): yes

## Located files

- Routes: `backend/profile-routes.js` — leave requests, CPD/professional
  development activities, PD documents, credentials, work schedule,
  notification preferences, setup status. Header comment documents the
  intended role split: therapist self-only, admin view-only, owner approves.
- Supporting: `backend/onboarding-profile-sync.js`, `backend/credential-extraction.js`,
  `backend/credential-reminder.js`, `backend/onboarding-wizard-link.js`
- Tab banner: `<!-- ============ PROFILE TAB ============ -->` in `mockup_v3.html`

## Guard check

Every route sits behind `requireAuth`. Leave and CPD approve/reject use an
inline role check (`canApprove(req.user)` → `user.role === 'owner'`, dated
"RBAC 2026-08-06", with a comment explaining admin's remit is scheduling/travel,
not approvals) rather than `requirePermission`/`requireRole` middleware. This is
real enforcement, not a gap — the route 403s a non-owner — but it deviates
from the house pattern in `.claude/rules/backend-api.md` ("adding a permission
means adding it there, not checking a role inline"). Worth normalizing to
`requireRole('owner')` for consistency, not a security finding.
`work-schedule/:userId` correctly uses `requirePermission('view_all_travel')`.
`node --check profile-routes.js` clean tonight; no TODO/FIXME found.

## Tests run tonight

| File | Kind | Result |
|---|---|---|
| tests/onboarding-security.test.js | unit | pass (only checks the pre-employee path allowlist excludes `/api/profile/leave`; does not exercise approve/reject logic) |
| tests/credential-surface-guards.test.js | unit | pass |
| (2 suites, 70 tests) | | **pass** |
| tests/integration/documents.itest.js | integration | pass (profile documents: upload/download/delete, cross-user 403, owner download) |
| tests/integration/credential-scans.itest.js | integration | pass (credentials: create/list/delete, owner verify, cross-user document access) |
| (2 suites, 25 tests) | | **pass** |

**Gap confirmed again tonight:** no unit or integration test anywhere calls
`/api/profile/leave/:id/approve`, `/leave/:id/reject`, `/cpd/:id/approve`, or
`/cpd/:id/reject`. The `canApprove` owner-only guard, the status transition,
and the audit-log write on leave approval are all unexercised.

No complete suite was run (not required for this label; the weekly Sunday
full-suite run is tracked separately in tonight's main brief).

## Recency

No commits since the 2026-12-12 audit (same `develop` commit, `5bcac10`).
`backend/profile-routes.js` is untouched.

## Open tasks from the tracker

"Review Portal Structure" task is `todo`: its checklist calls for testing
leave/CPD approval and the owner-portal link by hand — exactly the gap found
above. Documents and credentials, by contrast, already have both API-level
tests and a prior browser QA confirmation of owner cross-access.

## Disagreement

Tracker stage is `idea`. The feature is substantially built (documents and
credentials proven; leave/CPD guarded but untested) — ahead of `idea` — but
behind what "proven" requires on two fronts: the leave/CPD approve-reject path
has no test, and the My Profile tab itself has no E2E spec or
`docs/qa/BROWSER_QA_RESULTS.md` entry.

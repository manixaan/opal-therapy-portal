# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-23): no
- Created (any code exists): yes

## Located files

- `backend/profile-routes.js` — leave, CPD, documents and credentials endpoints.
- `frontend/current/mockup_v3.html` — `PROFILE TAB` banner at line 4701.

## Guard

Every route has `requireAuth`. Re-checked tonight: the leave/CPD approve+reject routes and
`credentials/:id/verify` still use `requireAuth` plus an inline `canApprove(req.user)` (owner-only)
check (confirmed at lines 125, 155, 262, 283 of `profile-routes.js`), rather than going through
`permissions.js`'s `requirePermission` middleware as `.claude/rules/backend-api.md` asks for new
permission checks to do. This is a style deviation worth tidying, not a missing guard — the routes
are functionally owner-only either way.

## Tests and results (re-checked fresh tonight, 2026-12-24)

No test file named `profile*` exists (`ls tests/ | grep -i profile` → nothing). Coverage is indirect only:

- `credentials/:id/verify` is exercised as an owner-success (200) case in
  `tests/credential-surface-guards.test.js` (28/28 pass, re-run tonight) and other integration suites —
  but **never as non-owner**; no 403 assertion exists anywhere for this route (grepped
  `/profile/leave`, `/profile/cpd`, `leave/.*approve`, `cpd/:id/approve` across `tests/` — only one
  unrelated hit, a path-allowlist check in `tests/onboarding-security.test.js` that doesn't exercise
  approval at all).
- Leave approve/reject and CPD approve/reject have **zero** test references at all.

## Open tasks from the tracker

"Review Portal Structure" — a manual browser walkthrough (personal details, work locations, leave,
CPD credentials/documents, notifications, every button). All checklist items `todo`.

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch `backend/` or
`frontend/current/` since 2026-12-17 — the same commit every audit since then has read. No commit in
that span touches `profile-routes.js` or the Profile tab.

## Disagreement

No — the tracker's own prior note already said this needed refinement. Fresh re-verification tonight
confirms the gap again: leave/CPD approval has no test at all, not just a missing negative case.

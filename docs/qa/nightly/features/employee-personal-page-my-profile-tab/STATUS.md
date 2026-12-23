# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-22): no
- Created (any code exists): yes

## Located files

- `backend/profile-routes.js` — leave, CPD, documents and credentials endpoints.
- `frontend/current/mockup_v3.html` — `PROFILE TAB` banner at line 4701.

## Guard

Every route has `requireAuth`. The leave/CPD approve+reject routes and
`credentials/:id/verify` use `requireAuth` plus an inline `canApprove(user)` (owner-only) check,
rather than going through `permissions.js`'s `requirePermission` middleware as
`.claude/rules/backend-api.md` asks for new permission checks to do. This is a style deviation worth
tidying, not a missing guard — the routes are functionally owner-only either way.

## Tests and results

No test file named `profile*` exists. Coverage is indirect only:

- `credentials/:id/verify` is exercised as an owner-success (200) case in
  `tests/integration/audit.itest.js`, `tests/integration/credential-scans.itest.js` (22 tests, pass)
  and `tests/credential-surface-guards.test.js` (28 tests, pass) — but **never as non-owner**; no 403
  assertion exists anywhere for this route.
- Leave approve/reject and CPD approve/reject have **zero** test references at all — grepped every
  test file, no hits.

## Open tasks from the tracker

"Review Portal Structure" — a manual browser walkthrough (personal details, work locations, leave,
CPD credentials/documents, notifications, every button). All checklist items `todo`.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

None. No commit since 2026-12-09 touches `profile-routes.js` or the Profile tab.

## Disagreement

No — the tracker's own prior note already said this needed refinement. Fresh verification found the
gap is worse than stated: leave/CPD approval has no test at all, not just a missing negative case.

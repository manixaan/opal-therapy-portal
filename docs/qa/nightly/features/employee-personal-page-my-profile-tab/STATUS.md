# Employee Personal Page (My Profile Tab)

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: Review Portal Structure
- Classification: **needs-refinement** — The leave/CPD/documents workflow is built and guarded, but no test exercises the actual submit-to-approve/reject round trip, and the tracker task is still todo.
- Located files:
  - backend/profile-routes.js (leave, CPD, documents, credentials)
  - backend/credential-extraction.js
  - backend/credential-reminder.js
  - frontend/current/profile.js (pinned ?v=13 in mockup_v3.html)
- Guard check: requireAuth on every route; approve/reject gated by an inline owner-only canApprove() check (a real check, not middleware, but not a defect); GET-list routes self-scope by req.user.id — acceptable.
- Tests:
  - unit — credential-surface-guards / frontend-stage2-guards / frontend-stage3-guards / onboarding-security / security / smart-route-backend: 404/404 pass, but none of these exercise the leave/CPD submit-approve-reject flow itself; no dedicated profile*.test.js or profile*.itest.js exists
- Recency: No commits since the last audit touched profile-routes.js or profile.js.

## Tracker tasks and status
- Review Portal Structure — status: `todo`

## Decisions recorded in the tracker
- (none recorded)


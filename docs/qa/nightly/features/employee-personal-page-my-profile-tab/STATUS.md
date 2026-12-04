# Employee Personal Page (My Profile Tab)

Tracker stage: idea
Tracker environment: none
Evidence label: **built-untested**
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d`): no
Created at all: yes

## Located files

- Routes: `backend/profile-routes.js` (1351 lines) — personal details, work
  locations, leave, CPD credentials/documents, notifications.
- Frontend: `frontend/current/profile.js`; tab banner
  `<!-- ============ PROFILE TAB ============ -->` at
  `frontend/current/mockup_v3.html:4703`.
- Tests: none. No file in `backend/tests/` or `backend/tests/integration/`
  targets `profile-routes.js` directly.

## Guard check

Every route has `requireAuth`. Owner/admin-elevated actions (leave
approve/reject, CPD approve/reject, credential verify, cross-user document
view) use inline `canApprove(user)`/`canViewAll(user)` helpers
(profile-routes.js:35-42), consistent with the file's own header comment
(lines 10-14: therapist self-only, admin view-all, owner approves).
`work-schedule/:userId` additionally uses
`requirePermission('view_all_travel')` (line 1155). Guards are present and
correct. Minor style note: approve/reject use inline role checks rather
than `permissions.js requirePermission`, a deviation from the stated
convention in `.claude/rules/backend-api.md`, but functionally sound — not
a defect.

## Tests and results

No test exists for leave, CPD, credentials, documents or notifications.
`tests/onboarding-security.test.js` mentions the string `/api/profile/leave`
once, incidentally, in an unrelated pre-employee-path-exclusion list (42/42
passed, but proves nothing about this feature).

**No test exercises submit, approve, or reject for leave or CPD — no round
trip, not even separately.**

## Open tasks from the tracker

- "Review Portal Structure" — todo (a manual click-through QA task, not a
  coding task).

## Commits in the window touching this

None. `git log 5a27679..172c30d -- backend/profile-routes.js
frontend/current/profile.js` (the real 21-commit window) is empty.

## Disagreement

The tracker's own `claude_update` said "needs-refinement... no automated
test exercises the actual submit-then-approve-or-reject round trip" —
implying something else about this feature IS tested. On independent
verification, **nothing at all** is tested, which is a step more severe
(`built-untested`, not `needs-refinement`). Flagging this because the
existing tracker text undersold the gap.

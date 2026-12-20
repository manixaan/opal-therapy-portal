# Employee Personal Page (My Profile Tab)

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** needs-refinement
**Addressed this window:** no
**Created (any code exists):** yes

## Located

- Routes: `backend/profile-routes.js` (leave, CPD, documents, credentials, work-schedule, notification-prefs, setup-status)
- Data access: inline in `profile-routes.js`; also `backend/credential-extraction.js`, `backend/credential-reminder.js`, `backend/onboarding-wizard-link.js`
- Frontend: `frontend/current/mockup_v3.html:4701` `<!-- ============ PROFILE TAB ============ -->`

## Guard check

Pass. All routes sit behind `requireAuth`. Approval/verification actions
(`leave/:id/approve`, `leave/:id/reject`, `cpd/:id/approve`, `cpd/:id/reject`,
`credentials/:id/verify`) are gated by an inline `canApprove(user)` helper
restricted to `role === 'owner'` (documented "RBAC 2026-08-06: HR-style
controls … are OWNER-ONLY"). `/api/profile/work-schedule/:userId` uses
`requirePermission('view_all_travel')`. Document access is scoped with
`doc.user_id !== req.user.id && !canViewAll(req.user)`.

## AI boundary

Pass — credential-scan extraction (`credential-extraction.js`) requires
`./ai/ai-gateway`, with its own classification/output-type entries.

## Tests and results

- `node --check`: clean on `profile-routes.js`, `credential-extraction.js`.
- Unit — `tests/credential-surface-guards.test.js`,
  `tests/frontend-stage2-guards.test.js`, `tests/frontend-stage3-guards.test.js`,
  `tests/onboarding-security.test.js`, `tests/security.test.js`,
  `tests/smart-route-backend.test.js`: **all pass** (weekly full unit run).
  None of these specifically exercises the approve/reject RBAC behaviour
  (`onboarding-security.test.js` only confirms `/api/profile/leave` is not a
  pre-employee-allowed path).
- Integration — `tests/integration/documents.itest.js`,
  `credential-scans.itest.js`, `audit.itest.js`: **all pass** (weekly full
  integration run). **None of these specifically exercises
  `/api/profile/leave/:id/approve|reject` or `/api/profile/cpd/:id/approve|reject`
  RBAC** — that gap is the reason for `needs-refinement`, not a failure.

## Why `needs-refinement`

The tracker's own next_action — "Add a test proving non-owner is refused and
owner is let through on the leave/CPD/credential approval routes" — names
exactly the gap found above: the code is correctly guarded (the owner-only
`canApprove` check does work) but no automated test asserts the 403-for-
non-owner / 200-for-owner behaviour on those specific routes. The "Review
Portal Structure" task is also still `todo`.

## TODO/FIXME

None found in `profile-routes.js` or `credential-extraction.js`.

## Open tracker tasks

- "Review Portal Structure" — `todo`, every checklist item unchecked. This
  is a manual QA-walkthrough task (click every button, confirm every
  workflow), not something a Claude Code session completes.

## Commits in the change window touching this feature

None of the located files changed in the last 14 days.

## Browser/E2E coverage

`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01) flow I ("Leave/CPD/documents")
only checked that the setup card and profile sections render and show
correct placeholder text — it explicitly did not exercise leave submission
or owner approval. No E2E spec covers this tab.

## Disagreement

None.

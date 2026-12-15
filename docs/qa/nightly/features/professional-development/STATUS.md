# Professional Development

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested** (correction — see below; an earlier
  draft of this file tonight said `proven`)
- Addressed this window (since last audit, 2026-12-14): no
- Created (any code located): yes

## Located files

Correction after merging in 2026-12-14's history: there are **two
separate, unrelated CPD systems** under this one tracker card, not one.

- **My Profile CPD** — `backend/profile-routes.js`: `GET`/`POST /api/profile/cpd`,
  approve/reject/delete; `requireAuth` + inline `canApprove()` for owner
  actions. Same code as the "Employee Personal Page (My Profile Tab)"
  feature. `backend/app-routes.js`'s `checkCpdHoursProgress()` (30hr/year
  target notification) and `backend/database.js`'s `cpd_activities` table
  support it. `frontend/current/profile.js` renders it.
- **Resource Hub CPD** — `backend/resource-hub-r2-routes.js`: learning
  resources carry `cpd_eligible`/`cpd_hours` fields (`GET /api/rh2/...`,
  confirmed in code tonight), self-scoped to `req.user.id` under
  `router.use('/api/rh2', requireAuth, ...)`. `frontend/current/resourcehub.js`
  renders it under the RESOURCES TAB. This half is fully tested — see
  `tests/integration/resource-hub-r2.itest.js` under the Clinical
  resources feature.

**Precision correction (verified in source tonight):** `canApprove()` in
`backend/profile-routes.js` is `user?.role === 'owner'` — literally
owner-only. An admin does **not** pass this gate either; it isn't
"owner/admin" as an earlier pass of this file said.

## Why this is built-untested, not proven

My Profile CPD's approve/reject gate has the same gap as Employee
Personal Page: **no test anywhere exercises `canApprove()` or the
approve/reject routes.** Confirmed by direct search tonight (`grep` for
`profile/leave.*approve`, `profile/cpd.*approve`, `canApprove` across all
of `backend/tests/` returns nothing). Resource Hub CPD, by contrast, is
fully tested. Net: more built and proven than the single "built-untested"
label suggests for half of this card — the gap is specifically the
cross-user approval path in My Profile CPD.

## Open tasks from the tracker

None recorded.

## Disagreement

This tracker feature has **zero description and zero tasks**, and
duplicates ground already covered by "Employee Personal Page (My Profile
Tab)". Flag to the team that these two cards may be the same work tracked
twice — worth merging or clarifying.

## Browser/E2E evidence

`docs/qa/BROWSER_QA_RESULTS.md` row **I** ("Leave/CPD/documents", 3/3)
covers general rendering, not a cross-user CPD approval.

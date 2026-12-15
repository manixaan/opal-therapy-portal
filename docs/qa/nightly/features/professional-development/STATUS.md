# Professional Development

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested** (correction — see below; an earlier
  draft of this file tonight said `proven`)
- Addressed this window (since last audit, 2026-12-14): no
- Created (any code located): yes

## Located files

This feature is **not** a separate subsystem — it is the CPD (Continuing
Professional Development) part of the My Profile tab, same code as the
"Employee Personal Page (My Profile Tab)" feature:

- `backend/profile-routes.js` — CPD activities: `GET`/`POST /api/profile/cpd`,
  approve/reject/delete; `requireAuth` + inline `canApprove()` for owner
  actions
- `backend/app-routes.js` — `checkCpdHoursProgress()` (30hr/year target
  notification check); `requireAuth` on `/api/notifications`
- `backend/database.js` — `cpd_activities` table
- `frontend/current/profile.js` — the CPD section of the Profile tab

## Why this is built-untested, not proven

Same underlying gap as Employee Personal Page: **no test anywhere
exercises the CPD approve/reject endpoint or `canApprove()`.** Confirmed
by direct search tonight (see that feature's STATUS.md for the exact
grep). The CPD GET endpoints and `checkCpdHoursProgress()` notification
logic are incidentally covered by the broader profile/security test suite,
but the owner-only approval gate itself is not.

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

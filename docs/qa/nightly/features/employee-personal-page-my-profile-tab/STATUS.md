# Employee Personal Page (My Profile Tab)

Tracker stage: idea · Tracker environment: none · Evidence label: **needs-refinement**
Addressed in change window (2026-11-18 to 2026-12-02): no — no commits touched the
located files in that period.
Created at all: yes — this is a fully built, largely guarded feature, far ahead of
the tracker's "idea" stage.

## Located files

- Frontend tab: `frontend/current/mockup_v3.html` lines 4676–4952 (`<!-- ============
  PROFILE TAB ============ -->`), covering Personal Details, Work Locations
  (incl. the "set your work locations" alarm banner), Leave, Professional
  Development (CPD), Professional Development Documents, Credentials, and
  Notifications.
- Frontend logic: `frontend/current/profile.js` (1909 lines, pinned `?v=13` in
  the shell at line 239).
- Backend: `backend/profile-routes.js` (1351 lines) — leave, CPD, documents,
  credentials, work-schedule, notification-prefs, setup-status endpoints.
  Mounted at `backend/server.js:516-517`.

## Guard check

Every route has `requireAuth`. Leave/CPD approve+reject and credential verify
(5 routes) use an inline helper `canApprove(user) { return user?.role ===
'owner'; }` instead of `requirePermission(...)`/`requireRole('owner')`.
**Verified this is functionally equivalent, not a gap**: the check runs first
in every one of the 5 handlers, before any data is touched, and returns the
same 403 shape as the standard middleware. It is a *style* deviation from the
`backend-api.md` convention ("adding a permission means adding it there, not
checking a role inline") — there is no registered `approve_leave`/`approve_cpd`
permission in `permissions.js`, so this can't be delegated or audited the same
way as other owner-only actions. Not a security defect; worth normalising.
`view_all_travel` route at line 1155 correctly uses `requirePermission`.

## Tests

- Unit (ran): `smart-route-backend.test.js`, `credential-surface-guards.test.js`,
  `frontend-stage2-guards.test.js`, `frontend-stage3-guards.test.js` — **351/351
  passed**. Covers work-schedule cross-user guard, credential route shape,
  setup-status surface, documents download link.
- Integration (attempted): `documents.itest.js`, `credential-scans.itest.js`,
  `readonly-and-hardening.itest.js` exist and by inspection cover document
  upload/download/cross-user-403/delete, owner-only credential verify, and
  read-only hardening. Could not get a clean run tonight — `pg_stat_activity`
  showed a second, concurrent process truncating the same
  `therapy_scheduler_audit_test` database mid-run (deadlocks, FK violations,
  spurious login 401s), matching the known concurrent-session risk in
  `tests.md`. Not attributed to the code; re-run alone to confirm.
- **No test anywhere** (unit, integration, or e2e) exercises leave request
  submission/approval/rejection or CPD activity submission/approval/rejection —
  the exact cross-portal workflow the tracker task asks to verify. No test
  covers `notification-prefs`.
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` row "I — Leave/CPD/documents"
  (✅ 3/3) exists but only checks that sections render and show no fake-success
  strings — it does not click Approve/Reject or submit a leave/CPD request.
  No Playwright e2e spec exists for the Profile tab.

## Open tasks (tracker)

- "Review Portal Structure" — status: **todo**. Notes ask for hands-on
  click-through testing of every button/workflow, not a report. This STATUS.md
  exists because the nightly audit writes one for every feature regardless;
  it does not replace the hands-on pass the task asks for.

## Commits in window

None touched `profile-routes.js`, `profile.js`, or `permissions.js` since
2026-11-18.

## Disagreement with tracker

Yes. Tracker stage is `idea` (why/who/what/outcome all empty), but the feature
is fully built, mostly guarded, and partially tested — the tracker has not
caught up to the code.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.

## Label-flip note
Last night's audit (2026-12-01) classified this feature `built-untested`.
Tonight it is `needs-refinement`. No code changed in between — both the
"no test coverage" condition (built-untested) and the "task still todo"
condition (needs-refinement) are true simultaneously, and the rubric in
scripts/nightly-audit/PROMPT.md doesn't say which one takes precedence
when both apply. See docs/qa/nightly/2026-12-02.md section 5.

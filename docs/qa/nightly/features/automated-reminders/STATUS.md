# Automated Reminders

Tracker stage: idea
Tracker environment: none
Evidence label: needs-refinement
Addressed this window (since 2026-11-27): no
Created (any code located): partially — one of the two bundled tasks only

This feature bundles two different things under one card. They are at opposite ends of "built":

## Task: Automated Client Appt Reminders — NOT located (untouched)
Searched for client-facing SMS/email appointment-reminder sends, a configurable reminder-offset setting, and any cron/sweep job that would trigger them. Found nothing — no route, no scheduled job, no SMS/email provider wiring for this purpose. `backend/snapshot-routes.js`'s "reminders" are personal, user-scoped to-dos for staff, not client-facing appointment confirmations, and are a different thing despite the name overlap. This sub-task is genuinely still at idea stage; no disagreement here.

## Task: Therapist Snapshot — located, guarded, tested
- `backend/snapshot-routes.js` — "Daily & Weekly Snapshot" (personal reminders + daily task list + billable-hours), strictly `user_id`-scoped, self-scoped by design per its header comment (uses `requireAuth` alone, which is the documented exception, not a missing guard)
- Frontend: the "Daily & Weekly Snapshot" report panel in `frontend/current/mockup_v3.html` (header snapshot icon, report-modal around line 25509), including the Daily/Weekly progress bars described in the tracker's "weekly utilisation index and daily sessions" wording
- Tests: `tests/snapshot-hours.test.js` — PASS (5 tests); `tests/integration/snapshot-billable-hours.itest.js`, `tests/integration/snapshot.itest.js` — PASS (9 tests)
- No E2E spec or `docs/qa/BROWSER_QA_RESULTS.md` entry specifically names the Snapshot panel, so this sub-part alone would be `tab-unproven` rather than fully `proven`.

## Commits in window (since 2026-11-27)
0 commits touched `backend/snapshot-routes.js` in the last 14 days. No reminder-automation code exists to have been touched.

## Disagreement
None for the primary idea (client reminders) — the tracker's "idea" stage is accurate for that. There is a smaller disagreement for the bundled "Therapist Snapshot" task: it is already built and partially tested, more than its "todo" status suggests, though nothing proves the tab itself renders correctly end to end.

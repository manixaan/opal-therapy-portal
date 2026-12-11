# Automated Reminders

Tracker stage: idea
Tracker environment: none
Evidence label: **split** — tab-unproven (Therapist Snapshot) / untouched (Automated Client Appt Reminders)
Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no
Created (any code located): partially — one of the two bundled tasks only

This feature bundles two different things under one card. They are at opposite ends of "built":

## Task: Automated Client Appt Reminders — NOT located (untouched)
Searched for client-facing SMS/email appointment-reminder sends, a configurable reminder-offset setting, and any cron/sweep job that would trigger them. Found nothing — no route, no scheduled job, no SMS/email provider wiring for this purpose. `backend/snapshot-routes.js`'s "reminders" are personal, user-scoped to-dos for staff, not client-facing appointment confirmations, and are a different thing despite the name overlap. This sub-task is genuinely still at idea stage; no disagreement here.

## Task: Therapist Snapshot — located, guarded, tested
- `backend/snapshot-routes.js` — "Daily & Weekly Snapshot" (personal reminders + daily task list + billable-hours), strictly `user_id`-scoped, self-scoped by design per its header comment (uses `requireAuth` alone, which is the documented exception, not a missing guard)
- Frontend: the "Daily & Weekly Snapshot" report panel in `frontend/current/mockup_v3.html` (header snapshot icon, report-modal around line 25509), including the Daily/Weekly progress bars described in the tracker's "weekly utilisation index and daily sessions" wording
- Tests: `tests/snapshot-hours.test.js` — PASS (5 tests); `tests/integration/snapshot-billable-hours.itest.js`, `tests/integration/snapshot.itest.js` — PASS (9 tests)
- No E2E spec or `docs/qa/BROWSER_QA_RESULTS.md` entry specifically names the Snapshot panel, so this sub-part is `tab-unproven` rather than fully `proven`.
- The tracker's own checklist for this task still marks a "minimise animation" item as undone — re-checked tonight and confirmed already implemented: `frontend/current/reports.js`'s `reportPanelGenie()` is a scale-and-fade shrink of the panel toward the header icon. This is a checklist/code disagreement, independent of the window-detection correction below.

## Commits in window
Zero. `origin/develop` HEAD (`5bcac10`) is byte-identical to the commit the
2026-12-10 audit examined. No reminder-automation code exists to have been
touched either way.

## Disagreement
None for the primary idea (client reminders) — the tracker's "idea" stage
is accurate for that; no code exists. Two smaller disagreements for the
bundled "Therapist Snapshot" task: (1) it is already built and tested,
more than its "todo" status suggests, though nothing proves the tab
renders correctly end to end; (2) the checklist's "minimise animation"
item is already done in code, contradicting its own "not done" marker.

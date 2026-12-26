# Automated Reminders

Tracker idea title: "24Hr Automatic Client Appt Reminders"
Tracker stage: idea · Tracker environment: none
Evidence label: **needs-refinement** (this card bundles two tasks at very different states; prior nights used a non-standard "split" label for it — see the per-task breakdown below, which carries the real detail)
Addressed since the last real audit (2026-12-24): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): partially — see split

## Split by task
This feature's two tasks are not comparable, so they are reported separately:

### Task: Automated Client Appt Reminders — evidence: `untouched`
Nothing in the codebase matches this idea. Searched for "reminder", "24hr"/"24-hour",
"confirm appointment" across all of `backend/` (excluding tests). The only reminder
infrastructure that exists is `backend/push/push-jobs.js` (Opa mobile staff push
notifications — "leave in N minutes", "notes owing" digest — entirely internal/staff-facing,
never touches clients) and `backend/credential-reminder.js` (an internal "finish your
credentials" onboarding nudge). No code anywhere sends an appointment-confirmation
message to a client; no configurable reminder lead-time; no outbound SMS/email job
tied to upcoming sessions. Nothing has been started.

### Task: Therapist Snapshot — evidence: `tab-unproven`
- Located: `backend/snapshot-routes.js` (header: "STRICTLY user-scoped... NO cross-user access for ANY role"), mounted in `server.js:614`, endpoints `/api/snapshot/reminders`, `/api/snapshot/tasks`, `/api/snapshot/billable-hours`. `backend/billing/snapshot-hours.js` (billable-hours computation shared with invoicing).
- Frontend: not a separate tab — the header-icon modal panel (`#report-modal`) in `frontend/current/reports.js` (`openReportPanel('daily'|'weekly', ...)`): daily sessions/travel/gaps/billable-hours progress, weekly billable-hours view.
- Guard check: pass, self-scoped by design (every query `user_id = req.user.id`); `/api/snapshot/billable-hours` additionally requires any of `read_only|therapist|admin|owner` (effectively everyone, consistent with personal productivity data).
- Tests: `npx jest tests/snapshot-hours.test.js` → **5/5 passed**. `node --check snapshot-routes.js` → OK. `npx jest --config jest.integration.config.js tests/integration/snapshot.itest.js tests/integration/snapshot-billable-hours.itest.js --runInBand` → **2 suites, 9 passed**.
- No e2e spec or `BROWSER_QA_RESULTS.md` entry references the Snapshot panel.

## Open tracker tasks
- Automated Client Appt Reminders — todo
- Therapist Snapshot — todo

## Commits in the window
None since the real last audit (2026-12-24); none since 2026-12-17.

## Disagreement with tracker
None. The tracker's own existing `claude_update` ("the client appointment reminder hasn't been built yet, but the Therapist Snapshot panel already exists and just needs a browser check") is accurate and this audit found nothing to contradict it. Worth a human decision: Snapshot implements "billable hours" progress rather than a literal "utilisation index" — confirm with the practice owner whether that already satisfies the Therapist Snapshot task or a distinct weekly-utilisation-% figure is still wanted.

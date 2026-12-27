# Automated Reminders

Tracker idea title: "24Hr Automatic Client Appt Reminders"
Tracker stage: idea · Tracker environment: none
Evidence label: **needs-refinement** (this card bundles two tasks at very different states; prior nights used a non-standard "split" label for it — see the per-task breakdown below, which carries the real detail)
Addressed since the last audit (2026-12-26): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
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
- Tests (re-run fresh tonight): `npx jest tests/snapshot-hours.test.js` → **5/5 passed** (identical to prior nights). `node --check snapshot-routes.js` → OK. Integration (`snapshot.itest.js`, `snapshot-billable-hours.itest.js`): part of tonight's full `npm run test:integration` weekly run rather than a separate invocation — see Technical detail.
- No e2e spec or `BROWSER_QA_RESULTS.md` entry references the Snapshot panel.
- Re-confirmed tonight: grepped all of `backend/` (excluding tests) for "reminder"/"24hr"/"24-hour"/"confirm appointment" again — only the same two internal/staff-facing hits (`backend/push/push-jobs.js`, `backend/credential-reminder.js`); still nothing client-facing.

## Open tracker tasks
- Automated Client Appt Reminders — todo
- Therapist Snapshot — todo

## Commits in the window
None since the last audit (2026-12-26); none since 2026-12-17.

## Disagreement with tracker
None. The tracker's own existing `claude_update` ("the client appointment reminder hasn't been built yet, but the Therapist Snapshot panel already exists and just needs a browser check") is accurate and this audit found nothing to contradict it. Worth a human decision: Snapshot implements "billable hours" progress rather than a literal "utilisation index" — confirm with the practice owner whether that already satisfies the Therapist Snapshot task or a distinct weekly-utilisation-% figure is still wanted.

# Automated Reminders

Tracker idea title: "24Hr Automatic Client Appt Reminders"
Tracker stage: idea · Tracker environment: none
Evidence label: **needs-refinement** (this card bundles two tasks at very different states; see the per-task split below, which carries the real detail)
Addressed since the last audit (2026-12-27): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): partially — see split

## Split by task
This feature's two tasks are not comparable, so they are reported separately:

### Task: Automated Client Appt Reminders — evidence: `untouched`
Nothing in the codebase matches this idea. Searched tonight for "reminder", "24hr"/"24-hour",
"confirm appointment", "sms", "twilio" across all of `backend/` (excluding tests). The only
reminder infrastructure that exists is `backend/push/push-jobs.js` (Opa mobile staff push
notifications — entirely internal/staff-facing, never touches clients) and
`backend/credential-reminder.js` (an internal "finish your credentials" onboarding nudge).
No code anywhere sends an appointment-confirmation message to a client; no configurable
reminder lead-time; no outbound SMS/email job tied to upcoming sessions. Nothing has been
started — matches the tracker's own next_action.

### Task: Therapist Snapshot — evidence: `tab-unproven`
- Located: `backend/snapshot-routes.js` (header: "STRICTLY user-scoped... NO cross-user access
  for ANY role"), mounted in `server.js:614`, endpoints `/api/snapshot/reminders`,
  `/api/snapshot/tasks`, `/api/snapshot/billable-hours`. `backend/billing/snapshot-hours.js`
  (billable-hours computation shared with invoicing).
- Frontend: not a separate tab — the header-icon modal panel (`#report-modal` in
  `frontend/current/mockup_v3.html:25509-25524`) driven by `frontend/current/reports.js`
  (`openReportPanel('daily'|'weekly', ...)`): daily sessions/travel/gaps/billable-hours
  progress, weekly billable-hours view ("Weekly utilisation digest").
- Guard check: pass, self-scoped by design (every query `user_id = req.user.id`).
- Tests (re-run fresh tonight): `npx jest tests/snapshot-hours.test.js` → **5/5 passed**.
  `DB_NAME=therapy_scheduler_auditc DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/snapshot.itest.js tests/integration/snapshot-billable-hours.itest.js --runInBand` → **9/9 passed**.
- No e2e spec or `docs/qa/BROWSER_QA_RESULTS.md` entry references the Snapshot/report panel.

## Open tracker tasks
- Automated Client Appt Reminders — todo
- Therapist Snapshot — todo (checklist: 2 of 7 top-level items marked done — see disagreement)

## Commits in the window
None since the last audit (2026-12-27); none since 2026-12-17.

## Disagreement with tracker
**New tonight.** The Therapist Snapshot task's checklist marks "Create minimise function on
snapshot" as `done: true`. Grepped `frontend/current/reports.js`, `frontend/current/mockup_v3.html`
and every `frontend/current/*.css` file tonight for "minimis(e/ing)", "minimiz(e/ing)",
"collapse" and "shrink" near the report modal: no match anywhere. The report modal
(`#report-modal`) has only a close button (`#report-close-btn`) — no minimise control, no
animation. The sibling checklist item "Add animation minimising window towards the top right
hand side" is correctly left `done: false`. "Create minimise function on snapshot" is arguable
either way: `reports.js:71-90` does make the panel "shrink back into" its triggering icon on
close (`reportPanelAnchorTo`), but that is a close animation — `_reportOpen` is set straight to
`false` (line 194), so there is no persisted minimized-but-still-open state, which is what
"minimise" usually implies and what the sibling not-done item (move it to the top-right) seems to
build toward. Worth a human call rather than this audit asserting it outright, but as written
the checklist item overstates what exists. The other
done item, "Find where the snapshot lives in the portal", does match this audit's own finding
and is accurate.

Separately (unchanged from prior nights): the tracker's own `claude_update` ("the client
appointment reminder hasn't been built yet, but the Therapist Snapshot panel already exists and
just needs a browser check") remains accurate. Worth a human decision: Snapshot implements
"billable hours" progress rather than a literal "utilisation index" — confirm with the practice
owner whether that already satisfies the Therapist Snapshot task or a distinct weekly-utilisation-%
figure is still wanted.

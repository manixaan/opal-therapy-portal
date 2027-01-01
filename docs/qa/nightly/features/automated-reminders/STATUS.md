# Automated Reminders

Tracker idea title: "24Hr Automatic Client Appt Reminders"
Tracker stage: idea · Tracker environment: none
Evidence label: **needs-refinement** (this card bundles two tasks at very different states; see the per-task split below)
Addressed since the last audit (2026-12-30): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): partially — see split

## Split by task

### Task: Automated Client Appt Reminders — evidence: `untouched`
Nothing in the codebase matches this idea. Re-searched tonight for "reminder", "24hr"/"24-hour",
"confirm appointment", "sms", "twilio" across `backend/` (excluding tests). The only reminder
infrastructure that exists is `backend/push/push-jobs.js` (Opa mobile staff push notifications,
internal/staff-facing only) and `backend/credential-reminder.js` (an internal onboarding nudge).
`backend/mobile-routes.js`'s own "reminder" references are the internal `snapshot_reminders` task
table, not client-facing. No code anywhere sends an appointment-confirmation message to a client.

### Task: Therapist Snapshot — evidence: `tab-unproven`
- Located: `backend/snapshot-routes.js` (self-scoped by design — every query `user_id = req.user.id`),
  mounted in `server.js:614`, endpoints `/api/snapshot/reminders`, `/api/snapshot/tasks`,
  `/api/snapshot/billable-hours`. `backend/billing/snapshot-hours.js` (billable-hours computation).
- Frontend: not a separate tab — the header-icon modal panel (`#report-modal` in
  `frontend/current/mockup_v3.html`) driven by `frontend/current/reports.js`.
- Guard check: pass, self-scoped by design.
- Tests (re-run fresh tonight): `npx jest tests/snapshot-hours.test.js` → **5/5 passed**.
  `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/snapshot.itest.js tests/integration/snapshot-billable-hours.itest.js --runInBand` → **9/9 passed** (part of tonight's combined 382-test batch).
- No e2e spec or `docs/qa/BROWSER_QA_RESULTS.md` entry references the Snapshot/report panel.

## Open tracker tasks
- Automated Client Appt Reminders — todo
- Therapist Snapshot — todo (checklist: 2 of 7 top-level items marked done — see disagreement)

## Commits in the window
None since the last audit (2026-12-30); none since 2026-12-17.

## Disagreement with tracker
Unchanged from last night: the Therapist Snapshot task's checklist marks "Create minimise function
on snapshot" as `done: true`. Re-checked `frontend/current/reports.js` and `mockup_v3.html` tonight:
the report modal has only a close-and-shrink-to-anchor animation (`reportPanelAnchorTo`), which sets
`_reportOpen` to `false` on close — there is no persisted minimized-but-still-open state. The sibling
checklist item "Add animation minimising window towards the top right hand side" is correctly left
`done: false`. Worth a human call on whether the existing animation satisfies the done item.

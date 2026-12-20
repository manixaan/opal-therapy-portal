# Automated Reminders

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** split — "Automated Client Appt Reminders" is **untouched**; "Therapist Snapshot" is **needs-refinement**
**Addressed this window:** no
**Created (any code exists):** no, for client reminders; yes, for the Snapshot

## Located — "Automated Client Appt Reminders"

**None found.** No SMS/Twilio integration, no cron/scheduler
(`grep -rl "node-cron\|cron.schedule"` across `backend/` → zero hits), no
code path that sends a client a pre-appointment confirmation message. The
only "reminder" code that exists is unrelated: `backend/credential-reminder.js`
(employee credential-completion nudges) and `backend/snapshot-routes.js`'s
`/api/snapshot/reminders` (a therapist's own personal to-do reminders on
their Snapshot widget, self-scoped to that user). This sub-feature is
entirely unbuilt.

## Located — "Therapist Snapshot"

- Routes: `backend/snapshot-routes.js` (`/api/snapshot/billable-hours`, `/reminders`, `/tasks`)
- Frontend: `frontend/current/reports.js` + the "Daily & Weekly Snapshot"
  modal in `mockup_v3.html` (`#report-modal`, ~L25509; opened via the header
  icon at L4552; auto-open logic at L8710-8734; billable-target/progress-bar
  settings at L6988-7275). It is a modal/panel, not a tab — no
  `============ TAB` banner.

## Guard check (Snapshot)

Pass — self-scoped by design. `router.use('/api/snapshot', requireAuth)`
(the file's own header comment: "single choke point in
permissions.requireAuth, no extra denies here"), matching the documented
exception for personal-data routers. `GET /api/snapshot/billable-hours`
additionally has an explicit (redundant but harmless)
`requireRole('read_only','therapist','admin','owner')`.

## Tests and results (Snapshot)

- `node --check`: clean on `snapshot-routes.js`.
- Unit — `backend/tests/snapshot-hours.test.js`: **passes** (weekly full
  unit run).
- Integration — `backend/tests/integration/snapshot.itest.js`,
  `snapshot-billable-hours.itest.js`: **all pass** (weekly full
  integration run: 108/109 suites passed overall; the one failure is
  unrelated — see Professional Development's STATUS.md).

## TODO/FIXME

None found in `snapshot-routes.js`.

## Open tracker tasks

- "Automated Client Appt Reminders" — `todo`, full checklist unstarted
  (which channel, how the client confirms, the editable time-ahead
  setting, the checker job, test run). Matches the "nothing built" finding
  above.
- "Therapist Snapshot" — `todo` overall, but 2 of ~6 checklist items are
  already done: "Find where the snapshot lives in the portal" ✓, "Create
  minimise function on snapshot" ✓. Still open: "Add animation minimising
  window towards the top right hand side", the weekly-utilisation-index
  display decision, and the refreshed-layout testing.

## Commits in the change window touching this feature

None — `snapshot-routes.js` and `reports.js` have 0 commits in the last 14 days.

## Disagreement

None.

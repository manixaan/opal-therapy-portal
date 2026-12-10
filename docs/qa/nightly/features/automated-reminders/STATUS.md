# Automated Reminders

This card bundles two unrelated tasks with very different states. The
header label below reflects the more-built one (Therapist Snapshot); see
the per-task breakdown for the other.

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven** (driven by Therapist Snapshot; the
  appointment-reminder task is separately **untouched** — see below)
- Addressed in this change window (`5bcac10..5bcac10`, since the 2026-12-09
  audit — **zero commits**, nothing has landed on `develop` overnight): no,
  for either task — see "Recency" below for the two older Snapshot commits
  a wider lookback turns up
- Created at all (any located code): yes, for Snapshot only

## Task 1 — Therapist Snapshot (tab-unproven)

### Located files
- Routes: `backend/snapshot-routes.js` (self-scoped by design — the file's
  own header states "every read and write filters WHERE user_id =
  req.user.id... NO cross-user access for ANY role")
- Frontend: `frontend/current/reports.js` — "Daily & Weekly Snapshot"
  module (panel shell, metrics, Snapshot Day V2 reminder/task list), opened
  from the header icon (`data-help="header-report"`, `mockup_v3.html:4552`)

### Guard check
`router.use('/api/snapshot', requireAuth)` only, no further role check —
correct per the self-scoped-by-design exception (verified: every query
filters by `req.user.id`; a foreign row 404s).

### Tests
- Unit: `tests/snapshot-hours.test.js` — 5 passed
- Integration (`DB_NAME=therapy_scheduler_audit_c`):
  `snapshot.itest.js`, `snapshot-billable-hours.itest.js` — 9 passed

### Minimise-animation checklist item
The tracker's checklist still shows "Add animation minimising window
towards the top right hand side" as **not done** (only "Create minimise
function on snapshot" is checked). The code disagrees: `closeReportPanel()`
in `reports.js` already runs a "genie" scale-and-fade animation
(`reportPanelGenie`) that shrinks the panel toward its anchor — the header
report icon — exactly the minimise-to-the-header-icon behaviour the
checklist describes. **Worth a person re-checking that checklist item
rather than building it again.**

### Browser/E2E coverage
None. No entry in `docs/qa/BROWSER_QA_RESULTS.md` and no spec in
`e2e/tests/` mentions the snapshot/report panel. This is why the label is
`tab-unproven` rather than `proven`: the backend is guarded and tested, but
nothing proves the panel actually renders and works for a user.

### Recency
`origin/develop` HEAD is still `5bcac10`, unchanged since the 2026-12-09
audit, so the real window is zero commits. A wider lookback over
`backend/snapshot-routes.js` turns up two older commits — `da06824`
(round minutes, "Not billed" base, real client counts) and `7c63bf8`
(weekly billable hours from invoicing's own plan) — both of which predate
last night's audit and are not new tonight.

## Task 2 — Automated Client Appt Reminders (untouched)

### Located files
None. Searched `backend/*.js` for "reminder", "sms", "twilio",
"appointment confirm" — the only reminder-shaped code found is
`backend/credential-reminder.js`, an unrelated internal nudge to finish
onboarding credentials, not a client-facing appointment reminder. No
scheduler, no outbound SMS/email provider, no confirm-step endpoint exists.

### Tests
None exist; none apply.

### Recency
No commits in the window — nothing to be recent about.

## Disagreement

The tracker stage `idea` undersells Snapshot (which is built, guarded and
unit/integration-tested) and correctly reflects the reminder task (which
has no code at all). Net: no overstatement to flag at the card level, but
the two tasks should probably not share one evidence label going forward.

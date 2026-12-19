Feature: Automated Reminders
Tracker stage: idea · Tracker environment: none
Evidence label: needs-refinement
Addressed in change window (since last audit, 2026-12-18): no — 0 commits since then; develop unchanged
Created (any located code): yes, for half the card (Therapist Snapshot); no for the other half (client appointment reminders)

## Located files
This card bundles two different sub-items with very different states.

**Therapist Snapshot** — built:
- `backend/snapshot-routes.js` — personal reminders/tasks/billable-hours
  endpoints (`/api/snapshot/reminders`, `/api/snapshot/tasks`,
  `/api/snapshot/billable-hours`). Header comment: "Snapshot Day Personal
  reminders + daily tasks; strictly user-scoped."
- Frontend: no separate widget file — the "Daily & Weekly Snapshot"
  (billable-hours progress, travel summary, idle gaps, recommendations) is
  rendered inline in `frontend/current/mockup_v3.html` (report modal,
  lines ~4552, 25509-25517, 27959-27960).

**24Hr Automatic Client Appointment Reminders** — not built:
No implementing code was found anywhere in `backend/*.js`. Existing
"reminder"-named code is unrelated: `credential-reminder.js` (credential
expiry nudges), a case-note reminder check in `app-routes.js`, CPD
reminders, and `onboarding-expiry.js` timers. No cron library, no SMS
integration targets client appointments. This sub-item is genuinely
idea-stage.

## Guard check (Snapshot only)
`router.use('/api/snapshot', requireAuth)` — `requireAuth` alone, no
separate role middleware, **except** `/api/snapshot/billable-hours` which
adds `requireRole('read_only','therapist','admin','owner')`. The file's
header comment explicitly documents that every read/write filters on
`WHERE user_id = req.user.id`, and that read-only GETs are deliberately
allowed because unsafe methods are already blocked at the single
`requireAuth` choke point — **self-scoped by design**, not a gap.

## Tests and results
Unit — ran tonight, all pass: `snapshot-hours.test.js` (part of the 387-
test onboarding/profile batch, 0 failures). Integration — `snapshot.itest.js`,
`snapshot-billable-hours.itest.js` exist; see the brief's Technical detail
for tonight's run. No test exists for client-appointment reminders because
no code exists to test.

No E2E spec and no entry in `docs/qa/BROWSER_QA_RESULTS.md` for either
sub-item.

## Open tasks from tracker
- "Automated Client Appt Reminders" — todo.
- "Therapist Snapshot" — todo.

## Commits in this window
None — 0 commits since the last audit (2026-12-18); develop hasn't moved.

## Disagreement
None — the tracker's own next_action already separates the two correctly
("For Snapshot: log a browser walkthrough. For reminders: review what Opal
stores about appointments before building.") and matches what the code
shows: Snapshot exists and is tested but unproven in a browser; appointment
reminders do not exist yet.

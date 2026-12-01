# Automated Reminders

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement** (this card bundles two unrelated sub-asks with very different evidence — see below)
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): yes for the Snapshot
  half — `backend/billing/snapshot-hours.js` and `backend/snapshot-routes.js` both changed
  via `feat(snapshot): weekly billable hours come from invoicing's own plan`. No for the
  client-reminder half (nothing exists to address).
- Created: partially — see split below.

## Located files
- **Client-facing 24hr appointment reminders**: nothing located. Grepped `backend` for
  "reminder", "24.hour", "appt.remind" and session-confirmation language; every hit is
  either staff-facing (credential reminders, Outlook-sync-failure notifications,
  onboarding reminders) or the mobile "leave now"/"notes owing" push jobs
  (`backend/push/push-jobs.js`) — not a client-facing booking-confirmation message.
  **Nothing in the codebase matches this sub-idea.**
- **Therapist Snapshot**: `backend/snapshot-routes.js` (self-scoped, personal data),
  `backend/billing/snapshot-hours.js`. Frontend: the "Daily & Weekly Snapshot" report
  panel in `mockup_v3.html` (header icon, `openReportPanel('daily', ...)`), plus
  `frontend/current/reports.js`.

## Guard check
- `snapshot-routes.js:30` — `router.use('/api/snapshot', requireAuth)`. **Self-scoped by
  design**: header comment states "STRICTLY user-scoped: every read and write filters
  WHERE user_id = req.user.id. There is NO cross-user access for ANY role."

## Tests and results (re-run tonight by the orchestrating session itself)
- `tests/snapshot-hours.test.js` — pass (part of the 95-suite, 3,140-test, 0-failed unit batch;
  an earlier draft of this file cited "189/189" for a differently-scoped run — not re-verified
  as such, dropped in favour of the confirmed aggregate).
- `tests/integration/snapshot.itest.js`, `tests/integration/snapshot-billable-hours.itest.js` — **9/9 pass**, confirmed in isolation.
- No browser QA entry and no e2e spec mentions "snapshot" — the panel has never been proven in a real browser.

## Open tasks from the tracker
- **Automated Client Appt Reminders** (todo) — "send a message to the clients 24hrs
  beforehand ... to prompt them to confirm before rocking up to them not being there" — not built.
- **Therapist Snapshot** (todo) — "refine and test how this looks like. One key metric
  is utilisation index for the week and also their daily sessions" — code exists and is
  tested at the API level, but un-proven in a browser.

## Disagreement
Tracker stage `idea` undersells the Snapshot half (real, tested, actively-maintained
code) and fairly describes the client-reminder half (nothing exists). The card conflates
two unrelated pieces of work; recommend splitting it in the tracker.

# Automated Reminders

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **needs-refinement** (re-confirmed 2026-12-07 by re-reading the guard and re-running the tests fresh against commit `df80f88` — unchanged since 2026-12-05)
- Addressed this window (real window: `9e4a09b..df80f88`, 133 commits since the 2026-12-06 audit): **no**
- Created (any located code): **yes** (Therapist Snapshot only)

## Located

- Therapist Snapshot: `backend/snapshot-routes.js` — `router.use('/api/snapshot', requireAuth)` only, but the file header explicitly documents strict `user_id` scoping with "NO cross-user access for ANY role" — self-scoped by design, matches the CLAUDE.md exception. Frontend: a header-icon report panel (`openReportPanel('daily', …)`), not a dedicated tab — `mockup_v3.html` ~lines 4556, 6998-7285, 8720-8725.
- Automated Client Appt Reminders: **nothing located**. Exhaustively searched (`reminder`, `appt.*reminder`, `24.?hr`) — the only hits are `credential-reminder.js` (unrelated: onboarding-credential nudges) and internal therapist task reminders (`/api/snapshot/reminders`, a different thing). No client-facing SMS/email appointment-confirmation system or scheduled job exists anywhere in `backend/`.

## Tests

- Unit: `tests/snapshot-hours.test.js` — **5/5 pass**. No tests exist for client reminders (no code to test).
- Integration (`DB_NAME=therapy_scheduler_audit`): `tests/integration/snapshot-billable-hours.itest.js`, `snapshot.itest.js` — **9/9 pass**.
- `node --check snapshot-routes.js`: clean. No `minimis*` string anywhere in `mockup_v3.html` — the animation checklist item genuinely has no code yet.

## Open tasks from the tracker

Both tasks (Automated Client Appt Reminders, Therapist Snapshot) are `todo`. Snapshot's own checklist shows "Create minimise function" done but "Add animation minimising window" still open — a genuine, specific gap, not just stale tracker bookkeeping.

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work — none touch `snapshot-routes.js` or appointment-reminder code (which still doesn't exist anywhere in `backend/`).

## Reason

Therapist Snapshot is built, guarded and fully tested, with billable hours sourced from the real invoicing plan — but the minimise-animation item from its own checklist is still open. Automated Client Appt Reminders, the feature's actual title, has no code at all yet; it needs a delivery-channel decision (SMS vs email, provider, cost) before any build work.

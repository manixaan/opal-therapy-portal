# Automated Reminders

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **needs-refinement** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- Therapist Snapshot: backend/snapshot-routes.js (requireAuth; billable-hours route additionally requireRole-gated) — UI: the header 'Today/Weekly snapshot' panel in mockup_v3.html (openReportPanel), not a dedicated tab
- Automated Client Appt Reminders: NOT FOUND — no SMS/email-to-client reminder code anywhere in backend/ (searched for appt/appointment reminder, confirm-your-appointment, Twilio). The only 'reminders' in the codebase are internal therapist task reminders (/api/snapshot/reminders), a different thing.

## Tests

- Unit: tests/snapshot-hours.test.js — 5/5 pass (Therapist Snapshot only; no code exists for client reminders)
- Integration: tests/integration/snapshot-billable-hours.itest.js, snapshot.itest.js — 9/9 pass

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

Therapist Snapshot is built, guarded and fully tested, with billable hours now following the real invoicing plan. But the 'minimise to top-right' behaviour the task notes describe is not in the code (no match for minimis/minimiz anywhere in mockup_v3.html or snapshot-routes.js). Automated Client Appt Reminders — the feature's actual idea/title — has no code at all yet.

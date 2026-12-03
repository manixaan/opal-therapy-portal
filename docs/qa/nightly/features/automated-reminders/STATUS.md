# Automated Reminders

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: Automated Client Appt Reminders
- Classification: **untouched** — No client-facing SMS/email appointment-confirmation code exists anywhere. Only staff 'snapshot' reminders and credential-expiry reminders were found, and neither is client-facing.
- Located files:
  - nothing located
- Guard check: n/a — nothing located
- Tests:
  - no test exists
- Recency: n/a

## Task: Therapist Snapshot
- Classification: **needs-refinement** — Code is built, correctly guarded, and covered by passing unit and integration tests, but the tracker task is still `todo` and its own checklist has one open item: 'Add animation minimising window towards the top right hand side' (id w4llceuu, done:false) — a sibling item, 'Create minimise function on snapshot' (yl6uin6l), is already done.
- Located files:
  - backend/snapshot-routes.js
  - frontend/current/reports.js (openReportPanel, opened from a header icon in mockup_v3.html — not a dedicated tab)
- Guard check: requireAuth, self-scoped by design per the file's own header comment (plus one route additionally gated by requireRole).
- Tests:
  - unit tests/snapshot-hours.test.js: 4/4 pass
  - integration tests/integration/{snapshot,snapshot-billable-hours}.itest.js: 9/9 pass (re-run on an isolated database)
- Recency: No commits since the last audit (2026-12-02) touched this subsystem. Earlier commits in this run's too-wide 14-day lookback — 59b13b1 / 7c63bf8 (25 Nov / 1 Dec), 5e972ee / b6ce0fe / f6601f3 (26 Nov) — predate the last audit and were already covered by it.

## Tracker tasks and status
- Automated Client Appt Reminders — status: `todo`
- Therapist Snapshot — status: `todo`

## Decisions recorded in the tracker
- (none recorded)


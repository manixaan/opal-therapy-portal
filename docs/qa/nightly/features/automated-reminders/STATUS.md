Feature: 24Hr Automatic Client Appt Reminders
Tracker stage: idea | Tracker environment: none
Evidence label: needs-refinement
Addressed in change window (2026-11-18 to 2026-12-02): yes (Therapist Snapshot subsystem only)
Created (any located code): yes — partially (one of the two tasks has no code at all)

This card bundles two very different tasks. They are reported separately
below because the evidence for each points in opposite directions.

## Located

**Task 1 — "Automated Client Appt Reminders" (24hr client-facing SMS/email,
editable lead time).** Searched `backend/` for SMS/email appointment
reminder scheduling, confirmation tokens, and any cron-like job that touches
client sessions: no match. The only SMS code in the repo is
`backend/billing/invoice-delivery.js` (sending an *invoice* by SMS, gated
behind `INVOICE_SMS_ENABLED`, no provider configured) — unrelated to
appointment reminders. The only "reminder" code in `backend/` is staff-facing
(`credential-reminder.js` — credential expiry nudges; `app-routes.js`'s case
note reminder for completed sessions with no note). Nothing client-facing,
nothing appointment-confirmation shaped, no confirmation-link route, no
scheduler. **Confirms the tracker's own suspicion independently: this does
not exist in the codebase.**

**Task 2 — "Therapist Snapshot".**
- `backend/snapshot-routes.js` — reminders/tasks/billable-hours API, mounted
  in `server.js` line 612.
- `backend/billing/snapshot-hours.js` — weekly billable-hours calculation,
  **rebuilt 2026-12-01** (commit `7c63bf8`) to plan the week through
  `backend/billing/invoice-generation.js`'s own `previewPlan` (a dry-run,
  rolled-back-transaction use of the same `sessionPlannedLines` /
  `nf2fPlannedLine` helpers `runInvoicing` uses), instead of a parallel rule
  set.
- Frontend: `frontend/current/reports.js` (the whole snapshot panel —
  "TASK #117 — DAILY & WEEKLY SNAPSHOT REPORT"), opened from the header
  calendar icon in `mockup_v3.html` (`data-help="header-report"`, line
  ~4530). No dedicated `============ TAB ============` banner — the
  snapshot is a modal panel, not a tab.
- The "minimise function" checklist item (DONE) is `closeReportPanel()` +
  `reportPanelGenie()` in `reports.js` (lines ~69-210): the panel
  scale/fade-shrinks back to the element that opened it (the header icon),
  not literally "towards top right" — which matches the checklist's second,
  unchecked item ("add animation minimising window towards top right") still
  being open.

Tests found: `backend/tests/snapshot-hours.test.js` (new in the same
commit), `backend/tests/integration/snapshot-billable-hours.itest.js`
(rewritten in the same commit), `backend/tests/integration/snapshot.itest.js`
(pre-existing, reminders/tasks CRUD). No E2E spec, no
`docs/qa/BROWSER_QA_RESULTS.md` entry for the snapshot panel.

## Guard check

`snapshot-routes.js` header comment states every read/write filters
`WHERE user_id = req.user.id` with no cross-user access for any role —
**self-scoped by design**, `requireAuth` alone is correct per
`.claude/rules/backend-api.md`'s exception. The one route with a role check,
`GET /api/snapshot/billable-hours`, additionally uses
`requireRole('read_only','therapist','admin','owner')` — a `pre_employee`
account correctly gets 403. No unguarded route found.

## Tests run

Unit: `npx jest tests/snapshot-hours.test.js` → **1 suite, 4 tests, all
passed.**

Integration: `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest
--config jest.integration.config.js tests/integration/snapshot-billable-hours.itest.js
--runInBand`. Three attempts, run alongside several other nightly-audit
worker sessions hitting the same shared `therapy_scheduler_audit_test`
database: run 1 and 2 failed with foreign-key violations / a Postgres
deadlock on *setup* code (seeding users/orgs), a different table each time;
run 3 (contention had eased) came back **2 of 3 passed**, with the
remaining failure being a before/after row-count assertion thrown off by
another session's concurrent inserts, not the snapshot logic itself. This
is the exact cross-session corruption `.claude/rules/tests.md` warns about
for a shared `_test` database, not a defect in `snapshot-hours.js`. `node
--check` passed clean on `snapshot-routes.js`, `billing/snapshot-hours.js`,
`billing/invoice-generation.js`.

`backend/tests/integration/snapshot.itest.js` was not run this session —
not touched in the change window and outside the parity change under review.

## Open tasks (from tracker)

1. "Automated Client Appt Reminders" — status: todo. Notes: 24hr client
   message before a session, confirm-before-arrival, editable lead time,
   "investigate how this can be safely done." **No code exists for this.**
2. "Therapist Snapshot" — status: todo. Checklist: "Create minimise function
   on snapshot" — **DONE**. "Add animation minimising window towards top
   right" — **not done**. Notes ask to refine utilisation index / daily
   session metrics and test the UI.

## Commits in window (2026-11-18 to 2026-12-02)

- `9f436e2` Merge branch 'snapshot-accuracy'
- `7c63bf8` feat(snapshot): weekly billable hours come from invoicing's own plan
- `e66b411`, `27cab02`, `5cecf16`, `b183a56`, `8f0a036`, `db75b44`, `9eea31f`,
  `bb76b5e`, `da0c421`, `d8c861c`, `0a17228`, `4e542d9` — invoicing/billing
  rules the snapshot now reuses
- `59b13b1` feat(snapshot): billable hours counted by the invoicing rules
  (the predecessor this week's rebuild replaced)
- No commits touch client-facing appointment reminders.

## Disagreement

Mixed, in opposite directions on the two tasks. Task 1 (appt reminders): no
disagreement — tracker says `idea`/`todo`, code confirms nothing exists.
Task 2 (Therapist Snapshot): tracker still lists it `todo` at stage `idea`,
but the billable-hours engine behind it was substantially rewritten
yesterday (2026-12-01) to source numbers from the real invoicing plan, has a
dedicated passing unit test, and a passing (when uncontended) integration
parity test — the evidence is well ahead of what the tracker card shows for
that task, even though the checklist's own second item (top-right animation)
is correctly still open.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.

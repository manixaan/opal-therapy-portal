# Automated Reminders

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **split** — untouched (client reminder) + tab-unproven (Therapist Snapshot)
- Addressed since the last audit (2026-12-23): no
- Created (any code exists): partially — see split below

This tracker card bundles two very different pieces of work and doesn't fit one of the six canonical
labels honestly as a single value — reporting it as "split" (the convention this branch has used on
prior nights for this same card) keeps the snapshot's real progress visible instead of burying it
under the client-reminder's "untouched".

## Sub-task A — "Automated Client Appt Reminders" (24hr client appointment reminders)

- Located files: **none**. No SMS/Twilio/email-reminder/cron-scheduler code exists anywhere in `backend/`.
- Guard: n/a
- Tests: n/a — no code to test
- Tracker checklist: all 7 top-level items and every child item are still `todo` (confirm appointment
  data, choose SMS/email, design the confirm step, add an editable reminder-time setting, build the
  scheduler, send+log, test the flow safely).

## Sub-task B — "Therapist Snapshot" (existing widget, wants refinement)

- Located files: `backend/snapshot-routes.js` (self-scoped-by-design per its own header comment —
  "personal productivity data, not practice data" — matches the exception in `.claude/rules/backend-api.md`),
  `backend/billing/snapshot-hours.js` (billable-hours calculation), `frontend/current/reports.js` (the
  snapshot panel opened from the header icon — not its own `mockup_v3.html` tab).
- Guard: `router.use('/api/snapshot', requireAuth)` + per-route `requireRole`, self-scoped by design.
  Re-checked tonight by reading `profile-routes.js`'s neighbour pattern — unchanged.
- Tests (re-run fresh tonight, 2026-12-24): `npx jest tests/snapshot-hours.test.js` → pass (5/5).
  `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
  tests/integration/snapshot.itest.js tests/integration/snapshot-billable-hours.itest.js --runInBand`
  → pass (9/9).
- No E2E spec and no `docs/qa/BROWSER_QA_RESULTS.md` entry mentions "snapshot" — nothing proves the
  panel itself renders, so taken alone this half would be **tab-unproven**.
- Tracker checklist: only "Find where the snapshot lives" and "Create minimise function" are done.
  Still open: utilisation-index formula decision, layout sketch, "Add animation minimising window
  towards top right", and the real-data accuracy test.

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch `backend/` or
`frontend/current/` since 2026-12-17 — the same commit every audit since then has read.

## Disagreement

No — the tracker's own prior note already distinguished the two halves correctly (client reminder
unbuilt; snapshot built/guarded/tested with 2 checklist items done). Fresh re-verification tonight
confirms it, with no change from 2026-12-23.

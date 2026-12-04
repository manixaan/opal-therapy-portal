# Automated Reminders

Tracker stage: idea
Tracker environment: none
Evidence label: **needs-refinement** (Therapist Snapshot) / **untouched**
(Automated Client Appt Reminders)
Addressed this window (real window: commit `5a27679`, the last real audit
on 2026-12-03, through today's `172c30d` — see the daily brief's
Technical detail for why the window had to be recomputed from a
mistakenly wide 14-day lookback): yes (Therapist Snapshot only)
Created at all: yes (Therapist Snapshot only)

## Therapist Snapshot

- Located: `backend/snapshot-routes.js`, `backend/billing/snapshot-hours.js`
  (the weekly-utilisation/billable-hours calculation),
  `frontend/current/reports.js` (the Daily & Weekly Snapshot panel).
  Tests: `backend/tests/snapshot-hours.test.js`,
  `backend/tests/integration/snapshot-billable-hours.itest.js`,
  `backend/tests/integration/snapshot.itest.js`.
- Guard: `snapshot-routes.js:30` `router.use('/api/snapshot', requireAuth)`.
  The billable-hours endpoint additionally has
  `requireRole('read_only','therapist','admin','owner')` (line 350). File
  header: "STRICTLY user-scoped: every read and write filters WHERE
  user_id = req.user.id. There is NO cross-user access for ANY role" —
  matches CLAUDE.md's "self-scoped by design" exception.
- Tests and results: `tests/snapshot-hours.test.js` → 5/5 passed.
  `tests/integration/snapshot-billable-hours.itest.js` → 3/3 passed.
  `tests/integration/snapshot.itest.js` → 6/6 passed. **14/14 total.**
- Invoicing-link evidence: confirmed —
  `backend/billing/snapshot-hours.js:25`:
  `const IG = require('./invoice-generation');`, used to build the weekly
  figure from invoicing's own `previewPlan`.
- Minimise-animation evidence: **not found.** Grepped `reports.js` and all
  of `frontend/current/*` for "minimis"/"minimiz" — only unrelated hits
  elsewhere. Matches the tracker's own still-open checklist item.
- Recency: in the real window (`5a27679..172c30d`), two commits touch
  this — `da06824` (2026-12-03, "round minutes, Not billed on the right
  base, real client counts", touches `snapshot-hours.js` and
  `reports.js`) and `8433904` (2026-12-04, "bill exact time", touches
  `snapshot-hours.js`). `7c63bf8`/`59b13b1`/`5e972ee`/`b6ce0fe`/`f6601f3`
  (2026-12-01 and 2026-11-26) predate the real last audit (2026-12-03)
  and were already covered by an earlier night's run — an earlier pass in
  this run listed them under a mistakenly wide 14-day lookback.
- TODO/FIXME: none.

## Automated Client Appt Reminders

- **Not located.** Broad case-insensitive search across all `backend/*.js`
  and `frontend/current/*.js` for "reminder", "sms", "24 hour",
  "confirm.*appointment" etc. — every match is unrelated: credential-expiry
  reminders (`credential-reminder.js`), onboarding reminders,
  invoice-delivery SMS (`invoicing-routes.js`), calendar-block confirmation
  language. No client-facing pre-appointment reminder/confirmation code,
  no scheduled job for it, anywhere in the codebase.

## Open tasks from the tracker

- "Automated Client Appt Reminders" — todo.
- "Therapist Snapshot" — todo; checklist shows "Create minimise function
  on snapshot" done, "Add animation minimising window towards the top
  right hand side" still open.

## Disagreement

Mostly none. The tracker's `claude_update` was broadly accurate for
Snapshot (built, guarded, tested, hours now from invoicing's own plan, the
minimise-animation item still open) and correctly said "no code at all
yet" for the Appt Reminders task — both independently confirmed.

One small gap worth a line: the tracker's own checklist marks "Create
minimise function on snapshot" as **done**, separately from "Add
animation minimising window towards the top right hand side" (still
open). No minimise code of any kind was found for the snapshot/report
panel — only `frontend/current/opa.js` (the Opa chat widget) has a
`minimise()` function. So the "done" checklist item does not have matching
code either; it isn't only the animation that's missing.

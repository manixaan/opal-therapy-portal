# Automated Reminders

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement** (mixed — see split below)
- Addressed in this change window (since 2026-12-02): partially (Snapshot
  area touched tangentially; reminders not touched)
- Created at all (any located code): partially — split by task

This feature bundles two very different tasks. Rating them together as
one label hides the real gap, so both are recorded explicitly:

## Task: Automated Client Appt Reminders — **untouched**

No cron/scheduled job, no SMS/email appointment-confirmation flow exists
anywhere in `backend/`. This has not been started.

## Task: Therapist Snapshot — **proven**

Located: `backend/snapshot-routes.js` (routes), `backend/billing/snapshot-hours.js`
(billable-hours calc), surfaced as a header widget inside
`frontend/current/reports.js` (not a dedicated tab).

Guard check: `snapshot-routes.js:31` — `router.use('/api/snapshot', requireAuth)`
only, no extra role middleware on most routes, but the file header
(lines 3-17) documents every query scoped to `req.user.id` — the
self-scoped-by-design exception CLAUDE.md allows for personal data.
`/api/snapshot/billable-hours` additionally has `requireRole('read_only',
'therapist','admin','owner')` (effectively all roles, harmless).

Tests: `tests/snapshot-hours.test.js` (unit, passed, part of an 8-file/
217-test batch), `tests/integration/snapshot.itest.js` and
`tests/integration/snapshot-billable-hours.itest.js` (integration,
passed, part of a 9-file/43-test batch). No E2E/browser-QA entry
specifically for the Snapshot widget, but it is a header widget rather
than a full tab, so this audit does not require tab-level browser proof
for it.

## Tests summary

All located tests pass. No test exists for appointment reminders because
no code exists for it.

## Open tasks from the tracker

- todo — Automated Client Appt Reminders: "start by reviewing what Opal
  already stores about appointments and clients" (i.e. this is still at
  the research stage, matching what this audit found).
- todo — Therapist Snapshot: "log a browser walkthrough" — the only thing
  genuinely missing for this task.

## Commits in the window touching this

`billing/snapshot-hours.js` changed twice in-window (generic diffstat,
no commit message names "snapshot" directly). `reports.js` changed
in-window per a commit about "week breakdown table" styling — not
behavioural.

## Disagreement note

None — the tracker's `idea` stage and open tasks correctly describe both
halves of this card: reminders genuinely has not started, and Snapshot
genuinely just needs a browser walkthrough logged.

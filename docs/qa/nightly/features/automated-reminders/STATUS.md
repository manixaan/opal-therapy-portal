# Automated Reminders

Tracker stage: idea · Tracker environment: none
Evidence label: **needs-refinement**
Addressed this window (real window `dbcedb8..5bcac10`, since the 2026-12-08
audit): no — correction: first written using a wrong 14-day lookback; none
of tonight's 8 real commits touch `snapshot-routes.js`, `billing/snapshot-hours.js`
or `frontend/current/reports.js`.
Created at all: yes (Therapist Snapshot half only)

## Reason

This tracker card bundles two unrelated pieces of work:

- **Therapist Snapshot** — built, guarded, and tested. One open checklist
  item ("add animation minimising window towards the top right hand side")
  is still unchecked in the tracker, and nothing proves the panel in a real
  browser. That open task is what keeps the label at `needs-refinement`
  rather than `proven`.
- **Automated Client Appt Reminders** (24hr SMS/email reminder with a
  confirm step) — no code anywhere in the backend or frontend. This half is
  `untouched`.

## Located files

- `backend/snapshot-routes.js` — personal reminders/tasks + billable-hours
  endpoint, mounted at `/api/snapshot` in `backend/server.js:614`.
- `backend/billing/snapshot-hours.js` — weekly billable-hours calculation
  referenced by the above.
- `frontend/current/reports.js` — the "Daily & Weekly Snapshot" report
  panel (`openReportPanel`), calling `/api/snapshot/billable-hours`,
  `/api/snapshot/reminders`, `/api/snapshot/tasks`. Opened from the header
  button in `mockup_v3.html` (search "Daily & Weekly Snapshot").
- No file anywhere named or related to client appointment reminders (SMS or
  email). Searched all of `backend/*.js` for "reminder" — every hit is
  staff-credential, onboarding, or mobile-push reminders, none are
  client-appointment reminders.
- No "minimise"/"minimize" text anywhere in `reports.js` or its CSS — the
  open checklist item has not been started.

## Guard check

`backend/snapshot-routes.js:30` — `router.use('/api/snapshot', requireAuth)`
only, no role/permission middleware. This matches the documented exception:
the file's header comment explicitly states every read/write is scoped to
`WHERE user_id = req.user.id`, with no cross-user access for any role
including owner/admin. **Self-scoped by design, not broken.**

## Tests

| Test | Type | Result |
|---|---|---|
| `tests/snapshot-hours.test.js` | unit | pass (5/5) |
| `tests/integration/snapshot.itest.js` | integration | pass |
| `tests/integration/snapshot-billable-hours.itest.js` | integration | pass |

No test exists for client appointment reminders (nothing to test).

## Open tasks from the tracker

- "Automated Client Appt Reminders" — todo, all 7 checklist groups open,
  starting with the channel decision (SMS vs email).
- "Therapist Snapshot" — todo overall; 1 of 2 sub-items under "review the
  snapshot" done; the minimise-animation item is explicitly not done.

## Commits in the real window (since the 2026-12-08 audit)

None touch this subsystem. The commits below were found with an incorrect
14-day lookback and predate the real window (they are not "this window"):

- `7c63bf8` feat(snapshot): weekly billable hours come from invoicing's own plan
- `da06824` fix(snapshot): round minutes, Not billed on the right base, real client counts
- `f6601f3` fix(reports): drop Smart Recommendations, action buttons and Free gaps from the snapshot
- `b6ce0fe` fix(reports): remove idle gaps from the snapshot, fix missing spaces
- `5e972ee` feat(reports): missing addresses become a step-through fix exercise

## Disagreement

None — tracker stage is `idea`, the lowest stage, so it cannot overstate the
evidence. If anything the stage understates how built-and-tested the
Snapshot half already is.

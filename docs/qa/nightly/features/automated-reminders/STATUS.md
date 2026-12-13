# Automated Reminders

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **untouched** (for the card's own idea — see note below)
- Addressed in change window: **no** — zero commits have landed on `develop`
  since the 2026-12-12 audit (same commit, `5bcac10`); this is a
  re-verification of unchanged code.
- Created (any code at all): no, for the idea as pitched — see note
- Matches 2026-12-12's label: **yes, unchanged** (both sub-parts)

## Note — this card bundles two unrelated things

The card's `idea` field is "24Hr Automatic Client Appt Reminders", but its
task list also contains an unrelated "Therapist Snapshot" task. They are
different subsystems with different evidence; they are reported separately
below. The headline evidence label above is for the card's own idea
(client reminders), since that is what the title and idea field describe
and what a reader would expect "Automated Reminders" to mean.

### 1. Client appointment reminders (the card's idea) — untouched

Searched for a client-facing reminder/confirm flow (SMS or email asking a
client to confirm an upcoming session, a configurable send-offset setting,
a background checker for appointments due a reminder): none exists.
`backend/mobile-routes.js`'s "reminder" hits are the *staff-facing*
`snapshot_reminders` personal task list (a different feature, see below),
not a client-facing send. No SMS/Twilio integration exists anywhere in
`backend/`. No cron/interval job sends client-facing messages. This matches
the task's own checklist, which is entirely unticked.

**Guard check / tests / recency:** not applicable — no code exists to
check.

### 2. Therapist Snapshot (bundled task) — tab-unproven

A real, mature feature: the header's "Daily & Weekly Snapshot" panel
(`backend/snapshot-routes.js`, `frontend/current/reports.js`, modal markup
in `frontend/current/mockup_v3.html` around line 25509). Not a `TAB`
banner — it's a header-icon panel available everywhere, not a dedicated
tab.

- **Guard check:** `snapshot-routes.js`'s header comment documents it as
  strictly user-scoped (every read/write filters `WHERE user_id =
  req.user.id`, no cross-user access for any role) — the self-scoped
  exception in PROMPT.md applies; `requireAuth` alone (plus `requireRole`
  on the one billable-hours route that needs it) is correct, not a gap.
- **Tests run tonight (re-verified independently):** `tests/snapshot-hours.test.js`
  (unit) — pass, 5/5. `tests/integration/snapshot.itest.js` (6/6 pass) and
  `tests/integration/snapshot-billable-hours.itest.js` (3/3 pass), run on
  isolated DB `therapy_scheduler_auditD_test` (this worker's own suffix for
  tonight's 4-way parallel run) — pass, 9/9 combined. Same counts as
  2026-12-12.
- **Browser/E2E proof:** none. No `e2e/` spec, no
  `docs/qa/BROWSER_QA_RESULTS.md` entry mentions the Snapshot panel.
  Backend is proven; the UI is not → `tab-unproven`.
- **Checklist discrepancy:** the tracker ticks "Create minimise function on
  snapshot" as done, but no minimise control or state exists anywhere in
  `reports.js`, its CSS, or the modal markup — only a close button. Worth
  a person re-checking that tick; not escalated as a `broken` finding
  since it's a missing nice-to-have, not a guard/test failure.

## Recency

Neither sub-topic was touched by any commit in the (zero-commit) change
window.

## Disagreement

None in the formal sense (tracker stage `idea` doesn't overclaim). Worth
flagging anyway: the card conflates a genuinely unbuilt feature with an
already-built one, which risks the built one being re-built from scratch
if someone just reads the card.

## Open tracker tasks

- Automated Client Appt Reminders (todo) — all 7 checklist items unticked;
  matches the evidence, nothing started.
- Therapist Snapshot (todo) — 7 of 8 checklist items unticked; the one
  ticked item ("Create minimise function on snapshot") doesn't match what
  the code shows.

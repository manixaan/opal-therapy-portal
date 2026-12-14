# Automated Reminders

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **untouched** (for the card's own idea — see note below)
- Addressed in change window: **no** — zero commits have landed on
  `develop` since the last audit (2026-12-13, same commit `5bcac10`).
  `origin/develop`'s tip tonight is still `5bcac10`. This is a
  re-verification of unchanged code, not new work.
- Created (any code at all): no, for the idea as pitched — see note
- Matches 2026-12-13's label: **yes, unchanged** (both sub-parts,
  independently re-derived tonight, not copied forward)

## Note — this card bundles two unrelated things

The card's `idea` field is "24Hr Automatic Client Appt Reminders", but its
task list also carries an unrelated "Therapist Snapshot" task. They are
different subsystems with different evidence, reported separately below.
The headline label above is for the card's own idea (client reminders),
since that is what the title and idea field describe.

### 1. Client appointment reminders (the card's idea) — untouched

Searched for a client-facing reminder/confirm flow (SMS or email asking a
client to confirm an upcoming session, a configurable send-offset, a
background checker for appointments due a reminder): none exists anywhere
in `backend/`. The only "reminder" code that exists is unrelated —
credential reminders, onboarding document-expiry reminders, internal
case-note reminders, Opa push notifications to staff — none of it
client-facing. No SMS/Twilio integration, no cron/interval job sends
client-facing messages. This matches the task's own checklist, which is
entirely unticked.

**Guard check / tests / recency:** not applicable — no code exists to check.

### 2. Therapist Snapshot (bundled task) — tab-unproven

A real, mature feature: the header's "Daily & Weekly Snapshot" panel
(`backend/snapshot-routes.js`, `frontend/current/reports.js`, opened via
`openReportPanel`/`switchReportMode` from the header icon in
`mockup_v3.html`, not a dedicated sidebar tab).

- **Guard check:** `snapshot-routes.js`'s header comment documents it as
  strictly user-scoped (every read/write filters `WHERE user_id =
  req.user.id`, no cross-user access for any role). The self-scoped
  exception applies; `router.use('/api/snapshot', requireAuth)` alone is
  correct, not a gap.
- **Tests run tonight (independently re-verified):**

  | File | Result |
  |---|---|
  | `backend/tests/snapshot-hours.test.js` | pass (5/5) |
  | `backend/tests/integration/snapshot.itest.js` | pass (6/6) |
  | `backend/tests/integration/snapshot-billable-hours.itest.js` | pass (3/3) |

  9/9 combined — same counts as the last audit.
- **Browser/E2E proof:** none. No `e2e/` spec, no entry in
  `docs/qa/BROWSER_QA_RESULTS.md` mentions the Snapshot panel. Backend is
  proven; the UI is not → `tab-unproven`.
- **Checklist discrepancy (re-confirmed tonight):** the tracker ticks
  "Create minimise function on snapshot" as done, but no minimise control
  or state exists anywhere in `reports.js`, its CSS, or the modal markup —
  grepped for "minimise"/"minimize", no hits. Worth a person re-checking
  that tick; not escalated as a `broken` finding since it's a missing
  nice-to-have, not a guard/test failure.

## Open tracker tasks

- "Automated Client Appt Reminders" (todo) — all 7 checklist items
  unticked; matches the evidence, nothing started.
- "Therapist Snapshot" (todo) — 7 of 8 checklist items unticked; the one
  ticked item ("Create minimise function on snapshot") doesn't match what
  the code shows.

## Commits since last audit

None. `origin/develop` is unchanged at `5bcac10`.

## Disagreement

None in the formal sense (tracker stage `idea` doesn't overclaim relative
to either sub-part). Worth flagging anyway: the card conflates a genuinely
unbuilt feature (client reminders) with an already-built one (Snapshot),
which risks the built one being re-built from scratch if someone just
reads the card title.

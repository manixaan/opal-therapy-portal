# Automated Reminders

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven** (single label required — see the
  task-level split below; the two tasks are NOT at the same stage)
- Addressed this window (since 2026-12-01): yes, for Therapist Snapshot only
- Created (any code located): yes, for Therapist Snapshot only

## Task-level split

### Automated Client Appt Reminders — untouched

Idea: "24Hr Automatic Client Appt Reminders" — an automatic message to
clients before their session, with a configurable reminder time (not fixed
at 24 hours).

Located files: **none**. Searched the whole backend for client-reminder,
confirmation, SMS and Twilio logic; the only hits were false positives
(e.g. "SMSF" = Self Managed Super Fund in `onboarding-catalogue.js`). This
matches the task's own framing — it says the first step is "look at what
Opal Portal already stores about appointments and clients", implying
nothing has started.

### Therapist Snapshot — tab-unproven

Idea: "A therapist snapshot already exists in the portal... weekly
utilisation index and daily sessions."

Located files: `backend/snapshot-routes.js` (`requireAuth` on
`/api/snapshot`, plus per-route `requireRole`), `backend/billing/snapshot-hours.js`
(rebuilt 1 Dec 2026, shares logic with invoicing's `previewPlan`). No
standalone frontend file — it's built directly into `mockup_v3.html` as the
header "Daily & Weekly Snapshot" report panel (`openReportPanel()`).

Tests: unit `tests/snapshot-hours.test.js` (5 tests, pass); integration
`tests/integration/snapshot-billable-hours.itest.js` + `snapshot.itest.js`
(9 tests, pass).

Recency: 2 commits in window (`8433904`, `da06824` "round minutes, Not
billed on the right base, real client counts") — actively maintained.

Browser/E2E: none found, despite being a daily-use panel.

## Open tasks from the tracker

- Automated Client Appt Reminders — todo (0% built)
- Therapist Snapshot — todo (built + tested, unproven in browser)

## Disagreement

For Therapist Snapshot, the tracker's `idea`/`todo` stage undersells
completed, actively-maintained, tested backend work. For Automated Client
Appt Reminders, the tracker is accurate — nothing exists yet. **Do not read
the single feature-level label as applying equally to both tasks.**

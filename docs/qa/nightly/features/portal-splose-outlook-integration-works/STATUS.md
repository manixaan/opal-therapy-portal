# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea · Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window: **yes** (very actively — this is the most
  heavily touched subsystem in the last 14 days)
- Created (code exists): **yes**

## Located files

Backend routes (all mounted in `backend/server.js`):
`calendar-routes.js`, `scheduler-routes.js`, `splose-sync-routes.js`,
`splose-link-routes.js`, `splose-draft-sync.js`, `splose-activity-sync.js`,
`splose-caseload.js`, `splose-api.js`, `travel-sync-routes.js`,
`outlook-oauth.js`, `outlook-push-sweep.js`, `event-cancel-routes.js`,
`event-type-routes.js`, `series-routes.js`, `calendar-permissions.js`,
`block-review-routes.js`, `sync-settings-routes.js`.

Frontend: `CALENDAR TAB` in `mockup_v3.html` (line ~5280), plus
`scheduler.js`, `splose-sync.js/css`, `calendar-categorise.js/css`,
`travel-adjust.js/css`, `block-review.js/css`, `booking-route.js`.

## Guard check

No unguarded endpoint found. Every router applies `requireAuth` plus either
a router-level role/permission gate (`requireMasterCalendarAccess`,
`denyReadOnly`, `requireAnyPermission('manage_own_schedule', …)`,
`requireRole('owner')`) or, where the guard is inline
(`calendar-routes.js`, `event-cancel-routes.js`, `event-type-routes.js`),
explicit per-request ownership/organisation scoping (own event vs
owner/admin of the same `organisation_id`) with an audit row on write.

## Tests run

Unit (`backend/`, `npx jest tests/<file>.test.js`) — all pass:
`calendar-travel-minutes`, `splose-match`, `splose-draft-sync`,
`travel-feasibility`, `scheduler-matrix`, `event-cancel`, `outlook-mirror`,
`booking-rules`, `splose-link-routes` — **220/220 passed**.

Integration (`DB_NAME=therapy_scheduler_audit_sched`, `--runInBand`) — both
pass: `scheduler-availability.itest.js`, `splose-draft-sync.itest.js` —
**35/35 passed**.

Many more unit/integration files exist for this subsystem (calendar, travel,
Splose, Outlook) — not all were run tonight; this is a representative
sample, not exhaustive coverage.

## Tab / browser evidence

`docs/qa/BROWSER_QA_RESULTS.md` (dated **2026-08-01**, over 4 months old)
does include a Calendar/shell row and a Splose-boundaries row, but only
covers login/shell chrome and 403 permission boundaries — it predates
every workflow feature in this window (travel-time calculation, the
save-vs-sync indicator, the new "Categorise" action, the two-way
Portal↔Splose match) and was never re-run after. No E2E spec exists for
Calendar/Scheduler (`e2e/tests/` only has `portal.spec.js`, which checks
Splose permission boundaries, not the booking workflow, and `tutorials.spec.js`).
So: the API and its guards are proven, but nothing recent proves the actual
on-screen workflow works.

## Open tracker task

"Multi Calendar Rules" — status `todo`. Checklist asks a person to confirm
each workflow rule is in operation (booking → travel-time calc →
save-vs-sync indicator → two-way Portal/Splose match → decide what Outlook
should show → stress-test with real examples). None of that checklist is
ticked yet.

## Commits in this window (since 2026-11-25) touching this subsystem

Most recent first: `5e962fb` split-travel-invoice, `d7eab5d` splose-sync
offers confirmed Outlook sessions to Splose, `2e1bbb0` Invoice-now shortcut
in the calendar toolbar, `74394b5` case chooser shows Splose case number,
`dbcedb8` instant calendar→invoice updates + Categorise + no conflict marks,
`df80f88`/`77b0d57` multi-day event layout, `bc9565e`/`5ddb6d3`/`98a5e78`
Master Scheduler / read_only view-only hardening (OWNERCAL), `c1eaa12`/
`35fc53b` travel freezing rules, `c4b5e93` concurrent-cancel race fix. ~40+
commits in the window touch this subsystem (invoicing/billing commits in
the same window are excluded — that is a different, larger body of work not
named by any current tracker feature; see the main brief's "what changed"
section).

## Disagreement

None in the strict sense (tracker stage is already the lowest possible,
`idea`, so it cannot overstate the evidence). But the gap runs the other
way: this is clearly the most actively developed, most heavily tested part
of the whole portal, and the card has never been moved off `idea`.

Feature: Portal - Splose - Outlook | Integration Works
Tracker stage: idea
Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (2026-11-18 to 2026-12-02): yes
Created (any located code): yes

## Located files

Backend (routes + logic):
- `backend/block-review-routes.js`, `backend/block-review.js` — Outlook-event
  classification and billing-hold ("block review")
- `backend/outlook-oauth.js`, `backend/outlook-push-sweep.js` — Outlook OAuth
  and the portal→Outlook push sweep (retry/backoff)
- `backend/sync-settings-routes.js` — the Sync popup's settings/plan/apply API
- `backend/splose-sync-routes.js`, `backend/splose-draft-sync.js`,
  `backend/splose-match.js`, `backend/splose-link-routes.js`,
  `backend/splose-poller.js`, `backend/splose-api.js` — Splose draft-and-publish
  queue, match/link/ignore, polling
- `backend/travel-feasibility.js`, `backend/travel-cascade.js`,
  `backend/travel-routes.js`, `backend/travel-sync-routes.js`,
  `backend/travel-outlook-sync.js` — travel-time calculation and travel-leg
  Outlook mirroring
- `backend/event-move.js`, `backend/booking-apply.js`, `backend/booking-rules.js`
  — the single save path for a calendar edit and booking rules
- `backend/migrations/100_outlook_push_retry.sql`,
  `backend/migrations/101_block_review_intake.sql` — new this window

Frontend:
- `frontend/current/splose-sync.js` / `.css` — Sync popup's Splose tab, pending
  count, unsynced-tile marking ("saved but not synced" indicator)
- `frontend/current/sync-settings.js` / `.css` — Sync popup's Outlook/Portal tabs
- `frontend/current/block-review.js` / `.css`, `frontend/current/travel.js`,
  `frontend/current/travel-alerts.js`, `frontend/current/travel-block.js`,
  `frontend/current/calendar-bill-icon.js`
- Calendar/Book tabs in `frontend/current/mockup_v3.html`
  (`<!-- ============ CALENDAR TAB ============ -->` line 5247,
  `<!-- ============ BOOK TAB ============ -->` line 4952,
  `<!-- ============ TRAVEL LOGBOOK TAB ============ -->` line 6265)

Not found: no dedicated E2E spec for this workflow under `e2e/tests/`.

## Guard check

All mounted routes checked: `/api/block-review*`, `/api/sync-settings*`,
`/api/splose-sync*`, `/api/travel*` all sit behind `requireAuth` plus either
`denyReadOnly` (blocks `read_only`/`pre_employee`) or a named permission
(`manage_own_schedule`/`manage_all_schedules`). No unguarded endpoint found.

## Tests run

Unit (`npx jest <file>`) — 19 files, all passing:
`block-review.test.js`, `block-review-frontend.test.js`, `event-move.test.js`,
`booking-rules.test.js`, `outlook-mirror.test.js`, `sync.test.js`,
`sync-status-route.test.js`, `sync-preferences.test.js`, `sync-review-tab.test.js`,
`sync-safety.test.js`, `sync-backfill.test.js`, `travel-feasibility.test.js`,
`travel-cascade.test.js`, `travel-outlook-sync.test.js`, `travel-sync-routes.test.js`,
`splose-draft-sync.test.js`, `splose-match.test.js`, `splose-link-routes.test.js`,
`outlook-delta-preserve.test.js`
→ **369/369 passed**.

Integration (`jest.integration.config.js --runInBand`, isolated DB) — 8 files,
all passing: `block-review-intake.itest.js`, `block-review.itest.js`,
`outlook-push-sweep.itest.js`, `sync-settings.itest.js`,
`event-travel-plan.itest.js`, `travel-outlook-sync.itest.js`,
`events-sync.itest.js`, `splose-link-ignore.itest.js`
→ **103/103 passed**. (First attempt against the shared `therapy_scheduler_audit`
database collided with another concurrent session's test run — truncation mid-test
caused foreign-key failures; re-run against an isolated DB name was clean. Not a
code defect.)

`node --check` clean on every located backend file. No TODO/FIXME in any of them.

No E2E spec and no entry in `docs/qa/BROWSER_QA_RESULTS.md` exercises the actual
drag/book → travel auto-calc → "saved but not synced" indicator → sync →
Splose/Outlook reconciliation workflow. The existing Browser QA entries only cover
login/permission boundaries (401/403) and the Splose-link onboarding card, not this
workflow.

## Open tasks from the tracker

Task "Multi Calendar Rules" (todo). Checklist (all todo/not done):
confirm each workflow rule is in operation; confirm the "changes saved but not
synced" indicator works; confirm travel time is calculated correctly for a day;
confirm Portal and Splose match in both directions; decide what the Outlook
calendar should show; stress test with real-world examples.

## Commits in window (2026-11-18 to 2026-12-02)

144 commits touched the located files — by far the heaviest-changed subsystem
in this window. Themes:
- Outlook push-sweep with retry/backoff landed (`7da9717`, migration 100)
- Block-review: Outlook blocks classified on sync, billed only once confirmed
  (`e66b411`, migration 101)
- Calendar "To check" reuses Smart Booking categories; travel, cancellation,
  multi-client, series, per-day confirm, nav badge (`9c95b46`)
- CONFLICT detection fixes around move/resize (`e590388`, `519a379`, `3d2700a`)
- One save path for every calendar edit — `event-move.js` (`aed4298`)
- Invoicing/billing: travel-minute billing, NDIA _RR reports, Xero sync,
  invoice lifecycle (many commits, same window)
- Travel-leg wording, pinch-zoom, side-panel fixes (many small UX commits)

## Disagreement

Tracker stage is `idea` with no decisions, why, or outcome recorded, but the
code shows a large, actively-maintained, well-tested system (369 unit +
103 integration tests passing, two fresh migrations, 144 commits in 14 days).
The build is far ahead of what "idea" suggests — worth flagging to the owner.
The gap that remains is specifically the one the tracker's own notes ask for:
nobody has evidenced the end-to-end browser/stress-test walkthrough (travel
auto-calc, the saved-but-not-synced indicator, bidirectional Portal/Splose
reconciliation, the undefined Outlook calendar content) — hence `tab-unproven`
rather than `proven`.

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

## Label-flip note
Last night's audit (2026-12-01) classified this feature `needs-refinement`.
Tonight it is `tab-unproven`. No code changed in between — both the "task
still todo" condition (needs-refinement) and the "no browser proof"
condition (tab-unproven) are true simultaneously, and the rubric in
scripts/nightly-audit/PROMPT.md doesn't say which one takes precedence
when both apply. See docs/qa/nightly/2026-12-02.md section 5.

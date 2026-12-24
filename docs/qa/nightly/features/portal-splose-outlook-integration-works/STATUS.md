# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-23): no — the travel-time fix named below is from 2026-12-12, already covered by audits since then
- Created (any code exists): yes

## Located files

- `backend/travel-sync-routes.js` (requires `manage_own_schedule`/`manage_all_schedules`)
- `backend/splose-link-routes.js` (requires owner role on admin/connection routes)
- `backend/splose-sync-routes.js` (requireAuth + `denyReadOnly` + `requireDraftSync`)
- `backend/splose-api.js`, `backend/splose-poller.js`, `backend/splose-draft-sync.js`
- `backend/outlook-oauth.js`
- `backend/billing/calendar-travel-minutes.js`
- `frontend/current/travel.js`, Calendar/Book/Travel tabs in `mockup_v3.html`

## Tests and results (re-run fresh tonight, 2026-12-24)

- `npx jest tests/travel-parity.test.js tests/travel-sync-routes.test.js
  tests/calendar-travel-minutes.test.js` → pass (143/143 combined with the splose/outlook set below)
- `npx jest tests/splose-link-routes.test.js tests/splose-draft-sync.test.js
  tests/outlook-mirror.test.js` → pass (same run, 143/143 total)
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
  tests/integration/travel-outlook-sync.itest.js --runInBand` → pass (9/9)

## Open tasks from the tracker

"Multi Calendar Rules" — all 6 checklist items still `todo`: confirming each workflow rule is in
operation, the "saved but not synced" indicator, travel-time calculation, the two-way Portal/Splose
match, deciding Outlook's scope, and a real-world stress test.

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch `backend/` or
`frontend/current/` since 2026-12-17. The `197380e` travel-time fix (2026-12-12) predates the window
and all affected tests still pass tonight.

## Disagreement

No — matches the tracker's own prior read. `docs/qa/BROWSER_QA_RESULTS.md` rows covering Splose and
Outlook only show walkthroughs in the disconnected/pending state — no real two-way sync against a live
Splose or Outlook account has ever been exercised.

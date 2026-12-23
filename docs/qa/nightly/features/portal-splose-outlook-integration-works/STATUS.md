# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-22): no — the travel-time fix named below is from 2026-12-12, already covered by that night's audit
- Created (any code exists): yes

## Located files

- `backend/travel-sync-routes.js` (requires `manage_own_schedule`/`manage_all_schedules`)
- `backend/splose-link-routes.js` (requires owner role on admin/connection routes)
- `backend/splose-sync-routes.js` (requireAuth + `denyReadOnly` + `requireDraftSync`)
- `backend/splose-api.js`, `backend/splose-poller.js`, `backend/splose-draft-sync.js`
- `backend/outlook-oauth.js`
- `backend/billing/calendar-travel-minutes.js`
- `frontend/current/travel.js`, Calendar/Book/Travel tabs in `mockup_v3.html`

## Tests and results

- `npx jest tests/travel-parity.test.js tests/travel-sync-routes.test.js
  tests/calendar-travel-minutes.test.js` → pass (61/61)
- `npx jest tests/splose-link-routes.test.js tests/splose-draft-sync.test.js
  tests/outlook-mirror.test.js` → pass (82/82)
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
  tests/integration/travel-outlook-sync.itest.js --runInBand` → pass (9/9)

## Open tasks from the tracker

"Multi Calendar Rules" — all 6 checklist items still `todo`: confirming each workflow rule is in
operation, the "saved but not synced" indicator, travel-time calculation, the two-way Portal/Splose
match, deciding Outlook's scope, and a real-world stress test.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

`197380e feat(travel): a drive freezes on arrival, not at midnight` (2026-12-12) touched `travel.js`,
`calendar-travel-minutes.js`, `travel-sync-routes.js`, and `travel-parity.test.js`. All affected tests
still pass after this change.

## Disagreement

No — matches the tracker's own prior read. `docs/qa/BROWSER_QA_RESULTS.md` rows covering Splose and
Outlook only show walkthroughs in the disconnected/pending state — no real two-way sync against a live
Splose or Outlook account has ever been exercised.

# Portal - Splose - Outlook | Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last real audit (2026-12-24): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- Routes: `backend/calendar-routes.js`, `backend/travel-sync-routes.js`, `backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`, `backend/splose-link-routes.js`, `backend/scheduler-routes.js`, `backend/mobile-calendar.js`. All mounted in `backend/server.js` (~lines 337-1156, which also runs the Outlook delta poller, Outlook push sweep, Splose cancellation poller and Splose change watcher as background jobs).
- Service layer: `backend/outlook-oauth.js`, `backend/splose-api.js`, `backend/splose-draft-sync.js`, `backend/splose-poller.js`, `backend/splose-match.js`, `backend/splose-credentials.js`, `backend/travel-outlook-sync.js`, `backend/outlook-push-sweep.js`.
- `backend/routes-outlook-integration.js` exists but is **never mounted in `server.js`** — dead code, not part of the live surface.

## Guard check
Pass. Every route sits behind `requireAuth` plus `requireRole`/`requireAnyPermission`/a router-level `denyReadOnly` gate. `node --check` clean on all files reviewed.

## Tests and results
- `npx jest tests/travel-sync-routes.test.js tests/splose-poller.test.js tests/splose-draft-sync.test.js tests/sync-safety.test.js tests/sync.test.js` → **5 suites, 93 passed**
- `npx jest tests/calendar-travel-minutes.test.js tests/outlook-mirror.test.js tests/outlook-delta-preserve.test.js tests/scheduler-geo.test.js tests/splose-link-routes.test.js tests/sync-preferences.test.js tests/sync-review-tab.test.js tests/sync-refresh-now.test.js tests/sync-status-route.test.js` → **9 suites, 122 passed**
- `npx jest --config jest.integration.config.js tests/integration/splose-draft-sync.itest.js tests/integration/travel-outlook-sync.itest.js tests/integration/sync-settings.itest.js tests/integration/outlook-delta-preserve.itest.js tests/integration/event-travel-plan.itest.js tests/integration/scheduler-availability.itest.js --runInBand` (isolated DB) → **6 suites, 74 passed**. (A first attempt sharing a DB name with a concurrent audit agent produced non-deterministic failures — Postgres deadlocks/FK violations, resolved cleanly on an isolated database; see the night's Technical detail.)

## Open tracker tasks
- Multi Calendar Rules — todo

## Commits in the window
None since the real last audit (2026-12-24); none since 2026-12-17.

## Disagreement with tracker
None formally. The tracker's own `claude_update` ("needs refinement... a live two-way sync run against real Splose/Outlook accounts hasn't been logged recently") matches what was found independently. The gap is a proof-of-workflow gap (drag-to-reschedule, auto travel-time calc, one-click Splose sync, against real or faked external systems), not a missing-code gap — this is a much larger, more mature subsystem (background pollers, webhook renewal, fail-closed feature flags) than the "idea" label suggests.

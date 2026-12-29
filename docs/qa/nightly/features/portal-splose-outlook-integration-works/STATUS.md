# Portal - Splose - Outlook | Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last audit (2026-12-28): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- Routes: `backend/calendar-routes.js`, `backend/travel-routes.js`, `backend/travel-sync-routes.js`, `backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`, `backend/splose-link-routes.js`, `backend/scheduler-routes.js`, `backend/block-review-routes.js`, `backend/mobile-calendar.js`.
- Service layer: `backend/outlook-oauth.js` (library, not a router), `backend/splose-api.js`, `backend/splose-draft-sync.js`, `backend/splose-poller.js`, `backend/splose-match.js`, `backend/splose-credentials.js`, `backend/travel-outlook-sync.js`, `backend/outlook-push-sweep.js`.
- `backend/routes-outlook-integration.js` exists but is **never mounted in `server.js`** (re-confirmed tonight by grep) — dead code.

## Guard check
Pass. Every route checked sits behind `requireAuth` plus `requireRole`/`requireAnyPermission`/a router-level `denyReadOnly` gate. No unguarded endpoint. `node --check` clean on all files.

## Tests run tonight (re-run fresh, 2026-12-29)
Unit (32 files): `npx jest tests/block-review*.test.js tests/calendar-travel-minutes.test.js tests/assist-outlook-draft.test.js tests/outlook-*.test.js tests/split-travel-invoice.test.js tests/splose-*.test.js tests/travel-*.test.js tests/invoicing-calendar-toasts.test.js` → **32 suites, 536 passed**.

Integration (`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit`, 15 files): → **15 suites, 154 passed** (run as part of tonight's combined 25-suite/352-test batch, which also surfaced the known D-6/D-7 failure elsewhere, not in this feature's files).

Same results as prior nights, re-confirmed fresh rather than assumed.

## Tab coverage — why this stays tab-unproven
`docs/qa/BROWSER_QA_RESULTS.md` (entries C, D, E, F, J) covers access control for this subsystem. Entry E records the Travel & Flights tab itself as disabled ("Coming soon") in the shipped UI, and no browser or E2E walkthrough has ever exercised the actual workflow (book a session, travel leg calculates, edit, "saved but not synced" indicator, sync, Portal/Splose match). Known pre-existing issue, still on record: `GET /api/outlook/categories` 500s instead of returning an empty/"not connected" result for a user with no Outlook connection.

## Open tracker tasks
- Multi Calendar Rules — todo (6 checklist items, all unchecked)

## Commits in the window
None since the last audit (2026-12-28); none since 2026-12-17.

## Disagreement with tracker
None formally — a much larger, more mature subsystem than the "idea" stage label suggests, but the end-to-end workflow proof has not been logged because the Travel & Flights tab is still switched off.

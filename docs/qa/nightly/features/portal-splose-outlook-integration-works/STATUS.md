# Portal - Splose - Outlook | Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last audit (2026-12-27): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- Routes: `backend/calendar-routes.js`, `backend/travel-routes.js`, `backend/travel-sync-routes.js`, `backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`, `backend/splose-link-routes.js`, `backend/scheduler-routes.js`, `backend/block-review-routes.js`, `backend/mobile-calendar.js`.
- Service layer: `backend/outlook-oauth.js` (library, not a router — exposes no routes of its own, used by other handlers), `backend/splose-api.js`, `backend/splose-draft-sync.js`, `backend/splose-poller.js`, `backend/splose-match.js`, `backend/splose-credentials.js`, `backend/travel-outlook-sync.js`, `backend/outlook-push-sweep.js`.
- `backend/routes-outlook-integration.js` exists but is **never mounted in `server.js`** (confirmed again tonight by grep) — dead code, not part of the live surface.

## Guard check
Pass. Every route checked (`splose-sync-routes.js`, `splose-link-routes.js`, `sync-settings-routes.js`, `travel-routes.js`, `travel-sync-routes.js`, `block-review-routes.js`, `calendar-routes.js`) sits behind `requireAuth` plus `requireRole`/`requireAnyPermission`/a router-level `denyReadOnly` gate, either per-route or via a path-scoped `router.use(...)`. No unguarded endpoint. `node --check` clean on all files; no TODO/FIXME.

## Tests run tonight
Unit (32 files, no DB): `npx jest tests/block-review*.test.js tests/calendar-travel-minutes.test.js tests/assist-outlook-draft.test.js tests/outlook-*.test.js tests/split-travel-invoice.test.js tests/splose-*.test.js tests/travel-*.test.js tests/invoicing-calendar-toasts.test.js` → **32 suites, 536 passed**.

Integration (`DB_NAME=therapy_scheduler_audite DB_PASSWORD=audit`, 15 files): `npx jest --config jest.integration.config.js tests/integration/block-review*.itest.js tests/integration/calendar-category-colours.itest.js tests/integration/calendar-local-first.itest.js tests/integration/event-travel-plan.itest.js tests/integration/outlook-*.itest.js tests/integration/splose-*.itest.js tests/integration/sync-settings.itest.js tests/integration/travel-outlook-sync.itest.js tests/integration/travel-overrides.itest.js --runInBand` → **15 suites, 154 passed**.

Same results as prior nights, re-confirmed fresh rather than assumed.

## Tab coverage — why this stays tab-unproven
`docs/qa/BROWSER_QA_RESULTS.md` (entries C, D, E, F, J) covers access control for this subsystem in a real browser: Splose link "Pending — set up by the practice owner", Outlook "Not connected" (never another user's mailbox), Splose read endpoints 403 for therapist/read-only as designed. But **entry E records the Travel & Flights tab itself as disabled ("Coming soon")** in the shipped UI, and no browser or E2E walkthrough has ever exercised the actual workflow this task cares about — book a session, watch the travel leg calculate, make an edit, see the "saved but not synced" indicator, sync, confirm Portal/Splose match. That gap (proof-of-workflow, not missing code) is why this stays `tab-unproven` rather than `proven`, consistent with every prior night's finding. A known, pre-existing issue also on record: `GET /api/outlook/categories` 500s instead of returning an empty/"not connected" result for a user with no Outlook connection (Medium severity, documented, not rediscovered tonight).

## Open tracker tasks
- Multi Calendar Rules — todo (6 checklist items, all unchecked)

## Commits in the window
None since the last audit (2026-12-27); none since 2026-12-17.

## Disagreement with tracker
None formally — the tracker's own framing already matches what the code shows: a much larger, more mature subsystem (background pollers, webhook renewal, fail-closed feature flags, 47 passing test files) than the "idea" stage label suggests, but the end-to-end workflow proof the task asks for has not been logged because the user-facing Travel & Flights tab is still switched off.

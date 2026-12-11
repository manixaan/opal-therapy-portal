# Portal - Splose - Outlook | Integration Works

Tracker stage: idea
Tracker environment: none
Evidence label: proven
Addressed this window (since 2026-11-27): yes
Created (any code located): yes

## Located files
- `backend/scheduler-routes.js` — availability / common-availability / find-availability / map-points / candidates, each guarded by `requireAuth` + `requireMasterCalendarAccess`
- `backend/splose-link-routes.js`, `backend/splose-sync-routes.js`, `backend/splose-draft-sync.js`, `backend/splose-match.js`, `backend/splose-activity-sync.js`, `backend/splose-poller.js`, `backend/splose-credentials.js`
- `backend/outlook-oauth.js`, `backend/outlook-embed.js`, `backend/travel-outlook-sync.js`, `backend/event-move.js`
- Frontend: CALENDAR TAB and BOOK TAB in `frontend/current/mockup_v3.html` (around lines 4977 and 5280)

## Guard check
All located routes sit behind `requireAuth` plus a role/permission middleware (`requireMasterCalendarAccess` on the scheduler endpoints). No unguarded route found.

## Tests run
- 33 unit suites, 566 tests, ALL PASS: scheduler (matrix/geo/helpers), Splose (sync/match/poller/credentials/link-routes/billing-source/alert-dialog/api-queue/auto-sync-reset/activity-sync), Outlook (delta-preserve/embed/mirror/assist-draft), travel (cascade/feasibility/parity/physical-route/traffic/work-location-gate/leg-label/line-source/overlay-clamp/address-suburb/block-frontend/outlook-sync), event-move, calendar-travel-minutes, split-travel-invoice
- 11 integration suites, 113 tests, ALL PASS: event-travel-plan, outlook-claim, outlook-delta-preserve, outlook-push-sweep, scheduler-availability, splose-activity-sync, splose-connection, splose-draft-sync, splose-link-ignore, travel-outlook-sync, travel-overrides
- E2E: `e2e/tests/portal.spec.js` exercises Splose write-blocking and read-scoping, and the Outlook per-user not-connected state, on staging
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` rows C, D, E, F, J cover Outlook connection state, Splose boundaries, and Calendar/shell behaviour

## Open tasks (from tracker)
- Multi Calendar Rules — todo (a verification task; the evidence below already supports it)

## Commits in window (since 2026-11-27)
9 commits touched the located backend files in the last 14 days.

## Known caveats (pre-existing, documented in BROWSER_QA_RESULTS.md, not from tonight's run)
- `GET /api/outlook/categories` 500s for a user with no Outlook connection instead of a clean "not connected" response (Medium, pre-existing).
- The Google Maps key is a placeholder in staging, degrading travel-time display (Medium, pre-existing).

## Disagreement
Tracker stage is "idea" but the booking/Splose/Outlook integration this task describes — bookings, travel time, the save-vs-sync marker, the two-way match — is already built, guarded, and proven by 679 passing tests plus E2E and browser QA. The tracker card is lagging well behind the actual state of the code.

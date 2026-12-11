# Portal - Splose - Outlook | Integration Works

Tracker stage: idea
Tracker environment: none
Evidence label: tab-unproven
Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no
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

## Browser proof — corrected after cross-checking `docs/qa/BROWSER_QA_RESULTS.md`
The only browser evidence on record (`docs/qa/BROWSER_QA_RESULTS.md`, rows
C/D/E/F/J) is dated **2026-08-01**, over four months before this audit, and
predates essentially all of this subsystem's recent rework (travel
freezing, Cancel-vs-Delete, event-type swap, the "Categorise" action,
Outlook push-sweep, split-travel-invoice, and the header sync-pill
refresh). Tonight's first pass called this `proven` on the strength of
that stale entry plus the still-current E2E spec; that was wrong — a
browser check that predates this much subsequent change does not prove
today's behaviour. Corrected to `tab-unproven`. This matches every prior
night's audit back to at least 2026-12-05.

## Open tasks (from tracker)
- Multi Calendar Rules — todo (a verification task; the evidence below already supports most of it, bar a current browser pass)

## Commits in window
Zero. `origin/develop` HEAD (`5bcac10`) is byte-identical to the commit the
2026-12-10 audit examined — nothing has landed on `backend/` or
`frontend/current/` since then. (113 commits touched this subsystem's
files in the 14 days before that, already covered by the briefs on
`origin/claude/nightly-audit` for 2026-11-27 through 2026-12-10.)

## Known caveats (pre-existing, documented in BROWSER_QA_RESULTS.md, not from tonight's run)
- `GET /api/outlook/categories` 500s for a user with no Outlook connection instead of a clean "not connected" response (Medium, pre-existing).
- The Google Maps key is a placeholder in staging, degrading travel-time display (Medium, pre-existing).

## Disagreement
Tracker stage is "idea" but the booking/Splose/Outlook integration this
task describes — bookings, travel time, the save-vs-sync marker, the
two-way match — is already built, guarded, and backed by 679 passing
tests. The tracker card is lagging well behind the actual state of the
code; the only thing stopping `proven` is a browser check current enough
to trust, which does not exist yet.

# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- backend/calendar-routes.js, event-cancel-routes.js, event-cancel.js, travel-routes.js, travel-sync-routes.js, client-location-routes.js, flight-routes.js, splose-sync-routes.js, splose-link-routes.js, sync-settings-routes.js, outlook-oauth.js (helper, no routes of its own), maps-routes.js, series-routes.js, nf2f-routes.js.
- frontend/current/session-cancel.js, booking-route.js; mockup_v3.html — BOOK TAB (4949), CALENDAR TAB (5245), TRAVEL LOGBOOK TAB (6262), booking confirmation modal (8094).

## Guard check
All guarded. event-cancel-routes.js uses requireAuth at middleware level but loadEvent() enforces real authorization in code (event's own user_id, or an owner/admin in the same organisation_id) plus denyReadOnly() blocking read_only/pre_employee before any mutation — genuine authorization, not merely self-scoped. Other files use a blanket router.use(path, requireAuth, ...) or per-route requireRole/requireAnyPermission. outlook-oauth.js defines no routes. No unguarded endpoint found.

## Tests and results
- Unit: event-cancel.test.js, outlook-delta-preserve.test.js, calendar-visual-system.test.js, smart-booking-route.test.js -> 4 suites / 244 tests, all PASS.
- Integration: tests/integration/event-cancel.itest.js -> 4/4 PASS, run tonight against therapy_scheduler_audit.

## Browser / E2E evidence
The new Cancel/Reinstate feature (commit f4ca62b, 29 Nov): its own commit message says "Not checked in a browser: no dev server for this worktree." Confirmed — no match for "cancel"/"reinstate" anywhere in docs/qa/BROWSER_QA_RESULTS.md or either e2e spec. This sub-area is tab-unproven on its own, inside an otherwise well-tested card.

## TODO/FIXME found
None found in any of the 14 backend files or 2 frontend files checked.

## Open tasks (from tracker)
- Multi Calendar Rules — todo (the human stress-test checklist this audit cannot substitute for)

## Commits in the change window touching this feature
- (none since `400eee8`) — the Cancel/Reinstate feature (`f4ca62b`) and the other calendar/travel/Outlook commits below all predate the last audit and were already reported then. Nothing new for this card tonight.

## Disagreement with tracker
Large — tracker stage is still "idea", but the evidence shows a mature, heavily-tested, actively-developed integration (booking, travel, Splose sync, Outlook sync, and now session cancel/reinstate). This is nowhere near "idea" stage in the codebase.

_Last updated by nightly audit: 2026-11-30_

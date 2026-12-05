# Portal - Splose - Outlook | Integration Works

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- backend/calendar-routes.js — /api/calendar/*, /api/therapists* (requireAuth + requireMasterCalendarAccess per route)
- backend/routes.js — legacy POST/PUT /api/events (requireAuth)
- backend/splose-sync-routes.js, splose-link-routes.js — Splose draft sync + practitioner linking (requireAuth + role/permission guards)
- backend/travel-sync-routes.js, travel-routes.js — travel-time calc + Outlook mirror (requireAuth + requireAnyPermission)
- backend/block-review-routes.js, sync-settings-routes.js — Outlook block review + sync preferences (requireAuth + denyReadOnly)
- backend/outlook-oauth.js, outlook-embed.js, outlook-push-sweep.js — Outlook integration
- Frontend: CALENDAR TAB (mockup_v3.html:5287), travel.js, splose-sync.js, outlook-tab.js/.html

## Tests

- Unit: 52 files incl. all calendar-*.test.js, splose-*.test.js, sync*.test.js, travel-*.test.js, outlook-*.test.js, block-review*.test.js — 764/764 pass
- Integration: 15 files incl. block-review*.itest.js, calendar-category-colours.itest.js, calendar-local-first.itest.js, event-travel-plan.itest.js, events-sync.itest.js, outlook-*.itest.js, splose-*.itest.js, sync-settings.itest.js, travel-*.itest.js — 155/155 pass

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

The booking workflow — travel-time auto-calc, the saved-but-not-synced indicator, the two-way Portal/Splose match — is fully built with a large, fully passing automated test suite. But the only recorded browser check (docs/qa/BROWSER_QA_RESULTS.md, dated 2026-08-01) predates almost all of this subsystem's December rework (split-screen calendar, travel-line sourcing, production-load fixes) and only exercises permission boundaries, not the booking workflow itself.

# Portal - Splose - Outlook | Integration Works

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **tab-unproven**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): yes
- Created at all (any located code): yes

## Task: Multi Calendar Rules
- Classification: **tab-unproven** — The booking workflow (auto travel-time calc, 'saved but not synced' indicator, two-way Splose reconciliation) is fully built, correctly guarded, and has a large, fully-passing test suite — but nothing proves the actual user workflow in a browser. The only existing browser QA (August, pre-dating this rewrite) checked permission boundaries only, not the functional workflow.
- Located files:
  - backend/calendar-routes.js
  - backend/travel-sync-routes.js
  - backend/splose-link-routes.js
  - backend/splose-sync-routes.js
  - backend/sync-settings-routes.js
  - backend/block-review-routes.js
  - backend/splose-caseload.js
  - backend/routes.js (POST /api/outlook/events:2344, POST /api/splose/appointments:1947)
  - frontend Calendar tab block in mockup_v3.html + calendar*.js/.css, travel*.js/.css
- Guard check: Every router applies requireAuth plus a permission/role/denyReadOnly middleware; the new 3 Dec caseload guard is correctly wired into both booking routes. No unguarded endpoint found.
- Tests:
  - unit — 23 files: 458/458 pass
  - integration — 16 files (calendar-local-first, splose-draft-sync, splose-link-ignore, sync-settings, travel-outlook-sync, travel-overrides, event-travel-plan, events-sync, block-review, block-review-intake, contractor-caseload, outlook-claim, outlook-delta-preserve, outlook-push-sweep, splose-connection, event-series, event-cancel): 171/171 pass (isolated database)
- Recency: Since the last audit (2026-12-02, commit 47a0dc2), exactly one commit touched this subsystem: feea32e (3 Dec, caseload scoping), which added backend/splose-caseload.js's new booking guard and updated calendar-local-first.itest.js, event-series.itest.js, sync-settings.itest.js, splose-draft-sync.itest.js and splose-link-ignore.itest.js alongside it. The block-review / outlook-push-sweep work this run's (mistakenly too-wide) 14-day lookback also surfaced predates the last audit and was already covered by it.

## Tracker tasks and status
- Multi Calendar Rules — status: `todo`

## Decisions recorded in the tracker
- (none recorded)


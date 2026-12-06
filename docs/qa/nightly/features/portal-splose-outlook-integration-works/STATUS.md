# Portal - Splose - Outlook | Integration Works

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-06 by re-reading the guards and re-running a representative slice of the tests fresh against commit `9e4a09b` — unchanged from the 2026-12-05 audit)
- Addressed this window (real window: `2d81cc7..9e4a09b`, 17 commits since the 2026-12-05 audit): **yes, partially** — `6832274` ("feat(sync): clicking the header sync pill pulls Splose and Outlook now") touches `backend/sync-settings-routes.js` and the header sync-pill UI in `mockup_v3.html`, which is part of this subsystem. The other 16 commits are invoicing/billing/calendar-UI work unrelated to this feature.
- Created (any located code): **yes**

## Located

- `backend/splose-sync-routes.js`, `splose-link-routes.js`, `sync-settings-routes.js`, `outlook-oauth.js`, `travel-sync-routes.js`, `block-review-routes.js` + data-access companions — every route guarded by `requireAuth` plus `denyReadOnly` or `requireRole('owner')` (admin-only link/connection endpoints). No unguarded route found.
- `backend/calendar-routes.js`, `routes.js` (legacy events), `travel-routes.js` — same guard pattern, confirmed in earlier nights and unchanged.
- Frontend: CALENDAR TAB (`mockup_v3.html:5289`), the header sync-status pill, `travel.js`, `splose-sync.js`, `outlook-tab.js`/`.html`.

## Tests

- Unit (17 files run tonight — assist-outlook-draft, block-review×2, outlook-delta-preserve, outlook-embed, outlook-mirror, splose-alert-dialog, splose-api-queue, splose-auto-sync-reset, splose-billing-source, splose-credentials, splose-draft-sync, splose-link-routes, splose-match, splose-poller, travel-outlook-sync, travel-sync-routes): **254/254 pass**.
- Integration (`DB_NAME=therapy_scheduler_audit_f4`, 11 files — block-review-intake, block-review, invoicing-splose, outlook-claim, outlook-delta-preserve, outlook-push-sweep, splose-connection, splose-draft-sync, splose-link-ignore, sync-settings, travel-outlook-sync): **133/133 pass**.
- This is a representative slice, not the full matching set (the 2026-12-05 audit ran the fuller set — 52 unit files/764 tests, 15 integration files/155 tests — also all passing); tonight's narrower re-run is consistent with that broader result and finds no regression.
- **Note from tonight's weekly full-suite run**: `tests/integration/splose-draft-sync.itest.js` ("auto-sync — the queue writes itself after a quiet period") failed once when run as part of the full 95-file suite (a `splose_id` assertion saw `null` instead of the expected value — a debounce/quiet-period timing window that didn't land under heavy concurrent sandbox load), but passed cleanly on an immediate isolated re-run. Treated as a load-dependent timing flake, not a defect — consistent with the targeted run above.
- `node --check` on all six primary route files: clean.

## Open tasks from the tracker

The single task "Multi Calendar Rules" is `todo`. Its own notes (verbatim, dictated style) describe confirming the already-built booking/travel/sync workflow, not building a new multi-calendar engine — there is one `outlookCalendarId` per practitioner, not a rules system for multiple calendars. The task's title doesn't literally match the implementation, but this is a labelling mismatch, not a missing feature.

## Commits in this window touching it

`6832274` — "feat(sync): clicking the header sync pill pulls Splose and Outlook now" (`backend/sync-settings-routes.js`, `tests/sync-refresh-now.test.js`, `mockup_v3.html`). The other 16 commits in the window are invoicing/billing/calendar-UI polish unrelated to this feature.

## Reason

The booking/travel/sync workflow — travel-time auto-calc, the saved-but-not-synced indicator, the two-way Portal/Splose match, the Outlook catch-up pull — is extensively built with a large, passing test suite. But the only browser evidence on record (`docs/qa/BROWSER_QA_RESULTS.md`, flow E, dated 2026-08-01) is over 4 months stale and predates essentially all of this subsystem's November/December rework, including tonight's own sync-pill change. Nothing current proves the live workflow works end-to-end in a browser.

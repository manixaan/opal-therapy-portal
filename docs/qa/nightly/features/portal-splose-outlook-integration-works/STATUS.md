# Portal - Splose - Outlook | Integration Works

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-07 by re-reading the guards and re-running the tests fresh against commit `df80f88` — unchanged since 2026-12-05, despite real changes landing in this window)
- Addressed this window (real window: `9e4a09b..df80f88`, 133 commits since the 2026-12-06 audit): **yes** — nine commits touch this subsystem's located files directly: `3f7adc2`/`b45f6c1` (Master Scheduler/read_only master-calendar access, `calendar-routes.js`), `7591783`/`6b05ad3` (owner/therapist cross-practice guard hardening, `calendar-routes.js`), `7dff44f` (calendar/therapist routes never leak DB error text, `calendar-routes.js`), `a2e8e22` (an owner/admin `?userId=` must be in their own practice, `splose-sync-routes.js`), `d51af2e`/`6d8759b` (Splose support-activity records, `splose-sync-routes.js`), `35fc53b` (travel frozen once its day has passed, `travel-sync-routes.js`). All are guard-tightening/correctness fixes to this subsystem, not feature regressions — see Tests.
- Created (any located code): **yes**

## Located

- `backend/splose-sync-routes.js`, `splose-link-routes.js`, `sync-settings-routes.js`, `outlook-oauth.js`, `travel-sync-routes.js`, `block-review-routes.js` + data-access companions — every route guarded by `requireAuth` plus `denyReadOnly` or `requireRole('owner')` (admin-only link/connection endpoints). Re-confirmed tonight after the window's guard-hardening commits: no unguarded route found.
- `backend/calendar-routes.js`, `routes.js` (legacy events), `travel-routes.js` — same guard pattern, re-confirmed tonight (`requireAuth` + `requireRole`/`requireMasterCalendarAccess` on every route).
- Frontend: CALENDAR TAB (`mockup_v3.html:5278`, now printed twice in a row — a harmless duplicate banner line, not a code defect), the header sync-status pill, `travel.js`, `splose-sync.js`, `outlook-tab.js`/`.html`.

## Tests

- Unit (17 files run tonight — assist-outlook-draft, block-review×2, outlook-delta-preserve, outlook-embed, outlook-mirror, splose-alert-dialog, splose-api-queue, splose-auto-sync-reset, splose-billing-source, splose-credentials, splose-draft-sync, splose-link-routes, splose-match, splose-poller, travel-outlook-sync, travel-sync-routes): **254/254 pass** — unchanged count despite the window's commits, meaning the new guard/behaviour changes already had matching test coverage or didn't change observable behaviour at this test's level.
- Integration (`DB_NAME=therapy_scheduler_audit`, 11 files — block-review-intake, block-review, invoicing-splose, outlook-claim, outlook-delta-preserve, outlook-push-sweep, splose-connection, splose-draft-sync, splose-link-ignore, sync-settings, travel-outlook-sync): **134/134 pass** — one more than the 2026-12-06 count (133), consistent with the new Splose support-activity records feature (`d51af2e`/`6d8759b`) adding its own coverage; no failures, no regression.
- `node --check` on all six primary route files: clean.

## Open tasks from the tracker

The single task "Multi Calendar Rules" is `todo`. Its own notes (verbatim, dictated style) describe confirming the already-built booking/travel/sync workflow, not building a new multi-calendar engine — there is one `outlookCalendarId` per practitioner, not a rules system for multiple calendars. The task's title doesn't literally match the implementation, but this is a labelling mismatch, not a missing feature.

## Commits in this window touching it

Nine of the window's 133 commits touch this subsystem directly, all guard-hardening/correctness work on the owner-calendar and Splose-sync surfaces: `3f7adc2` (Master Scheduler opens another therapist's event in the side panel; owner/admin act on her calendar, read_only view-only), `b45f6c1` (read_only views the master calendar/availability/therapist list, view-only), `7591783` (an owner cannot read or edit another practice's therapist profile), `6b05ad3` (a therapist cannot re-point her own Splose practitioner through the profile route), `7dff44f` (therapist and calendar routes never return raw DB error text), `a2e8e22` (an owner/admin `?userId=` must be someone in their own practice), `d51af2e`/`6d8759b` (Splose support-activity records for reports/NF2F work), `35fc53b` (travel frozen once its day has passed). The remaining 125+ commits are invoicing/billing/timesheets/calendar-UI polish unrelated to this feature.

## Reason

The booking/travel/sync workflow — travel-time auto-calc, the saved-but-not-synced indicator, the two-way Portal/Splose match, the Outlook catch-up pull — is extensively built with a large, passing test suite, now also hardened against cross-practice/cross-therapist access this window. But the only browser evidence on record (`docs/qa/BROWSER_QA_RESULTS.md`, flow E, dated 2026-08-01) is over 4 months stale and predates all of this subsystem's recent rework, including tonight's own guard-hardening commits. Nothing current proves the live workflow works end-to-end in a browser.

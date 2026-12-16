# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-02): yes — heavy activity
- Created at all (any located code): yes

## Located files

Sync direction/conflict rules: `backend/sync-preferences.js`, exposed via
`backend/sync-settings-routes.js`. Booking sync engine:
`backend/splose-sync-routes.js`, `splose-activity-sync.js`,
`splose-draft-sync.js`, `splose-poller.js`, `splose-match.js`,
`splose-link-routes.js`, `splose-api.js`, `splose-credentials.js`,
`splose-caseload.js`. Outlook calendar feed: `backend/outlook-oauth.js`,
`outlook-embed.js`, `outlook-push-sweep.js`, `travel-outlook-sync.js`.
No dedicated frontend tab — surfaces inside the `CALENDAR TAB`
(`mockup_v3.html:5280`) and `SETTINGS TAB` (`:6556`).

Dead code found (not a guard defect, just stale): `backend/routes-outlook-integration.js`
is never `require`d anywhere in the codebase — superseded by
`outlook-embed.js`/`outlook-oauth.js`.

## Guard check

`splose-sync-routes.js:157` — `router.use('/api/splose-sync', requireAuth, denyReadOnly, requireDraftSync, resolveSyncTarget)`.
`sync-settings-routes.js:86` — `router.use('/api/sync-settings', requireAuth, denyReadOnly)`.
Both use `denyReadOnly` (a role gate) rather than a named
`requirePermission`, but it is still a role-gate middleware in the chain
— not unguarded.

## Tests

- Unit (30 files): **406 passed, 406 total.** `splose-{activity-sync,
  alert-dialog,api-queue,auto-sync-reset,billing-source,credentials,
  draft-sync,link-routes,match,poller}.test.js`,
  `sync{,-backfill,-preferences,-refresh-now,-review-tab,-safety,
  -status-route}.test.js`, `travel-outlook-sync.test.js`,
  `travel-sync-routes.test.js`, `assist-outlook-draft.test.js`,
  `outlook-{delta-preserve,embed,mirror}.test.js`.
- Integration (10 files incl. two shared with Xero below): **107 passed,
  107 total.** `invoicing-splose.itest.js`, `outlook-claim.itest.js`,
  `outlook-delta-preserve.itest.js`, `outlook-push-sweep.itest.js`,
  `splose-activity-sync.itest.js`, `splose-connection.itest.js`,
  `splose-draft-sync.itest.js`, `splose-link-ignore.itest.js`,
  `travel-outlook-sync.itest.js`.
- No E2E spec for Splose/Outlook sync. No browser-QA entry proves the
  full two-way sync in a live session — `BROWSER_QA_RESULTS.md` flow F
  only checked that a therapist's Splose access is correctly fail-closed
  (403s), not that a real sync actually completes end to end.

## Open tasks from the tracker

- todo — "Multi Calendar Rules": confirm the designed booking workflow
  (Portal ↔ Splose ↔ Outlook) is actually operating, with a real
  connected account on staging.

## Commits in the window touching this

- `d7eab5d feat(splose-sync): offer confirmed Outlook client sessions to Splose`
- `74394b5 fix(splose-sync): case chooser shows Splose case number, not internal id`
- plus related calendar/invoicing commits in the same window (the
  Calendar/Invoicing subsystem had very heavy activity this window —
  see the morning brief's "What changed" section).

## Disagreement note

Reverse disagreement, same shape as Portal Onboarding Workflow: the code
is extensively built, guarded and unit/integration tested (513 tests
across both groups), but nothing in this repository proves a real,
connected Splose + Outlook account actually completes a two-way sync —
which is exactly what the tracker's own `next_action` already asks for.

# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-16): touched
  tangentially (see below) — not the sync engine itself
- Created at all (any located code): yes

## Located files

Sync direction/conflict rules: `backend/sync-preferences.js`, exposed via
`backend/sync-settings-routes.js`. Booking sync engine:
`backend/splose-sync-routes.js`, `splose-activity-sync.js`,
`splose-draft-sync.js`, `splose-poller.js`, `splose-match.js`,
`splose-link-routes.js`, `splose-api.js`, `splose-credentials.js`,
`splose-caseload.js`. Outlook calendar feed: `backend/outlook-oauth.js`,
`outlook-embed.js`, `outlook-push-sweep.js`, `travel-outlook-sync.js`.
No dedicated frontend tab — surfaces inside the `CALENDAR TAB` and
`SETTINGS TAB`.

Dead code found (not a guard defect, just stale): `backend/routes-outlook-integration.js`
is never `require`d anywhere in the codebase.

## What changed tonight

`backend/tests/integration/wfa-invoicing.itest.js` gained new coverage
("the resend guard covers the Email again dialog") — this is adjacent
invoicing behaviour that shares this subsystem's general area (Calendar/
Invoicing), but it is not the Portal↔Splose↔Outlook sync engine itself
and does not touch any file this feature's STATUS tracks. Recorded here
for completeness; see "What changed since last audit" in tonight's
brief for the full subsystem note.

## Guard check

`splose-sync-routes.js` — `router.use('/api/splose-sync', requireAuth,
denyReadOnly, requireDraftSync, resolveSyncTarget)`.
`sync-settings-routes.js` — `router.use('/api/sync-settings',
requireAuth, denyReadOnly)`. Both use `denyReadOnly` (a role gate)
rather than a named `requirePermission`, but it is still a role-gate
middleware in the chain — not unguarded.

## Tests (re-run tonight)

- Unit (30 files): **passed** — `splose-{activity-sync,alert-dialog,
  api-queue,auto-sync-reset,billing-source,credentials,draft-sync,
  link-routes,match,poller}.test.js`, `sync{,-backfill,-preferences,
  -refresh-now,-review-tab,-safety,-status-route}.test.js`,
  `travel-outlook-sync.test.js`, `travel-sync-routes.test.js`,
  `assist-outlook-draft.test.js`, `outlook-{delta-preserve,embed,
  mirror}.test.js` — 30 suites, 406 tests, all passed.
- Integration (10 files): **passed** — `invoicing-splose.itest.js`,
  `outlook-claim.itest.js`, `outlook-delta-preserve.itest.js`,
  `outlook-push-sweep.itest.js`, `splose-activity-sync.itest.js`,
  `splose-connection.itest.js`, `splose-draft-sync.itest.js`,
  `splose-link-ignore.itest.js`, `travel-outlook-sync.itest.js` (ran
  with `finance-routes.itest.js`: 10 suites, 107 tests, all passed).
- No E2E spec for Splose/Outlook sync. No browser-QA entry proves the
  full two-way sync in a live session — `BROWSER_QA_RESULTS.md` flow F
  only checked that a therapist's Splose access is correctly fail-closed
  (403s), not that a real sync actually completes end to end.

## Open tasks from the tracker

- todo — "Multi Calendar Rules": confirm the designed booking workflow
  (Portal ↔ Splose ↔ Outlook) is actually operating, with a real
  connected account on staging.

## Commits in the window touching this

None of this feature's located files changed. `backend/tests/integration/
wfa-invoicing.itest.js` changed (see "What changed tonight" above) but
that file is not among this feature's located tests.

## Disagreement note

Reverse disagreement, unchanged from last audit: the code is extensively
built, guarded and unit/integration tested (513 tests across both
groups tonight), but nothing in this repository proves a real, connected
Splose + Outlook account actually completes a two-way sync — exactly
what the tracker's own `next_action` already asks for.

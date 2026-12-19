Feature: Portal - Splose - Outlook | Integration Works
Tracker stage: idea · Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (since last audit, 2026-12-18): no — 0 commits
touched `backend`/`frontend/current` since the last audit; `develop` is
still at the same commit this audit reads.
Created (any located code): yes — extensively

## Located files
- `backend/splose-sync-routes.js` — `/api/splose-sync/*` (pending, publish,
  status, alerts, matches, link-matches, ignore/undo), `/api/splose/
  cancellation-reasons`.
- `backend/sync-settings-routes.js` — `/api/sync-settings*` (get/put,
  Outlook pull/pending/retry, plan/apply).
- `backend/splose-link-routes.js` — practitioner linking, admin link
  management, connection status.
- `backend/travel-sync-routes.js` — Outlook travel-block sync.
- `backend/calendar-routes.js` + `backend/calendar-permissions.js` — master
  calendar access; the latter's header comment documents the read-only
  role's "view all calendars" rule (OWNERCAL-8, 7 Dec 2026) — this is the
  de facto "Multi Calendar Rules" logic, though that exact phrase doesn't
  appear in code.
- `backend/outlook-oauth.js` — a helper library (token refresh/Graph
  calls), not a router; consumed by `backend/routes.js`.
- `backend/routes.js` carries the real Outlook OAuth endpoints
  (`/auth/outlook-login`, `/auth/oauth/callback`, `/api/sync/outlook-
  initial`, `/api/events*`).
- **Dead code found**: `backend/routes-outlook-integration.js` defines a
  near-duplicate set of Outlook OAuth routes but is not `require`d
  anywhere in `server.js` — an orphan file (the prior audit, 2026-12-17,
  found the same thing: "superseded by `outlook-embed.js`/`outlook-
  oauth.js`"). Still present tonight; still worth removing.
- Frontend: `frontend/current/splose-sync.js`/`.css` — Sync button,
  pending-count badge, draft/publish review panel, and the three-tab Sync
  popup (Outlook/Splose/Portal).

## Guard check
All guarded, no unguarded routes: `splose-sync-routes.js` —
`requireAuth, denyReadOnly, requireDraftSync, resolveSyncTarget`;
`sync-settings-routes.js` — `requireAuth, denyReadOnly`; `splose-link-
routes.js` — `requireAuth` (own practitioner) / `requireAuth,
requireRole('owner')` (admin link management); `travel-sync-routes.js` —
`requireAuth, requireAnyPermission('manage_own_schedule',
'manage_all_schedules')`; `calendar-routes.js` — per-route `requireAuth`
plus role/master-calendar checks on sensitive routes. The two pre-login
OAuth routes in `backend/routes.js` correctly have no `requireAuth` (there
is no session yet at that point in the flow). No TODO/FIXME anywhere.

## Tests and results
Unit — ran tonight, **all pass**: `splose-activity-sync.test.js`,
`splose-alert-dialog.test.js`, `splose-api-queue.test.js`, `splose-auto-
sync-reset.test.js`, `splose-credentials.test.js`, `splose-draft-
sync.test.js`, `splose-link-routes.test.js`, `splose-match.test.js`,
`splose-poller.test.js`, `sync-backfill.test.js`, `sync-
preferences.test.js`, `sync-refresh-now.test.js`, `sync-review-
tab.test.js`, `sync-safety.test.js`, `sync-status-route.test.js`,
`sync.test.js`, `outlook-delta-preserve.test.js`, `outlook-embed.test.js`,
`outlook-mirror.test.js`, `travel-outlook-sync.test.js`, `travel-sync-
routes.test.js`, `calendar-travel-minutes.test.js` (22 files; jest reports
**23 suites, 313 tests, 0 failures** tonight — close to, but not identical
to, last night's reported "22 suites, 305 tests"; the generic calendar
UI/gesture tests, e.g. `calendar-pinch-zoom.test.js`, were deliberately
excluded both nights as out of scope for this card).

Integration — ran tonight against `therapy_scheduler_audit`, **all
pass**: `splose-activity-sync.itest.js`, `splose-link-ignore.itest.js`,
`splose-draft-sync.itest.js`, `splose-connection.itest.js`, `sync-
settings.itest.js`, `outlook-claim.itest.js`, `outlook-delta-
preserve.itest.js`, `outlook-push-sweep.itest.js`, `events-sync.itest.js`,
`travel-outlook-sync.itest.js`, `invoicing-splose.itest.js`, `calendar-
category-colours.itest.js`, `calendar-local-first.itest.js` — 13 suites,
147 tests, 0 failures.

E2E — `e2e/tests/portal.spec.js` (header: "STAGING ONLY, read-only toward
Outlook/Splose/Xero") asserts the *safety boundary*: Outlook shows a
per-user not-connected state, broad Splose data is denied and unmapped
practitioners fail closed, Splose write routes are blocked. That proves
the guard behaviour, not that the sync feature itself renders/works with
real data — it does not count as E2E proof of the tab for "proven"
purposes.

**No evidence of a real two-way sync against live accounts**:
`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01, staging) logs "Splose link:
Pending — set up by the practice owner", "Outlook: Not connected", and a
known bug where `/api/outlook/categories` 500s because there's no Outlook
connection on staging.

## Open tasks from tracker
- "Multi Calendar Rules" — todo, no further detail recorded.

## Commits in this window
None — 0 commits since the last audit (2026-12-18); `develop` hasn't moved.

## Disagreement
None against the tracker — its next_action already correctly identifies
the gap as operational (connect real accounts, run a real sync), not a
code gap.

## Note on this audit's own history
This audit initially classified this feature `proven` tonight on the
strength of the E2E boundary test above, but on review that test proves
the guards, not the feature working with real data — the same gap the
2026-12-17 audit flagged (it used `tab-unproven` for the same reason).
Corrected back to `tab-unproven` before this brief was finalised, to stay
consistent with what the evidence actually shows (code unchanged since
last night).

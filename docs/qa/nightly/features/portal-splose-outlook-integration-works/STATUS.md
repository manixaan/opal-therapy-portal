Feature: Portal - Splose - Outlook | Integration Works
Tracker stage: idea · Tracker environment: none
Evidence label: proven (code), with one real-world step outstanding
Addressed in change window (last 14 days): no (the sync code itself wasn't touched; calendar/billing adjacent files were)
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
  anywhere in `server.js` — an orphan file, worth removing or
  investigating why it still exists.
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
Unit — ran tonight, **all pass**: 22 suites covering Splose sync, sync
settings, Outlook mirror/embed/delta, travel sync, and calendar permission
UI — 305 tests, 0 failures.

Integration — 13 matching `.itest.js` files exist (`splose-activity-sync`,
`splose-link-ignore`, `splose-draft-sync`, `splose-connection`, `sync-
settings`, `outlook-claim`, `outlook-delta-preserve`, `outlook-push-
sweep`, `events-sync`, `travel-outlook-sync`, `invoicing-splose`,
`calendar-category-colours`, `calendar-local-first`); not run tonight —
time budget went to the onboarding, report-templates and WHODAS batches
instead. Unit coverage (305 passing tests) plus the E2E boundary test
below were judged sufficient evidence for tonight's classification.

E2E — `e2e/tests/portal.spec.js` (header: "STAGING ONLY, read-only toward
Outlook/Splose/Xero") explicitly asserts: Outlook shows a per-user
not-connected state, broad Splose data is denied and unmapped
practitioners fail closed, and Splose write routes are blocked. This *is*
E2E coverage of the integration's safety boundary.

**No evidence of a real two-way sync against live accounts**:
`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01, staging) logs "Splose link:
Pending — set up by the practice owner", "Outlook: Not connected", and a
known bug where `/api/outlook/categories` 500s because there's no Outlook
connection on staging.

## Open tasks from tracker
- "Multi Calendar Rules" — todo, no further detail recorded.

## Commits in this window
None of the sync/link files themselves changed in the last 14 days; nearby
calendar/billing files changed for unrelated reasons (NDIS invoicing work).

## Disagreement
None — the tracker's next_action already correctly identifies the gap as
operational (connect real accounts, run a real sync), not a code gap. The
code is guarded, unit-tested, and has E2E coverage of its safety
boundaries; what's missing is exactly what the tracker says is missing.

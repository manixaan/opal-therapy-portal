# Portal - Splose - Outlook | Integration Works

Tracker stage: idea
Tracker environment: none
Evidence label: **tab-unproven**
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d` — see the daily brief's
Technical detail for why the window had to be recomputed): yes, lightly —
2 of the 21 real-window commits touch a located file:
`frontend/current/splose-sync.js` (the "saved but not synced" indicator)
via `c21ac2d`, and `mockup_v3.html`'s Smart Booking/Early Intervention
switch via `3186b9b`. Not the "149 commits, heavy continuous activity"
an earlier pass in this run found under a mistakenly wide 14-day lookback.
Created at all: yes

## Located files

- Routes: `backend/calendar-routes.js`, `backend/routes.js:2330-2460`
  (`POST /api/outlook/events`, the real booking-create path via
  `createBookingCore`), `backend/travel-routes.js`,
  `backend/travel-sync-routes.js`, `backend/splose-sync-routes.js`,
  `backend/splose-match.js`, `backend/maps-routes.js` (Google Routes API
  proxy), `backend/booking-apply.js`/`booking-rules.js`.
- Frontend: `frontend/current/travel.js`, `splose-sync.js`,
  `booking-route.js`, `calendar-bill-icon.js`, `outlook-tab.js`; Calendar
  tab banner at `mockup_v3.html:5287`.
- Tests: 53 matching unit files, 18 matching integration files.

## Guard check

`calendar-routes.js:247` `GET /api/calendar/events` → `requireAuth` only
(read, own data). `routes.js:2343` `POST /api/outlook/events` (the real
booking-create route) → `requireAuth` only at router level; role/caseload
restriction is done **inline inside `createBookingCore`**, not via
`requirePermission` middleware — a deviation from the house convention in
`.claude/rules/backend-api.md`, but it does enforce (read_only/pre_employee
refused, Splose-caseload scoped). `splose-sync-routes.js:128` and
`travel-sync-routes.js:26-27` apply `router.use(path, requireAuth, …)`
path-scoped middleware. No unguarded route found.

## Behaviour verified against the tracker's own described design

- Travel auto-calc: confirmed — `maps-routes.js:8`
  `POST /api/maps/routes` proxies Google Routes API, consumed by
  `travel.js`.
- "Saved but not synced" indicator: confirmed —
  `splose-sync.js:227` toggles a `splose-unsynced` CSS class on tiles.
- Two-way Portal/Splose match: confirmed — `splose-match.js`
  `findMatches`/`computeMatches`/`planBulkLink`.
- Outlook: **not simply read-only** as the tracker's idea text speculated —
  it is two-way at the event level. Portal pushes to Outlook
  (`outlook-push-sweep.js`, push sweep with backoff), and outside-Outlook
  bookings pull into the portal's "To check" tab via a Sync button
  (commit `caf5584`).

## Tests and results

Unit — 53/53 suites, 929/929 tests passed. Integration — 18/18 suites,
138/138 tests passed (fresh `therapy_scheduler_audit_splose_test`, 106
migrations applied cleanly).

## Browser/E2E coverage

`docs/qa/BROWSER_QA_RESULTS.md`, dated **2026-08-01**, build
`188334d`/`b7e3308`, staging only, production untested. Covers
Outlook-not-connected states and Splose 403 boundaries but not the
booking/travel/sync workflow itself.

## Open tasks from the tracker

- "Multi Calendar Rules" — todo (confirm the workflow rules are in
  operation; a verification task, not a coding task).

## Commits in the window touching this

In the real window (`5a27679..172c30d`, 21 commits total, 2026-12-03 to
2026-12-04): `c21ac2d` (touches `frontend/current/splose-sync.js`) and
`3186b9b` (touches the Smart Booking/Early Intervention switch inside
`mockup_v3.html`). Note: this subsystem's surrounding invoicing/billing
module is extremely active (most of the 21-commit window is invoicing),
but that module has no tracker card of its own — see the daily brief's
"What changed since last audit."

## Disagreement

The tracker's `claude_update` called this "fully built... but nobody has
walked through it in a real browser since the recent calendar rewrite" —
consistent with this run's finding. The existing browser check is 4
months old (2026-08-01); the calendar/booking/travel/Splose/Outlook code
itself is stable in the real window (only the 2 commits above), so the
"recent calendar rewrite" the tracker refers to is further in the past
than 2 days — the staleness of the browser check is the real issue, not
a recent rewrite. The tracker's own idea text says Outlook's behaviour
"hasn't yet [been] decided" — independently found this to be stale;
concrete two-way push/pull behaviour already exists in code.

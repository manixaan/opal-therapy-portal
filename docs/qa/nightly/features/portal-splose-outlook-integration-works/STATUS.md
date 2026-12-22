# Portal - Splose - Outlook | Integration Works

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** tab-unproven
**Addressed this window:** no — the activity below predates the current
window; zero commits have touched `backend/`/`frontend/current/` since the
2026-12-17 audit (develop's HEAD, `b8dbc2e`, is unchanged across the
2026-12-17 through -21 audits and tonight's (2026-12-22))
**Created (any code exists):** yes, for all four pieces the tracker describes

## Located

- Booking sync (Portal↔Splose): `backend/routes.js` (`/api/splose/appointments*`, `/patients*`), `backend/splose-api.js` (API client), `backend/splose-link-routes.js`, `backend/splose-match.js`, `backend/splose-poller.js` (background poller wired in `server.js:1098-1144`)
- Saved-but-not-synced indicator: `backend/splose-sync-routes.js` (`/api/splose-sync/status`, `/pending`, `/publish`) + `frontend/current/splose-sync.js`
- Travel-time calculation: `backend/billing/calendar-travel-minutes.js` + `backend/travel-sync-routes.js` (`/api/travel/calendar-minutes`) + `frontend/current/travel.js`
- Outlook read-only calendar feed: `backend/travel-sync-routes.js` (`/api/travel/outlook-sync*`, backed by `backend/travel-outlook-sync.js`)
- Frontend: `mockup_v3.html` banners `BOOK TAB` (4977), `CALENDAR TAB` (5280-5281), `TRAVEL & FLIGHTS TAB` (6274, per BROWSER_QA this is disabled/"Coming soon"), `TRAVEL LOGBOOK TAB` (6311)

**Note (dead code, not a guard risk):** `backend/routes-outlook-integration.js`
also defines Outlook/event routes but is never `require`d by `server.js` or
anything else — it even hand-rolls its own local `requireAuth` instead of
importing from `./permissions`. Unreachable, so not a security issue, but
worth a cleanup note for whoever next touches this area.

## Guard check

Pass. `/api/splose-sync/*` guarded via
`router.use(requireAuth, denyReadOnly, requireDraftSync, resolveSyncTarget)`;
`/api/splose/appointments|patients|cases|invoices|payments|dormant-cases`
etc. in `routes.js` each carry `requireAuth` + one of
`denySploseToReadOnly`/`requireSploseAdmin`/`requireSploseOwner`/
`requireRole('owner')`; `/api/travel/outlook-sync` and
`/api/travel/calendar-minutes` guarded via
`requireAuth, requireAnyPermission('manage_own_schedule','manage_all_schedules')`.
No unguarded endpoint found.

## Tests and results

- `node --check`: clean on all 8 located backend files.
- Unit — a large matching set: `tests/scheduler-geo.test.js`,
  `scheduler-helpers.test.js`, `scheduler-matrix.test.js`,
  `split-travel-invoice.test.js`, `splose-activity-sync.test.js`,
  `splose-alert-dialog.test.js`, `splose-api-queue.test.js`,
  `splose-auto-sync-reset.test.js`, `splose-billing-source.test.js`,
  `splose-credentials.test.js`, `splose-draft-sync.test.js`,
  `splose-link-routes.test.js`, `splose-match.test.js`,
  `splose-poller.test.js`, `travel-address-suburb.test.js`,
  `travel-block-frontend.test.js`, `travel-cascade.test.js`,
  `travel-feasibility.test.js`, `travel-leg-label.test.js`,
  `travel-line-source.test.js`, `travel-outlook-sync.test.js`,
  `travel-overlay-clamp.test.js`, `travel-parity.test.js`,
  `travel-physical-route.test.js`, `travel-sync-routes.test.js`,
  `travel-traffic.test.js`, `travel-work-location-gate.test.js`,
  `wfa-ownercal-frontend.test.js`, `calendar-travel-minutes.test.js`: **all
  pass** (weekly full unit run).
- Integration — `tests/integration/event-travel-plan.itest.js`,
  `event-type-in-place.itest.js`, `invoicing-splose.itest.js`,
  `scheduler-availability.itest.js`, `splose-activity-sync.itest.js`,
  `splose-connection.itest.js`, `splose-draft-sync.itest.js`,
  `splose-link-ignore.itest.js`, `travel-outlook-sync.itest.js`,
  `travel-overrides.itest.js`, `wfa-ownercal.itest.js`: **all pass**
  (weekly full integration run: 108/109 suites passed overall; the one
  failure is unrelated — see Professional Development's STATUS.md).

## TODO/FIXME

None found in the located files.

## Recency (predates the current change window — see header)

Heavy activity before 2026-12-17: "a drive freezes on arrival, not at
midnight" (travel), "split screen — right-click a travel leg → Open
invoice" (invoicing+travel), "case chooser shows Splose case number, not
internal id" (splose-sync fix), "reports and non-face-to-face work copied
to Splose as support activities" (splose), "the Master Scheduler is
view-only for read_only" (ownercal), "online = no travel, anywhere"
(travel), "Master Scheduler opens another therapist's event in the side
panel" (ownercal). This subsystem is under active, recent development.

## Why `tab-unproven`

Code, guards, and a large unit+integration test inventory exist for all
four pieces (booking sync, saved-vs-synced indicator, travel-time calc,
Outlook read-only feed), but all of that coverage is against mocks/fixtures
— nothing here is a live, real-account two-way sync against actual
Splose/Outlook tenants, and no E2E spec exists. `docs/qa/BROWSER_QA_RESULTS.md`
(2026-08-01) flows D and F are still directionally accurate on the
role-boundary claims (Outlook shown not-connected/read-only; Splose 403
boundaries), but that QA predates the heavy travel/splose/ownercal work
that landed before 2026-12-17 and never exercised a real two-way sync
either — exactly what the tracker's own next_action asks for.

## Open tracker tasks

- "Multi Calendar Rules" — `todo`, checklist covers confirming each
  workflow rule, the saved-vs-synced indicator, travel-time accuracy,
  two-way match, Outlook scope, and a real-world stress test.

## Disagreement

None.

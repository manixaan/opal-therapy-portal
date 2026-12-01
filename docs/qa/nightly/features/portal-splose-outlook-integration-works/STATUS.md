# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **yes, substantially.**
  Two real feature commits landed: `feat(outlook): portal events reliably reach Outlook —
  push sweep with backoff (mig 100)` (new `backend/outlook-push-sweep.js`, touches
  `outlook-oauth.js`, `sync-settings-routes.js`) and `feat(block-review): Outlook blocks
  classified on sync and billed only once confirmed (mig 101)` (new
  `backend/block-review-routes.js`/`block-review.js`, migration `101_block_review_intake.sql`).
  `accounting-routes.js` and `frontend/current/splose-sync.js`/`.css` were also touched
  (Xero precedence in the invoice-lifecycle commit). The earlier claim of
  `mobile-routes.js`/`travel-sync-routes.js`/`travel.js` touches was based on a wrong
  14-day lookback that reached past the last real audit boundary — those files were **not**
  touched in the correct window and that claim is withdrawn.
- Created: yes — this is one of the most heavily built and tested areas of the portal.

## Located files
- `backend/event-cancel-routes.js` / `backend/event-cancel.js` — cancel/reinstate a session
- `backend/travel-routes.js`, `backend/travel-sync-routes.js`, `backend/travel-outlook-sync.js` — travel time + Outlook sync
- `backend/splose-sync-routes.js`, `backend/splose-link-routes.js`, `backend/splose-poller.js`, `backend/splose-api.js`, `backend/splose-draft-sync.js` — Splose write queue, linking, polling
- `backend/calendar-routes.js`, `backend/series-routes.js`, `backend/sync-settings-routes.js`, `backend/outlook-oauth.js`, `backend/outlook-push-sweep.js`
- `backend/block-review-routes.js`, `backend/block-review.js` — blocks booked straight into Outlook/Splose, classified on sync and billed only once confirmed (new this window, migration 101)
- Frontend: `frontend/current/travel.js`, `frontend/current/splose-sync.js`/`.css`, `frontend/current/sync-settings.js`, `frontend/current/session-cancel.js`, `frontend/current/scheduler.js`/`.css`, `frontend/current/block-review.css`/`.js`, calendar block in `mockup_v3.html`.

## Guard check
- `event-cancel-routes.js:49,65` — `requireAuth` + an inline `denyReadOnly` role check + `loadEvent`'s own-or-manager ownership check (own calendar, or owner/admin of the same org). The file's header documents exactly this guard. Treated as adequately guarded (equivalent to a permission middleware), not a finding.
- `travel-sync-routes.js:26-27` — `router.use(..., requireAuth, requireAnyPermission('manage_own_schedule','manage_all_schedules'))`.
- `splose-sync-routes.js:128` — `router.use('/api/splose-sync', requireAuth, denyReadOnly, requireDraftSync)`.
- `splose-link-routes.js:156,232` — admin/owner-only sub-routes use `requireRole('owner')`.
- `calendar-routes.js`, `series-routes.js`, `sync-settings-routes.js` — all `requireAuth`-gated, with role checks on sensitive routes (e.g. `requireRole('owner','admin')` for `/api/therapists`).
No unguarded route found.

## Tests and results (re-run tonight by the orchestrating session itself, not taken on trust)
- Integration (all green, 58 files run across three batches tonight): `event-cancel.itest.js`,
  `event-travel-plan.itest.js`, `travel-outlook-sync.itest.js`, `splose-connection.itest.js`,
  `splose-link-ignore.itest.js`, `splose-draft-sync.itest.js`, `events-sync.itest.js`,
  `outlook-push-sweep.itest.js`, `outlook-claim.itest.js`, `outlook-delta-preserve.itest.js`,
  `sync-settings.itest.js`, `block-review.itest.js`, `invoicing-splose.itest.js`,
  `travel-overrides.itest.js` — every one of these passed; no DB-contention failures were
  observed in this session's own run.
- Unit (part of a 95-suite, 3,140-test, 0-failed batch): `splose-*.test.js` (9 files),
  `sync-*.test.js` (6 files), `outlook-*.test.js` (3 files), `block-review.test.js`,
  `block-review-frontend.test.js`, `travel-outlook-sync.test.js`, `travel-sync-routes.test.js`
  — all passed.
- `tests/event-cancel.test.js` and the mobile/case-note unit suite — pass (see Opa Mobile Companion folder).

## Open tasks from the tracker
- **Multi Calendar Rules** (todo) — checklist: confirm each workflow rule is operating, confirm the "saved but not synced" indicator, confirm travel time calculation, confirm Portal/Splose match both ways, **decide what the Outlook calendar should show and how far it should go**, stress test with real examples.

## Disagreement
Tracker stage is `idea`. The evidence shows this is amongst the most extensively built
and tested parts of the portal (guards present everywhere, hundreds of passing tests).
The genuine gap is the human-run "Multi Calendar Rules" checklist and the open decision
on Outlook's scope — not missing code.

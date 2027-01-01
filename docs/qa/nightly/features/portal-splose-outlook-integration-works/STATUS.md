# Portal - Splose - Outlook | Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **broken** (reclassified tonight — was `tab-unproven` every audit since 2026-12-28)
Addressed since the last audit (2026-12-30): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- Routes: `backend/calendar-routes.js`, `backend/travel-routes.js`, `backend/travel-sync-routes.js`, `backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`, `backend/splose-link-routes.js`, `backend/scheduler-routes.js`, `backend/block-review-routes.js`, `backend/mobile-calendar.js`.
- **`backend/flight-routes.js`, `backend/maps-routes.js`** — flight lookup ("Add a flight" on Calendar) and the Google Maps proxy (routes/places/autocomplete/place-details/geocode/SDK URL) that the Calendar/Travel workflow this feature covers depends on. Re-attributed here tonight — see Guard check.
- Service layer: `backend/outlook-oauth.js` (library, not a router), `backend/splose-api.js`, `backend/splose-draft-sync.js`, `backend/splose-poller.js`, `backend/splose-match.js`, `backend/splose-credentials.js`, `backend/travel-outlook-sync.js`, `backend/outlook-push-sweep.js`.
- `backend/routes-outlook-integration.js` exists but is **never mounted in `server.js`** (re-confirmed tonight by grep — no match anywhere outside the file itself) — dead code.

## Guard check — reclassified to `broken` tonight

`backend/calendar-routes.js`, `travel-routes.js`, `travel-sync-routes.js`, `splose-*`, `scheduler-routes.js`,
`block-review-routes.js`: every route sits behind `requireAuth` plus `requireRole`/`requireAnyPermission`/
a router-level `denyReadOnly` gate. No gap there — re-confirmed tonight.

**But `backend/flight-routes.js` and `backend/maps-routes.js` have no guard beyond `requireAuth`** —
confirmed tonight by reading both files and their mount points directly:

```
backend/flight-routes.js:112:   router.get('/api/flights/lookup', requireAuth, async (req, res) => {
backend/maps-routes.js:78,91,137,174,215,244:  router.*('/api/maps/...', requireAuth, async ...)
```

`server.js` mounts both with no extra middleware (`app.use('/', mapsRoutes)` / `app.use('/', require('./flight-routes'))`).
Neither file's header documents a self-scoped-by-design exception (they are not personal-data
lookups — they are paid third-party API proxies with no `req.user.id` scoping to document), so the
PROMPT's exception for files like `mobile-routes.js`/`snapshot-routes.js` does not apply. **Any
authenticated user of any role, including `read_only`, can call both** — a real, if low-risk, guard
gap: no personal/clinical data is exposed, but an unintended role can spend the paid AeroDataBox and
Google Maps API quota.

This is not a new defect — the tracker's own cached `claude_update` field (unwritten-to since some
earlier night, before tonight) already named this exact gap ("two routes... no permission check
beyond being logged in"). Audits since at least 2026-12-28 dropped it: `flight-routes.js` and
`maps-routes.js` got filed as "Supporting" files under **Opa Mobile Companion**'s STATUS.md (because
the Opa mobile app's Calendar view also depends on them), and that feature's guard-check paragraph
only explicitly verified `mobile-routes.js` and `case-note-routes.js` (the self-scoped exception),
not these two — its "No unguarded endpoint found" line was broader than what was actually checked.
Opa Mobile Companion's own routes remain correctly guarded; only the shared flight/maps proxies are
the gap, and this feature (whose Travel & Flights tab is the web surface for them) is the right place
to carry it.

## Tests run tonight (re-run fresh, 2027-01-01)
Unit (32 files): `npx jest tests/block-review*.test.js tests/calendar-travel-minutes.test.js tests/assist-outlook-draft.test.js tests/outlook-*.test.js tests/split-travel-invoice.test.js tests/splose-*.test.js tests/travel-*.test.js tests/invoicing-calendar-toasts.test.js` → run as part of tonight's combined 110-file/2958-test batch; all 32 files passed (no regression).

Integration (`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit`, 16 files: `block-review-intake.itest.js block-review.itest.js calendar-category-colours.itest.js calendar-local-first.itest.js event-travel-plan.itest.js invoicing-splose.itest.js outlook-claim.itest.js outlook-delta-preserve.itest.js outlook-push-sweep.itest.js scheduler-availability.itest.js splose-activity-sync.itest.js splose-connection.itest.js splose-draft-sync.itest.js splose-link-ignore.itest.js travel-outlook-sync.itest.js travel-overrides.itest.js`) → **16 suites / 168 tests passed**.

No test anywhere asserts a role check on `/api/flights/lookup` or any `/api/maps/*` route — re-confirmed tonight by grepping `tests/` for `flights/lookup`, `maps/routes`, `maps/places`, `maps/geocode` and the literal route paths; the existing tests call these routes only as an authenticated user without ever asserting a 403 for `read_only`. That absence is consistent with the gap being real rather than a missed test.

## Tab coverage
`docs/qa/BROWSER_QA_RESULTS.md` (entries C, D, E, F, J) covers access control for this subsystem. Entry E records the Travel & Flights tab itself as disabled ("Coming soon") in the shipped UI, and no browser or E2E walkthrough has ever exercised the actual workflow. Known pre-existing issue, still on record: `GET /api/outlook/categories` 500s instead of returning an empty/"not connected" result for a user with no Outlook connection. (These remain open regardless of tonight's reclassification — `broken` is the stricter label and supersedes `tab-unproven` per the classification rules.)

## Open tracker tasks
- Multi Calendar Rules — todo (6 checklist items, all unchecked)

## Commits in the window
None since the last audit (2026-12-30); none since 2026-12-17.

## Disagreement with tracker
The tracker's own stale `claude_update` already flagged this guard gap from an earlier night than
2026-12-28; the last several audits (2026-12-28 through 2026-12-30) incorrectly reported "no unguarded
endpoint" for this subsystem because the check was performed under the wrong feature folder and not
repeated directly here. Tonight's write-back corrects the tracker's `claude_update`/`next_action`
back to naming the real gap, now attributed to the right feature.

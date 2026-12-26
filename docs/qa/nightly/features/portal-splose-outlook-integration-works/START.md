/opal-feature

## Idea
Portal - Splose - Outlook | Integration Works

## Why
(not yet written in the tracker)

## Who uses it
(not yet written in the tracker)

## What they see
(not yet written in the tracker)

## What should happen
(not yet written in the tracker)

## Outcome
(not yet written in the tracker)

## Decisions
(none recorded)

## Where it lives today
`backend/calendar-routes.js`, `backend/travel-sync-routes.js`,
`backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`,
`backend/splose-link-routes.js` and their service layer. All guarded, 215
unit + 74 integration tests pass. `backend/routes-outlook-integration.js`
exists but is unmounted dead code — safe to ignore or remove later, not a
guard defect since it's unreachable.

## Start here
Don't rebuild the sync engine — it's solid. Connect a real (or sandbox)
Splose and Outlook account on staging, drag a session to reschedule it,
confirm travel-time auto-calculates to the next client, and run one real
two-way booking sync via the "Sync Splose" control, then log the result —
exactly what the tracker's "Multi Calendar Rules" task and next_action ask for.

## Done means
A logged real two-way sync run, with `tests/splose-draft-sync.test.js` and
`tests/integration/sync-settings.itest.js` still green. Evidence label moves
from `tab-unproven` to `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

/opal-critical

**Idea**: Portal - Splose - Outlook | Integration Works

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim (title only, no further detail recorded):**
- "Multi Calendar Rules"

## Where it lives today
`backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`,
`backend/splose-link-routes.js`, `backend/travel-sync-routes.js`,
`backend/calendar-permissions.js` (the de facto "Multi Calendar Rules"
logic), `backend/outlook-oauth.js`. All guarded and unit-tested (305
passing tests). Frontend: `frontend/current/splose-sync.js`. CRITICAL-
level because it touches real external accounts and practice calendar
data on staging — use `/opal-critical`.

## Start here
On staging only, connect one real Splose account and one real Outlook
account. Create a session on the portal, confirm it posts to Splose and
appears in Outlook; make a change in Splose and confirm the portal's
"saved but not synced" indicator and the eventual two-way match. Do not
deploy as part of this task — connecting accounts on staging is not a
deploy. Log a dated result in `docs/qa/BROWSER_QA_RESULTS.md`.

## Done means
A dated `docs/qa/BROWSER_QA_RESULTS.md` entry showing a real two-way sync
completed, or a new E2E spec that exercises the sync itself (not just its
guards). That moves this feature from `tab-unproven` to `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

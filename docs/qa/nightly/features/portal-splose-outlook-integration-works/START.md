/opal-critical

**Idea:** Portal - Splose - Outlook | Integration Works
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

**From the "Multi Calendar Rules" task's own notes (verbatim, edited down by the
humans themselves over several passes — their own last line was "simplify this to
high-level concepts"):**
> people booking their sessions on our portal, portal then posts those sessions onto
> splose [...] whenever you pick a new client and create a session it automatically
> calculates the travel from the home base [...] every single time you change something
> in the portal there should be an indication saying that these changes are saved in the
> portal yet are not synced into splose [...] the system should work itself out [...] to
> make sure that both Outlook, Splose and the portal are the exact same. Outlook is
> essentially the third calendar in all of this [...] we haven't yet decided what the
> Outlook calendar may look like

## Where it lives today
`backend/event-cancel-routes.js`, `backend/travel-sync-routes.js`,
`backend/travel-outlook-sync.js`, `backend/splose-sync-routes.js`,
`backend/splose-link-routes.js`, `backend/calendar-routes.js`, `backend/series-routes.js`,
`backend/sync-settings-routes.js`, `backend/outlook-oauth.js`; frontend `travel.js`,
`splose-sync.js`, `sync-settings.js`, `session-cancel.js`.

## Start here
This is already built and heavily tested. The smallest next step is NOT more code: open
the tracker's "Multi Calendar Rules" checklist and walk it live against staging, ticking
each rule (saved-not-synced indicator, travel time calc, two-way match). Where a rule
doesn't hold, file it as a bug against the specific route above rather than rewriting the
sync layer. The one open decision — what the Outlook calendar should show — needs an
owner decision recorded in the tracker before any Outlook-scope code changes.

## Done means
Every checklist item in "Multi Calendar Rules" is ticked pass/fail, the Outlook-scope
decision is recorded, and `backend/tests/integration/event-cancel.itest.js`,
`travel-outlook-sync.itest.js` and `splose-draft-sync.itest.js` keep passing.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

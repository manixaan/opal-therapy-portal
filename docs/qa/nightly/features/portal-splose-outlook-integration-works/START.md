/opal-critical

**Idea**: Portal - Splose - Outlook | Integration Works

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

**Decisions**: (none recorded)

**Task notes (verbatim, task "Multi Calendar Rules")**: "at the current point of
our design we have people booking their sessions on our portal, portal then
posts those sessions onto Splose essentially is the certified body to hold all
the NDIS compliance regulations and rules, it is through Splose we attach case
notes. The portal is essentially a way in which you can shift around and move
and figure out your schedule from a weekly point of view. Whenever you pick a
new client and create a session it automatically calculates the travel from
the home base of that allocated day to the session, and then if you don't
assign the next session it just assumes you're going back home. Say for
example you have a session straight away afterwards you can click on the
return travel and click onto a next client and it should auto-calculate the
next time travel to the next session. This tool is still in the testing phase
and needs to be rigorously tested for usability and for ensuring that the
workflow correctly posts things — in other words every single time you change
something in the portal there should be an indication saying that these
changes are saved in the portal yet are not synced into Splose so that you can
do multiple changes and then with one click sync them all. The design is not
to allow a user to make the appointments on Splose, but in the case that it
does happen (someone does it the other way around) the system should work
itself out and resync to make sure that both Outlook, Splose and the portal
are the exact same. Outlook is essentially the third calendar in all of this
where it will just sync to the portal and grab that portal information; you
may add your personal information or meetings but we haven't yet decided what
the Outlook calendar may look like in terms of things. So that's the current
workflow rules I want you to document as checkpoints to confirm the workflow
that is built, and stress test with different types of examples to see where
the calendars will fail or have a bug."

## Where it lives today

Calendar/Book tabs in `frontend/current/mockup_v3.html`; sync UI in
`frontend/current/splose-sync.js` / `sync-settings.js` / `block-review.js` /
`travel.js`; backend in `backend/block-review-routes.js`/`block-review.js`,
`backend/outlook-push-sweep.js`/`outlook-oauth.js`, `backend/sync-settings-routes.js`,
`backend/splose-sync-routes.js`, `backend/travel-feasibility.js`/`travel-cascade.js`,
`backend/event-move.js`. See STATUS.md in this folder for the full file list and
169 passing unit+integration tests already covering the API and logic layer.

## Start here

The API/logic layer is already proven (369 unit + 103 integration tests pass).
What's missing is the browser-level proof the task notes ask for. Open the
Calendar tab in a running portal and, following the task notes above as
checkpoints: (1) create a session, confirm travel-from-home auto-calculates;
(2) click return travel → next client, confirm the next leg recalculates;
(3) edit an event and confirm the "saved, not synced" indicator appears before
Sync Splose is pressed (see `frontend/current/splose-sync.js`'s unsynced-tile
marking); (4) move a booking the other way in Splose and confirm the portal
reconciles via block-review. Write each result into
`docs/qa/BROWSER_QA_RESULTS.md`, or add a Playwright spec under `e2e/tests/`
following the pattern of an existing calendar/booking spec.

## Done means

A browser QA entry or E2E spec exists exercising the four checkpoints above,
and the existing `block-review*`/`outlook-push-sweep`/`sync-settings`/
`travel-feasibility` test suites still pass. Evidence label moves from
`tab-unproven` to `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

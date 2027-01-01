/opal-critical

## Idea
Portal - Splose - Outlook | Integration Works

## Why / Who uses it / What they see / What should happen / Outcome
(not yet written in the tracker — only the "Multi Calendar Rules" task notes below exist)

## Decisions
(none recorded)

## Task notes (verbatim from tracker, "Multi Calendar Rules")

> at the current point of our design we have people booking their sessions
> on our portal portal then posts those sessions onto explosives essentially
> is the Certified Body to hold all the NDIS compliance regulations and
> rules it is through explosively attach case notes the portal is
> essentially a way in which you can shift around and move and and figure
> out your schedule from a weekly point of view whenever you pick a new
> client and create a session it automatically calculates the tremble from
> the home base of that allocated day to the session and then if you don't
> assign the next session it just assumes you're going back home say for
> example you have a session straightaway afterwards you can click on the
> return travel and click onto a next client and it should Auto calculate
> the next time travel to the next session this tool is still in the
> testing phase and needs to be rigorously tested for usability and for
> ensuring that the workflow correctly posts things in other words every
> single time you change something in the portal there should be an
> indication saying that these changes are saved in the portal yet are not
> synced into explosives so that you can do multiple changes and then with
> one click right them all the design is not too allow a use it to make the
> appointments on splits but in the case that it does happen so someone
> does at the other way around the system should work itself out and
> rethink to make sure that both in Outlook sorry I'll look close and the
> portal are the exact same Outlook is essentially is kind of the third
> calendar in all of this where it will just sink to the portal and grab
> that portal information you may you know add your personal information or
> meetings but we haven't yet decided what the Outlook calendar may look
> like in terms of things so that's the current workflow rules I want you
> to kind of document them as checkpoints to confirm the workflow that is
> built and stress test we've different types of examples to see and which
> case where the calendars will fail where the calendar might have a bug
>
> I just want rather than just the right down confirmed workflow rules in
> planning English I don't want the user to just write down necessary crap
> I want you to state what the workflow should be so that point needs to be
> more directive rather than exercise for someone to write down okay
> because we're telling them what to do rather than them telling us
>
> I do not want the state workflow ruled as single plane English reference
> that's not a to-do list it's more just we need to confirm that whatever
> we are designing is in operation and working
>
> simplify this to high-level concepts

## Where it lives today
`backend/splose-sync-routes.js`, `splose-link-routes.js`, `sync-settings-routes.js`,
`travel-routes.js`, `travel-sync-routes.js`, `scheduler-routes.js`, `block-review-routes.js`,
`calendar-routes.js`, `outlook-oauth.js`, `splose-api.js`, `splose-draft-sync.js`,
`splose-poller.js`, `splose-match.js`, `travel-outlook-sync.js`, `outlook-push-sweep.js`,
**`flight-routes.js`, `maps-routes.js`**. (`routes-outlook-integration.js` exists but is never
mounted — dead code, skip it.) The Travel & Flights tab in `mockup_v3.html` is shown but disabled
("Coming soon").

## Start here
Reclassified `broken` tonight (was `tab-unproven`): `flight-routes.js` (`GET /api/flights/lookup`)
and every route in `maps-routes.js` sit behind `requireAuth` only — no role/permission check, so any
logged-in user including `read_only` can call them. Add a role or permission check (e.g.
`requireAnyPermission('manage_own_schedule','manage_all_schedules')`, matching `travel-routes.js`'s
own pattern) to both files, add a 403-for-read_only test next to the existing
`tests/travel-*.test.js` style, then re-run that test file. Separately (not blocking): the Travel &
Flights tab itself is still switched off ("Coming soon") in the shipped UI — a team decision, not a
code fix — and `GET /api/outlook/categories` 500s for a user with no Outlook connection instead of
degrading gracefully.

## Done means
A role/permission check guards `/api/flights/lookup` and every `/api/maps/*` route, a test proves
`read_only` gets 403, and the existing 47+ passing test files keep passing. That alone moves this
from `broken` back to `tab-unproven` (its prior label) — reaching `proven` additionally needs the
Travel & Flights tab turned on and one logged end-to-end browser walkthrough.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

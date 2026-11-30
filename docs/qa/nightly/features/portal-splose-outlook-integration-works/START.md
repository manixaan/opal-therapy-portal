/opal-critical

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
(not yet written in the tracker)

## Where it lives today
- backend/calendar-routes.js, event-cancel-routes.js, event-cancel.js, travel-routes.js, travel-sync-routes.js, client-location-routes.js, flight-routes.js, splose-sync-routes.js, splose-link-routes.js, sync-settings-routes.js, outlook-oauth.js (helper, no routes of its own), maps-routes.js, series-routes.js, nf2f-routes.js.
- frontend/current/session-cancel.js, booking-route.js; mockup_v3.html — BOOK TAB (4949), CALENDAR TAB (5245), TRAVEL LOGBOOK TAB (6262), booking confirmation modal (8094).

## Start here
- Start a dev server (the Cancel feature's own commit notes none was available when it was built) and open the Calendar tab.
- Walk the new Cancel/Reinstate flow: two-finger-click a session, Cancel it with a reason, confirm it greys out and a new booking can go in the same slot, then Reinstate it.
- Walk the tracker's own "Multi Calendar Rules" checklist (travel auto-calculation, dirty/synced indicator, Splose/Outlook/Portal three-way consistency) against real test data.
- Record both as new rows in docs/qa/BROWSER_QA_RESULTS.md.

## Done means
The Cancel/Reinstate flow and the Multi Calendar Rules checklist walked live in a browser, recorded in docs/qa/BROWSER_QA_RESULTS.md, reaching evidence label proven.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138

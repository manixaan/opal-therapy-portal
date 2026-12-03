/opal-feature

## Idea
Employee Personal Page (My Profile Tab)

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

## Task notes (verbatim, from the tracker)
### Review Portal Structure
I want you to review the portal structure for  my profile TAB in the portal what the features are if they all the buttons and all the things are operational and use a friendly and I laid out in a very I pleasing and intuitive way  basically test every single button make sure all the workflows occur  this will include the following personal details  work locations leave professional development credentials professional development documents notifications  then there is this set your work locations for the next 24 hours we're not a reminder and then basically your name and email address so just those few little details need to be kind of outlined in terms of whether they are required do that function as per the intended design and they need to be tested with the owner portal if there are workflows that have a relationship for example approving leave approving PD etc
---
rather than listing or doing any manual documentation this checklist is to  operate and verify the operation of buttons and basically the program so it's for the user to go and do their due diligence so no note taking is required it's just a matter of testing and ver

## Where it lives today
- Review Portal Structure: backend/profile-routes.js (leave, CPD, documents, credentials), backend/credential-extraction.js, backend/credential-reminder.js, frontend/current/profile.js (pinned ?v=13 in mockup_v3.html)

## Start here
Open backend/profile-routes.js's leave and CPD endpoints and frontend/current/profile.js. Add an integration test (new file tests/integration/profile-leave-cpd.itest.js, following the pattern in tests/integration/onboarding-pack.itest.js) that submits a leave/CPD request as a therapist and approves/rejects it as the owner, asserting the guard on each step.

## Done means
The new integration test passes and the evidence label reaches proven.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

/opal-critical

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

## Where it lives today
- backend/profile-routes.js (leave, CPD, PD documents, credentials)
- frontend/current/profile.js; mockup_v3.html:4673 <!-- ============ PROFILE TAB ============ -->

## Start here
- Open backend/profile-routes.js and find the leave and CPD approve/reject handlers — both are guarded by the inline canApprove(user) check.
- Add an integration test (follow the pattern in an existing *.itest.js that already logs in two roles, e.g. event-cancel.itest.js) that: submits a leave request as an employee, approves it as the owner, and asserts the employee sees the updated status.
- Repeat for CPD credentials/documents approve and reject.
- Once that test passes, do the same hands-on browser walkthrough the tracker's own "Review Portal Structure" task asks for, and add a fresh row to docs/qa/BROWSER_QA_RESULTS.md (the current row I is stale, from before this code existed).

## Done means
A new test exercising the leave approve/reject and CPD approve/reject paths end to end (both the owner-approval and the employee-sees-result sides), reaching evidence label proven once it passes.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

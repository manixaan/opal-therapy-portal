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
(none recorded)

## Where it lives today

`frontend/current/profile.js` (PROFILE TAB), `backend/profile-routes.js`
(leave, CPD, documents, credentials, work-schedule, notification-prefs).

## Start here

Add a test file (e.g. `tests/integration/profile-approvals.itest.js`)
proving: a non-owner therapist gets 403 on leave approve/reject, CPD
approve/reject, and credential verify; an owner gets 200/success on the
same routes. This is CRITICAL-level work — employment data — so also
check whether `canApprove()` in `profile-routes.js` should move to a
named permission in `permissions.js` per `.claude/rules/backend-api.md`,
rather than staying an inline role check.

## Done means

The new test passes, proving the guard on all four owner-only routes.
Evidence label should reach `proven` once a dedicated test exists and a
browser walkthrough of the tab is logged.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

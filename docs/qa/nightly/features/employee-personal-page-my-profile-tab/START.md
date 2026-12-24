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

`backend/profile-routes.js` (leave, CPD, documents, credentials), Profile tab at
`frontend/current/mockup_v3.html:4701`. Guard logic is correct but inline rather than going through
`permissions.js`.

## Start here

1. Open `backend/profile-routes.js` and find the leave approve/reject, CPD approve/reject, and
   `credentials/:id/verify` routes.
2. Write a test (follow the `supertest`-against-mounted-router pattern used in
   `tests/credential-surface-guards.test.js`) that asserts a non-owner gets 403 and an owner gets 200
   on each of those routes — per `.claude/rules/tests.md`, "an endpoint test that never checks the 403
   path is half a test," and right now none of these routes have that check at all.
3. While there, consider moving the inline `canApprove(user)` check onto `permissions.js`'s
   `requirePermission` pattern, matching the rest of the backend's convention — optional, but it's the
   house style.

## Done means

A new or extended test file proves non-owner is refused and owner is let through on leave/CPD/credential
approval routes, and it passes. Evidence label moves to `proven` once combined with the tracker's own
browser walkthrough task.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2

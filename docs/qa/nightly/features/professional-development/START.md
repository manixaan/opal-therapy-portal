/opal-critical

(Same fix as Employee Personal Page (My Profile Tab) — see that feature's
START.md. This card may be a duplicate; check with the team before
building the same fix twice.)

## Idea

Professional Development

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

(none recorded in the tracker)

## Where it lives today

`backend/profile-routes.js` (CPD section), `backend/app-routes.js`
(CPD hours notification), `frontend/current/profile.js`. Same code as
Employee Personal Page (My Profile Tab).

## Start here

First, ask the team whether this card should be merged into "Employee
Personal Page (My Profile Tab)" — they point at the same code. If kept
separate, the fix is identical: add a test for `canApprove()` on the CPD
approve/reject routes (none exists today).

## Done means

See Employee Personal Page's "Done means" — the same test covers both.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

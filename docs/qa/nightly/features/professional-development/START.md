/opal-feature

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

(No decisions recorded on this card.)

## Where it lives today

Two separate CPD systems, both real:
- `backend/resource-hub-r2-routes.js` — `/api/rh2/cpd*` (Resource Hub).
  Guarded, self-scoped, fully tested in
  `backend/tests/integration/resource-hub-r2.itest.js`.
- `backend/profile-routes.js` — `/api/profile/cpd*` (My Profile, including
  the owner-only approve and reject endpoints — `canApprove` checks
  `role === 'owner'` exactly, admin is refused too). **No test file
  anywhere exercises these routes.**

## Start here

Decide which of the two systems this card is actually tracking — Resource
Hub's personal CPD log, My Profile's submit-and-approve flow, or both —
then write a supertest file for whichever needs it. For the My Profile
side, copy the pattern in `backend/tests/integration/documents.itest.js`
(same file/role shape as the CPD approve/reject flow) and cover: a
therapist submitting a CPD activity, the owner approving it, the owner
rejecting it, and a non-owner (including admin) caller getting 403 from
`canApprove`'s guard.

## Done means

A new `backend/tests/integration/profile-cpd.itest.js` (or similar) that
exercises submit → approve → reject against `/api/profile/cpd*` and
asserts the 403 path for a caller who is not owner, passing under
`DB_NAME=... npx jest --config jest.integration.config.js
tests/integration/profile-cpd.itest.js --runInBand`. Once it passes, this
card's My Profile half reaches `proven`.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

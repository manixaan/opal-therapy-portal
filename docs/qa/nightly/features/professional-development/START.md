/opal-fast-change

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
(none recorded)

## Where it lives today
`backend/resource-hub-r2-routes.js` (the `pd_events`/`cpd` catalogue) and
`frontend/current/resourcehub.js`'s PD destination. Guarded, and covered by
33 passing integration tests inside `tests/integration/resource-hub-r2.itest.js`'s
`describe('PD events')` block — not a separately named file.

## Start here
The backend is solid; this is a one-step browser check, not a code change. As
owner, admin and therapist, open Resource Hub → Professional development and
confirm it renders correctly for each role, then log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. When updating the tracker's next_action,
cite `tests/integration/resource-hub-r2.itest.js` (the `PD events` block),
not a standalone PD test file — none exists.

## Done means
A logged browser check of the PD destination for all three roles, with
`tests/integration/resource-hub-r2.itest.js` still green. Evidence label
moves from `tab-unproven` to `proven`.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

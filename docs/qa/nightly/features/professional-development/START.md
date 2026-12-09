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
Two separate, unrelated things both answer to "Professional Development":
`/api/profile/cpd` (My Profile tab, `backend/profile-routes.js`) and
`/api/rh2/cpd` + `/api/rh2/pd/catalogue` (Resource Hub R2,
`backend/resource-hub-r2-routes.js`). See STATUS.md for the full detail —
this is not a guess, both are real, independently built, and neither
references the other.

## Start here
This is not a coding task yet. The first and only real step: tell us (in the
tracker, on this card) which of the two CPD systems above this card is
meant to track — or split it into two cards, one per system. Until that is
answered, any build work risks extending the wrong one, or building a third
CPD log nobody asked for. If the answer turns out to be "both, and they
should be the same thing," that is itself a bigger piece of work: merging
two independently-evolved CPD logs is a `/opal-critical` task (it touches
employee records and an audit trail on both sides), not a quick fix.

## Done means
The tracker card names one system (or is split in two), and a fresh
START.md can then point at a concrete first test to write or fix.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

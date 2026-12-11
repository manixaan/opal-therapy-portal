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

## Decisions
(none recorded)

## Where it lives today
Two separate, unrelated CPD systems: `backend/resource-hub-r2-routes.js`
(`/api/rh2/pd*`, `/api/rh2/cpd*` — fully tested, no approve/reject step)
and `backend/profile-routes.js` (`/api/profile/cpd*` — My Profile's
submit-and-approve workflow, zero test coverage). They never reference
each other.

## Start here
First, get a decision from the team on which system this card tracks —
Resource Hub's, My Profile's, or both (same open question as
2026-12-10's audit). Then, regardless of the answer, My Profile's CPD
needs test coverage either way (it's shared with Employee Personal Page's
gap — see `docs/qa/nightly/features/employee-personal-page-my-profile-tab/START.md`
for the exact test to add, which covers this route family too). If
Resource Hub's PD/CPD is the one meant to be user-facing, it still needs a
browser or E2E proof — no `docs/qa/BROWSER_QA_RESULTS.md` entry or spec
names it today.

## Done means
A tracker decision on which system this card means, plus either a new
integration test for `/api/profile/cpd` approve/reject (if My Profile's
is in scope) or a browser/E2E proof for the Resource Hub PD/CPD screen (if
that's in scope). Evidence label moves to `proven` once the relevant half
is both tested and (for a screen) browser-proven.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

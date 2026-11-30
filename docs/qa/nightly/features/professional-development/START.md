/opal-critical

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
(not yet written in the tracker)

## Where it lives today
- Candidate 1 — the owner-approval CPD workflow inside backend/profile-routes.js (same code/guard/test-gap as Employee Personal Page above).
- Candidate 2 — the self-tracked Resource-Hub PD catalogue: GET /api/rh2/pd/catalogue in backend/resource-hub-r2-routes.js:2157, router-level requireAuth at line 254 (self-scoped, no cross-user data), fully tested by tests/pd-catalogue-guards.test.js.

## Start here
- This is a decision before it is code: confirm with the team whether "Professional Development" means the owner-approval CPD workflow (profile-routes.js, untested) or the self-tracked Resource-Hub PD catalogue (resource-hub-r2-routes.js, already fully tested) — or both, as two separate cards.
- If it means the CPD approval workflow, the work is identical to Employee Personal Page's START.md — add the leave/CPD approve-reject integration test there instead of duplicating it here.
- If it means the PD catalogue, there is nothing to do — it is already proven; update the tracker card's idea/why text to say so.

## Done means
The tracker card is split or clarified to name one specific feature, and a test for the CPD approval round trip (see Employee Personal Page) passes.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

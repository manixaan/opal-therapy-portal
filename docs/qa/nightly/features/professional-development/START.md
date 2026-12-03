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
(not yet written in the tracker)

## Where it lives today
- (no tracker task): Candidate A — My Profile CPD approval: backend/profile-routes.js (GET/POST /api/profile/cpd, PATCH .../approve, .../reject), guarded by requireAuth + inline canApprove (owner/admin); no dedicated test file exists for it -> built-untested., Candidate B — Resource Hub R2 PD events/catalogue: backend/resource-hub-r2-routes.js, guarded by inline canAuthor; unit tests/pd-catalogue-guards.test.js: 46/46 pass; integration resource-hub-r2.itest.js: pass, part of the 234/234 combined re-run -> proven at unit+integration level.

## Start here
This idea is ambiguous between backend/profile-routes.js's CPD approval endpoints and backend/resource-hub-r2-routes.js's PD events/catalogue. Ask the owner which one 'Professional Development' is meant to track (or split it into two cards), then for the CPD-approval path add a test following tests/integration/onboarding-pack.itest.js's pattern.

## Done means
The tracker card is clarified or split, and the chosen subsystem gets a passing integration test.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

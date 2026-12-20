/opal-critical

## Idea
(not yet written in the tracker)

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

## Where it lives today
`backend/profile-routes.js` (CPD + PD documents/credentials, shared with
"Employee Personal Page"), tested by
`backend/tests/integration/readonly-and-hardening.itest.js` among others —
see `STATUS.md`. This tracker card has no idea/why/who/what/outcome text;
only its next_action gives direction.

## Start here
This card's one concrete ask is: run
`DB_NAME=<yours>_test DB_PASSWORD=<yours> npx jest --config jest.integration.config.js
tests/integration/readonly-and-hardening.itest.js --runInBand` in a real,
non-root CI runner. Tonight's audit ran it in this sandbox (root) and the
D-6/D-7 case failed: `expect(fail.status).toBeGreaterThanOrEqual(500)`
received `201`. The leading theory (unconfirmed, carried over from the
2026-12-19 audit) is that `fs.chmodSync`-based failure simulation does
nothing against a root-owned process, so report back whether it also fails
in real CI — if it passes there, this was sandbox noise and the label
should revert; if it also fails there, `backend/profile-routes.js`'s
PD-document upload handler needs a real fix so a storage write failure
returns a 5xx and leaves no orphaned `pd_documents` row. Separately,
if this card is meant to cover the PD-approval UI rather than the hardening
check, use `/opal-critical` and add the RBAC regression test the "Employee
Personal Page" card's own next_action asks for (a test proving non-owner is
refused and owner is let through on `cpd/:id/approve`, `cpd/:id/reject`,
`credentials/:id/verify`) — this exercises the same code this card points at.

## Done means
`readonly-and-hardening.itest.js` passing (including D-6/D-7) in real
(non-root) CI, and/or the new RBAC test passing locally, reaching `proven`.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

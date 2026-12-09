/opal-fast-change

**Idea**: Professional Development

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

(No decisions recorded.)

## Where it lives today

Two separate, already-built subsystems both plausibly answer to this title:
the CPD-approval workflow inside My Profile (`backend/profile-routes.js`,
untested) and the PD events/catalogue inside Resource Hub R2
(`backend/resource-hub-r2-routes.js`, fully tested: 79/79 passing).

## Start here

This card needs a human decision before a coding session, not a coding
session itself: confirm with whoever wrote this idea whether it means the
My Profile CPD workflow, the Resource Hub PD catalogue, or both, and split
it into separate cards if it means both. Once split:
- My Profile CPD piece → same starter as the Employee Personal Page (My
  Profile Tab) card's START.md (write `backend/tests/profile-routes.test.js`).
- Resource Hub PD piece → already proven; no coding needed, only a
  tab-level browser/E2E check to close the gap, same as "Clinical
  resources".

## Done means

No single test applies until the card is split. Once split, each half's
"done" is its own.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb

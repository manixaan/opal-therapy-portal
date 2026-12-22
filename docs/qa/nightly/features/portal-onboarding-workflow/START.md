/opal-critical

This touches employee-sensitive data (tax/bank fields, signed documents) and
a currently-failing test, so treat it as CRITICAL even though most of the
work below is verification, not new code.

## Idea

Portal Onboarding Workflow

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

## Task notes — Stage 1 (Letter of Offer)

"This task builds the Letter of Offer feature for onboarding. We create one
master version that looks identical whether edited, previewed, or downloade..."
(tracker's own text is truncated in the snapshot at this point).

## Task notes — Stage 2

"This task finalises the onboarding documents and stores them in both
SharePoint and the portal, where they appear under the default categories
on th..." (tracker's own text is truncated in the snapshot at this point).

## Task notes — stage 3

(no explanation recorded)

## Where it lives today

`backend/onboarding-journey-routes.js` and the `onboarding-*-routes.js`
family, `backend/onboarding-contract-docx.js` (dynamic contract, already
reusing the Letter of Offer's own scalar builder), and the Onboarding tab in
`frontend/current/mockup_v3.html` (banner `ONBOARDING TAB`, line 4675).
Guarded by the delegated `onboarding.*` permission model. 702/703 unit tests
and 225/225 integration tests pass (see STATUS.md for the one failure).
SharePoint storage for finished onboarding documents does not exist anywhere
in `backend/`.

## Start here

Two independent pieces of work, pick either first:
1. **Stale checklist**: the Stage-1 tracker checklist ("editable preview",
   "preview/PDF/doc downloads look identical", "Send button") is marked
   undone, but the matching routes already exist and pass tests. Do a
   browser/supertest walkthrough of `/api/onboarding/journey/records/:id/offer/...`
   to confirm, then tell the tracker owner the checklist is stale rather than
   re-building it.
2. **Failing test**: `backend/tests/onboarding-document-reader.test.js` fails
   on a missing `@tesseract.js-data/eng` module — this needs `npm install`
   to resolve, which is outside this audit's and most day-to-day sessions'
   permitted scope; flag it to whoever manages the environment's setup
   script/dependency pinning rather than treating it as an onboarding-code
   defect.
3. **SharePoint (Stage 2, genuinely not started)**: the smallest first step
   is to look at how the Resource Hub already does its own SharePoint sync
   (`backend/tests/integration/resource-library-sharepoint.itest.js` names
   the pattern) and follow the same client/auth approach for onboarding
   documents.

## Done means

Either a passing supertest/integration test confirming the Stage-1
preview/PDF/doc/email routes behave as described (closing the stale
checklist, reaching `proven` for that slice), or a resolved
`onboarding-document-reader` dependency (reaching `needs-refinement` →
`proven` once `npm install` picks up `@tesseract.js-data/eng` in a session
that's allowed to run it), or a new integration test for SharePoint upload
(reaching `built-untested` → `proven` for that slice).

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

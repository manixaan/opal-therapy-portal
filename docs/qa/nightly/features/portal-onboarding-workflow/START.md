/opal-feature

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

## Where it lives today
`backend/onboarding-journey-routes.js` and the `onboarding-*-routes.js`
family, `backend/onboarding-contract-docx.js` (dynamic contract, already
reusing the Letter of Offer's own scalar-builder), and the Onboarding tab in
`frontend/current/mockup_v3.html` (banner `ONBOARDING TAB`, line 4675).
Guarded by the delegated `onboarding.*` permission model and covered by 8
integration test files — see `STATUS.md`. The one genuinely missing piece
is SharePoint storage for finished onboarding documents: no code for it
exists anywhere in `backend/`.

## Start here
The tracker's own Stage-1 checklist ("editable preview", "preview/PDF/doc
downloads look identical", "Send button") is marked undone but the matching
routes already exist in `backend/onboarding-journey-routes.js`
(`/offer/letter/preview.docx`, `/download`, `/download.pdf`,
`/offer/email/draft`, `/offer/mark-sent`) — the fastest win is to verify
those routes end-to-end (a browser or supertest walkthrough) and, if they
work, tell the tracker's human owner the checklist is stale rather than
re-building anything. The real open gap is SharePoint: start a new
`backend/onboarding-sharepoint.js` (or extend `onboarding-pack-db.js`)
following whatever SharePoint client pattern the Resource Hub already uses
for its own SharePoint sync (`backend/tests/integration/resource-library-sharepoint.itest.js`
names the pattern to copy), and wire it to the "finalise onboarding
documents" task.

## Done means
Either: a passing supertest/integration test proving the Stage-1
preview/PDF/doc/email routes behave as described (closing the stale
checklist), or a new integration test for SharePoint upload of a finished
onboarding document — either reaches `proven` for that slice. Note
separately: the weekly full unit run found `backend/tests/onboarding-document-reader.test.js`
failing on a missing `@tesseract.js-data/eng` dependency (environment
provisioning gap, not a code bug) — flag that to whoever manages the
environment's setup script rather than treating it as onboarding-workflow
work.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21

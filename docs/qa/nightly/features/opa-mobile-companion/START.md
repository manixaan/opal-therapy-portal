/opal-critical

## Idea
Opa Mobile Companion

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

## Task notes (verbatim, from the tracker)
### Case Noting
at the moment we have created a series of  little  icons in the mobile application which is now on the testing device noting the other one is the calendar  that someone can see in which case they can access events and quick look at which opens up the travel and with a click they can access and navigate via Google Maps to the next destination now  the case noting users artificial Intelligence where it follows a strict clinical pathway as its dealing with sensitive data. Currently the pilot project is built. But rigerous testing is required to understand the case noting summarisation capability and its organisation and linking to the portal once the user is finsihed with their case note. The case noting in the app is designed as a dictation tool. Please build to do lists based on this
---
there will be no  listing of what any sorts it'll just be testing so verifying the operation so no one will be doing any manual listing or writing down what's functional functional no note taking it's just testing

## Where it lives today
- Case Noting: backend/mobile-routes.js, backend/ai/ai-policy.js (feature key 'clinical_note_generation': classification CLINICAL, region australia, mandatory de-identification, human review via the CLINICAL_DOCUMENT output type), backend/tests/mobile-routes.test.js, backend/tests/case-note-routes.test.js, backend/tests/integration/mobile-crm.itest.js, mobile-event-edit.itest.js, mobile-move.itest.js
- Calendar View: backend/mobile-routes.js (GET /api/mobile/calendar?date=&range=day|week), backend/tests/mobile-calendar.test.js

## Start here
Open backend/mobile-routes.js and backend/ai/ai-policy.js's 'clinical_note_generation' entry side by side. There is no mobile-app client code in this repo, so the pilot's dictation screen cannot be verified here — confirm with the team where that client code actually lives before writing any test for it. For the backend side, add an integration test (copy the pattern in tests/integration/mobile-crm.itest.js) that posts a dictated note through the AI gateway and asserts the clinical pathway + audit entry it produces.

## Done means
A new integration test exercising the AI clinical pathway passes, and the evidence label reaches proven for the API side.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613

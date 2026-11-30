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

## Where it lives today
- Case Noting: backend/case-note-routes.js (/api/mobile/case-note-drafts, legacy alias /api/mobile/ai/case-note); backend/clinical-note-provider.js (the only caller of a model — requires ./ai/ai-gateway and ./ai/deidentify, never a vendor SDK); registered in backend/ai/ai-policy.js as clinical_note_generation (classification CLINICAL, output type CLINICAL_DOCUMENT, mayReceiveClinicalData true).
- Calendar View: backend/mobile-calendar.js, mobile-event-edit.js, mobile-notes-owing.js, wired into mobile-routes.js.

## Start here
- This is a device walkthrough, not a coding task — the API layer, AI governance boundary, and unit tests are already solid (217/217 passing tonight).
- On the physical test device, dictate a case note, check the AI summary is clinically sensible, and confirm it saves and links to the correct client/event.
- Separately walk the Calendar View: open an event, use the quick-look travel panel, and navigate via Google Maps to the next destination.
- Record pass/fail for each step — no written report needed beyond that, per the tracker's own task notes.

## Done means
The Case Noting checklist (dictate, check AI summary, confirm save) and the Calendar View walked on the physical test device, pass/fail recorded, reaching evidence label proven.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613

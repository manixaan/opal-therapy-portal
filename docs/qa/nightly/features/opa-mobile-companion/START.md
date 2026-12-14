/opal-feature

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

(none recorded)

## Where it lives today

The backend is built and tested: `backend/mobile-routes.js` (calendar,
today, travel, voice-notes) and `backend/case-note-routes.js` (AI
case-note drafting via `backend/clinical-note-provider.js`, through the
AI gateway). What this folder cannot locate, because it lives in a
separate codebase, is the mobile app's own on-device screens.

## Start here

This card's own task, "Case Noting", already names the real next step:
pick up the test device, confirm the pilot still dictates, generates a
draft against the clinical pathway, and saves back through
`POST /api/mobile/case-note-drafts/generate`, then log the result as a
dated row in `docs/qa/BROWSER_QA_RESULTS.md` (there is currently none for
Opa Mobile at all). Do the same for the "Calendar View" task against
`GET /api/mobile/calendar` and `GET /api/mobile/today`. No backend code
changes are expected here unless the walkthrough finds a real defect — if
it does, re-run this as `/opal-critical` instead (clinical AI output),
fix in `clinical-note-provider.js` / `case-note-routes.js`, and re-run
`backend/tests/case-note-routes.test.js` plus the `case-note-*.itest.js`
files before redoing the device walkthrough.

## Done means

A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or an E2E spec if the pilot
moves to something scriptable) confirming the on-device case-noting and
calendar flows work end to end. Once that exists, this card reaches
`proven` — the backend side already is.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613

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

(none recorded)

## Where it lives today

The backend API only: `backend/mobile-routes.js`, `case-note-routes.js`,
`opa-routes.js`, `clinical-note-provider.js` (AI via the single gateway).
275 passing unit tests, 55 passing integration tests. The mobile app's own
screens are not in this repository — find where that source lives before
any UI work.

## Start here

First find the Opa Mobile Companion app's own source (a separate repo or
project, since it isn't here). Then, on the test device, walk through case
noting end to end — dictate, review the names check, generate the AI
draft, save — and the Calendar View with travel navigation. Log the result
in `docs/qa/BROWSER_QA_RESULTS.md`, the same pattern used for the other
browser-QA entries in this audit.

## Done means

A browser/device QA entry or an E2E/app-level test exercising case noting
and calendar view moves this from `tab-unproven` to `proven`; the backend
side already passes (`backend/tests/case-note-routes.test.js`,
`backend/tests/integration/case-note-workspace.itest.js`).

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613

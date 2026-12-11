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
`backend/mobile-routes.js`, `backend/mobile-calendar.js`, `backend/case-note-routes.js`, and `backend/clinical-note-provider.js` are fully built and tested. The on-device app itself — the actual screens, dictation capture, and Maps navigation hand-off — is not in this repository.

## Start here
On the test device, open the case-noting icon and walk a real dictation through to a saved draft. Compare what you see against `backend/case-note-routes.js`'s `POST /api/mobile/case-note-drafts/generate` contract and `backend/clinical-note-provider.js`'s transmission rules (only transcript + session date/service label ever leave the server). Use `tests/integration/case-note-client-link.itest.js` as the reference for what a correctly-linked draft looks like. Log the walkthrough result as a new entry in `docs/qa/BROWSER_QA_RESULTS.md` — there is none for "mobile" today.

## Done means
A dated entry in `docs/qa/BROWSER_QA_RESULTS.md` describing the on-device walkthrough (dictation → AI summary → saved draft), moving this toward `proven` for the parts a browser/device check can cover. The backend API itself already passes `tests/case-note-routes.test.js` and `tests/integration/case-note-workspace.itest.js`.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613

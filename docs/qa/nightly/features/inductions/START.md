/opal-critical

## Idea
Inductions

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

## Task notes (verbatim from tracker)

**Induction Playground:** induction playground exists in the owners portal and it is meant to be a very user-friendly way to create engaging interactive inductions that allow a user to be fully inducted in verse in the companies philosophy in the companies operational procedures how to create those inductions should be of utmost Simplicity similar to how an iOS or mobile kind of phone as software is very intuitive a lot of the skeleton is already built but further refinement in terms of usability and engagement in terms of creating these inductions and having someone be able to visually edit and make more engaging it should be quite user-friendly and very very easy to use the interactive capability of each induction should allow the use it to be able to make an induction as engaging as possible and photos or add directions or add little quiz steps so hold points and so forth it all be fairly straightforward to create a very complex induction with a few very few steps it can also have an AI integrator that will help when it comes to creating these inductions so I want AI to be very much integrated in these part of the portal
---
for the AI helper in this program there will be a requirement to access an API from that AI whether it's anthropic or open AI but that should be a key step to integrate that AI and alter to be very careful that it only interacts with this part of the program as the rest has clinical sensitive data

**Portal Inductions / Splose Inductions:** (no notes recorded for these two sub-tasks)

## Where it lives today
`backend/learning-routes.js`, `backend/induction-assistant-routes.js` (AI, owner-only, through `backend/ai/ai-gateway.js`), `backend/tutorial-routes.js`, `backend/walkthrough-routes.js`, `backend/induction-packs/*.json`, `frontend/current/induction*.js/.css`. 251 unit + 51 integration tests pass tonight; `e2e/tests/tutorials.spec.js` exists and is detailed but has never run (skips without staging credentials).

## Start here
The build is solid and guarded; the only real gap is proof that it works in a browser. Wire `e2e/tests/tutorials.spec.js` into a real run at least once: either give it `E2E_OWNER_EMAIL`/`E2E_THERAPIST_EMAIL` against a staging environment and run `npm run test:e2e:local` (RELEASE-level, not a dev-session task), or do a manual walkthrough of the induction player and log it in `docs/qa/BROWSER_QA_RESULTS.md`, following the pattern of its existing "G — Resource Hub" row. Either one is enough to move this to `proven`.

## Done means
`tutorials.spec.js` actually executes (not skipped) and passes, or a dated `docs/qa/BROWSER_QA_RESULTS.md` row exists for the induction player.

Tracker: 21c90e45-6bc2-4bb9-9022-520338c00eb8

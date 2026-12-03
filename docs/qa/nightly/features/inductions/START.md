/opal-feature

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
(not yet written in the tracker)

## Task notes (verbatim, from the tracker)
### Induction Playground
induction playground exists in the owners portal and it is meant to be a very user-friendly way to create engaging interactive inductions that allow a user to be fully inducted in verse in the companies philosophy in the companies operational procedures how to create those inductions should be of utmost Simplicity similar to how an iOS or mobile kind of phone as software is very intuitive a lot of the skeleton is already built but further refinement in terms of usability and  engagement in terms of creating these inductions and having someone be able to visually edit and make more engaging it should be quite user-friendly and very very easy to use the interactive capability of each induction should allow the use it to be able to make an induction as engaging as possible and photos or add directions or add little quiz steps so hold points and so forth it all be fairly straightforward to create a very complex induction with a few very few steps  it can also have an AI integrator that will help when it comes to creating these inductions so I want AI to be very much integrated in these part of the portal
---
for the AI helper in this program there will be a requirement to access an API from that AI whether it's anthropic or open AI but that should be a key step to integrate that AI and alter to be very careful that it only interacts with this part of the program as the rest has clinical sensitive data

## Where it lives today
- Induction Playground: backend/learning-routes.js, backend/induction-assistant-routes.js, frontend/current/induction.js, induction-assistant.js, induction-modules.js
- Portal Inductions: Same files as Induction Playground
- Splose Inductions: frontend/current/induction-modules.js (catalogue includes a 9-lesson group:'splose' set, e.g. 'Splose at Opal: The Big Picture'), e2e/tests/tutorials.spec.js (asserts #ind-dash-h-splose and the card title render)

## Start here
Code, tests and an E2E spec already exist for all three induction tasks, including the Splose induction group — the remaining work is simply to mark the three tracker tasks done (or say what's still missing) rather than to write new code. Walk the learner dashboard in e2e/tests/tutorials.spec.js's own flow to confirm the Splose group renders as expected before closing out 'Splose Inductions'.

## Done means
The three tracker tasks move off todo, with the Splose Inductions note corrected to reflect the existing content.

Tracker: 21c90e45-6bc2-4bb9-9022-520338c00eb8

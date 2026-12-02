/opal-critical

**Idea:** Inductions

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

**Decisions:** (not yet written in the tracker)

**Task — Induction Playground:** "Induction playground exists in the owner's
portal and it is meant to be a very user-friendly way to create engaging
interactive inductions that allow a user to be fully inducted in the
company's philosophy and operational procedures. Should be of utmost
simplicity, similar to an iOS/mobile app. A lot of the skeleton is already
built but further refinement in terms of usability and engagement is needed
— being able to visually edit and make more engaging inductions, add photos,
directions, quiz steps, hold points. It can also have an AI integrator that
will help when creating these inductions — AI should be very much integrated.
For the AI helper there will be a requirement to access an API from
Anthropic or OpenAI, and it should be very careful that it only interacts
with this part of the program as the rest has clinical sensitive data."

**Task — Portal Inductions:** (no notes recorded)

**Task — Splose Inductions:** (no notes recorded)

## Where it lives today

- Owner builder + AI co-author: `backend/learning-routes.js`,
  `backend/learning-content.js`, `backend/induction-assistant-routes.js`,
  `frontend/current/resourcehub.js` (`RH2.laEdit`), `frontend/current/induction-assistant.js`,
  AI policy entry `induction_assistant` in `backend/ai/ai-policy.js`.
- Learner-facing player: `backend/tutorial-routes.js`,
  `backend/walkthrough-routes.js`, `frontend/current/induction.js`,
  `frontend/current/induction-modules.js`.
- Splose Inductions: nothing.

## Start here

The skeleton (workflow CRUD, quiz items, AI assistant with tool calls) is
solid and tested — this is refinement, not a rebuild. Open
`backend/learning-content.js`'s `ITEM_TYPES` and add the new item shapes
(`photo`, `hold_point`, or fold "directions" into `content` with a media
field) the same way `quiz`/`task` were added, then extend `laEdit`'s editor
in `frontend/current/resourcehub.js` to render them. For the visual/engaging
redesign, treat it as a frontend-only task against the existing API — copy
the pattern of an existing visually-rich Resource Hub screen rather than the
current form editor. Leave Splose Inductions for a separate, scoped task
once the tracker says what it should actually do.

## Done means

A unit test in `backend/tests/learning-content.test.js` proving the new
item type(s) validate and round-trip, plus the existing
`induction-assistant.test.js` still green, moves the Induction Playground
sub-task to `proven`.

Tracker: 21c90e45-6bc2-4bb9-9022-520338c00eb8

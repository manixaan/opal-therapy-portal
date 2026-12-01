/opal-feature

**Idea:** Inductions
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

**From the "Induction Playground" task's own notes (verbatim):**
> induction playground exists in the owners portal and it is meant to be a very
> user-friendly way to create engaging interactive inductions that allow a user to be
> fully inducted in[...] the compan[y]

**"Portal Inductions" and "Splose Inductions" tasks:** no notes recorded yet.

## Where it lives today
`backend/induction-assistant-routes.js` (AI drafting, owner-only, gateway-correct),
`backend/onboarding-induction.js`, `backend/induction-packs/*.json`,
`backend/learning-routes.js`, `frontend/current/induction.js`/`induction-modules.js`.

## Start here
The AI drafting assistant and the learner-side delivery are built and tested — don't
rebuild them. Open `backend/induction-assistant-routes.js` and the owner-side UI it
serves to see what "playground" already means today, then compare against what the
notes describe (drag-and-drop, photo/hold content) to find the real gap before writing
any code. Add notes to "Portal Inductions" and "Splose Inductions" tasks — they're
currently empty, so there's nothing yet to build against.

## Done means
The owner can describe what's still missing from the "playground" experience (recorded
as a tracker Decision), and `backend/tests/induction-assistant.test.js` plus
`backend/tests/integration/induction-assistant.itest.js` keep passing for whatever is built.

Tracker: 21c90e45-6bc2-4bb9-9022-520338c00eb8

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
(not yet written in the tracker)

## Where it lives today
- Learner side: backend/learning-routes.js (requireAuth; requireRole('owner') for admin routes), learning-content.js, onboarding-induction.js, induction-packs/*.json; frontend induction.js, induction-modules.js.
- Owner-side AI assistant: backend/induction-assistant-routes.js (router.use('/api/learning/assistant', requireAuth, requireRole('owner'))), goes through backend/ai/ai-gateway.js — the correct, only-permitted path. Real agentic tool-calling against learning_workflows, not a stub. frontend/current/induction-assistant.js is its UI.
- Walkthrough system: walkthrough-content.js, walkthrough-catalogue.js, walkthrough-anchors.js.

## Start here
- Open backend/walkthrough-content.js and backend/induction-assistant-routes.js to see the existing step model (currently only "quiz" exists) and how the AI assistant already edits a learning_workflow.
- Add one new step type — photo — following the same shape as the quiz step, in both the backend content model and frontend/current/induction-modules.js.
- Add a unit test for it alongside induction-packs.test.js, and extend induction-assistant.test.js if the AI assistant should be able to add a photo step too.
- Do not build hold-point or the full drag-and-drop builder yet — one step type end to end is the smallest concrete slice.

## Done means
One new step type (start with photo) built end to end in the builder with a passing test, reaching evidence label proven for that increment.

Tracker: 21c90e45-6bc2-4bb9-9022-520338c00eb8

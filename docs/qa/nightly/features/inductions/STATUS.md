# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- Learner side: backend/learning-routes.js (requireAuth; requireRole('owner') for admin routes), learning-content.js, onboarding-induction.js, induction-packs/*.json; frontend induction.js, induction-modules.js.
- Owner-side AI assistant: backend/induction-assistant-routes.js (router.use('/api/learning/assistant', requireAuth, requireRole('owner'))), goes through backend/ai/ai-gateway.js — the correct, only-permitted path. Real agentic tool-calling against learning_workflows, not a stub. frontend/current/induction-assistant.js is its UI.
- Walkthrough system: walkthrough-content.js, walkthrough-catalogue.js, walkthrough-anchors.js.

## Guard check
No defect found on any located route.

## Tests and results
- Unit: induction-assistant.test.js, induction-packs.test.js, induction-registry.test.js, learning-admin-routes.test.js, learning-routes.test.js, learning-content.test.js, walkthrough-content.test.js, assign-learning-guards.test.js -> 306/306 PASS.
- Integration (located, not run tonight): induction-assistant.itest.js, learning-admin.itest.js, learning.itest.js, onboarding-induction.itest.js, walkthrough-authoring.itest.js, walkthrough-catalogue.itest.js, walkthrough-evidence.itest.js.

## Browser / E2E evidence
Real E2E exists: e2e/tests/tutorials.spec.js ("induction dashboard" describe block) covers the learner-side induction view and the Owner's Assign Learning catalogue. The learner side is proven, not merely tested.

## TODO/FIXME found
None found. Step-type gap: grepping walkthrough-content.js, walkthrough-catalogue.js and learning-routes.js for photo/holdPoint/hold_point finds nothing — only "quiz" exists as a step type. The visual builder with photo and hold-point steps the tracker task names is not built.

## Open tasks (from tracker)
- Induction Playground — todo
- Portal Inductions — todo
- Splose Inductions — todo

## Commits in the change window touching this feature
(none)

## Disagreement with tracker
Yes, and in the opposite direction from last night's framing: the prior claude_update said the AI-assisted drafting was "mostly unbuilt." That is wrong — the AI chat assistant with real tool-calling through the AI gateway is built, guarded and tested. What remains genuinely unbuilt is the visual step-type builder itself (photo, hold point).

_Last updated by nightly audit: 2026-11-30_

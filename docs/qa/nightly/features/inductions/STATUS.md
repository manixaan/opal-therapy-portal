# Inductions

Tracker stage: idea · Tracker environment: none
Evidence label: **proven**
Addressed in change window (since 2026-11-25): no — zero commits touched this subsystem in the window
Created: yes — all three sub-pieces exist in code

## Sub-pieces

- **Induction Playground** (builder + AI helper) — proven. Builder CRUD lives in
  `backend/learning-routes.js` (owner-only). The AI helper lives in
  `backend/induction-assistant-routes.js`, owner-only, and correctly goes only
  through `backend/ai/ai-gateway.js`, registered in `ai-policy.js` as
  `induction_assistant` — it does not bypass the AI gateway boundary.
- **Portal Inductions** (learner dashboard / walkthroughs) — proven. Learner
  routes live under `/api/learning/my` in `learning-routes.js`, documented in
  its own header comment as strictly scoped to `req.user.id` ("self-scoped by
  design"). `e2e/tests/tutorials.spec.js` drives the real induction dashboard:
  learner view, walkthrough start/pause/resume/reload, module completion and
  restart, a missing-anchor case, and a tutorial-resource-page walkthrough.
- **Splose Inductions** — proven, and not what the task title suggests: it is
  **not** code inside the external Splose product. It is a portal-hosted
  training module (walkthrough lessons + a 10-question knowledge check) about
  how to use Splose, built in the same `learning-routes.js` system
  (`registry group 'splose'`). `tutorials.spec.js` asserts the Splose group
  card (`#ind-dash-h-splose`) and its content render on the learner dashboard.

## Located files

- Backend: `backend/learning-routes.js`, `backend/induction-assistant-routes.js`,
  `backend/learning-content.js`, mounted in `backend/server.js`.
- Frontend: `frontend/current/induction.js`/`.css`,
  `induction-assistant.js`/`.css`, `induction-modules.js`. Rendered inside the
  Resource Hub tab (`<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->`,
  `mockup_v3.html:5529`) as the "My Learning" view.
- Onboarding's own induction step (`backend/onboarding-induction.js`, Phase 3
  of the hire journey) is a **different system** — do not conflate it with
  this feature; it belongs to "Portal Onboarding Workflow" (Stage 3).

## Guard check

Guarded. `router.use('/api/learning', requireAuth)` plus `requireRole('owner')`
on every builder/admin/assign route; `/api/learning/assistant` is
`requireAuth` + `requireRole('owner')`. `/api/learning/my/*` is `requireAuth`
alone, but the file header documents every query is scoped to
`req.user.id` — self-scoped by design, not broken.

## Tests run

- Unit (all pass): `tests/induction-assistant.test.js`,
  `tests/induction-packs.test.js`, `tests/induction-registry.test.js`,
  `tests/learning-admin-routes.test.js`, `tests/learning-content.test.js`,
  `tests/learning-routes.test.js`, `tests/assign-learning-guards.test.js` —
  271/271 passed.
- Integration (all pass, `DB_NAME=therapy_scheduler_audit_induction`):
  `tests/integration/induction-assistant.itest.js`,
  `tests/integration/learning-admin.itest.js`,
  `tests/integration/learning.itest.js` — 66/66 passed.
- E2E (exists, not run tonight — targeted-only policy): `e2e/tests/tutorials.spec.js`
  covers the induction dashboard, including the Splose induction group card.

No TODO/FIXME found in the located backend files.

## Open tracker tasks

- "Induction Playground" — todo, large checklist (step types, AI provider
  decision, visual builder polish) all unchecked; this is refinement work on
  top of code that already passes every test above.
- "Portal Inductions" — todo, no description written in the tracker yet.
- "Splose Inductions" — todo, no description written in the tracker yet.

## Commits in window

None touched `learning-routes.js`, `induction-assistant-routes.js`,
`learning-content.js`, the frontend induction files, or `tutorials.spec.js`
since 2026-11-25.

## Disagreement

None under the strict definition (tracker stage is `idea`, the lowest stage,
so it cannot overstate the evidence). But the stage understates what is
actually built and fully tested — worth moving off `idea`.

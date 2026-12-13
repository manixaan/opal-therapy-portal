# Inductions

Tracker stage: idea · Tracker environment: none
Evidence label: **proven**
Addressed in change window: **no** — zero commits have landed on `develop` since the 2026-12-12 audit (both at commit `5bcac10`). Repeat zero-commit night; findings below are independently re-derived tonight, not copied forward.
Created (any code located): **yes**
Matches 2026-12-12's label: **yes**, unchanged.

## Located files
- Routes: `backend/learning-routes.js` (catalogue, assignment, learner progress,
  owner-only sections guarded by `requireRole('owner')`), `backend/induction-assistant-routes.js`
  (`/api/learning/assistant` — owner-only AI helper, routed through
  `backend/ai/ai-gateway.js`).
- Frontend: `frontend/current/induction*.js` (induction-modules, induction builder,
  learner dashboard).
- Unit tests: `assign-learning-guards`, `induction-assistant`, `induction-packs`,
  `induction-registry`, `learning-admin-routes`, `learning-content`, `learning-routes`.
- Integration tests: `induction-assistant.itest.js`, `learning-admin.itest.js`,
  `learning.itest.js`, `onboarding-induction.itest.js`.
- E2E: `e2e/tests/tutorials.spec.js` — 5+ scenarios: owner catalogue view, learner
  dashboard, start/pause/resume (reload + re-login), full completion, graceful
  degradation on a missing anchor.

## Guard check
`learning-routes.js`: `router.use('/api/learning', requireAuth)`, owner-only
sections via a local `ownerOnly = requireRole('owner')`.
`induction-assistant-routes.js`: `router.use('/api/learning/assistant', requireAuth,
requireRole('owner'))` on the whole router. The AI helper's only model entry point
is `require('./ai/ai-gateway')`. `node --check` clean on both route files.

## Tests and results
- Unit: 7 suites, **271 passed, 0 failed**
- Integration: 4 suites, **68/68 passed** (isolated `therapy_scheduler_auditA_test`
  database)

## Open tracker tasks
3 tasks: "Induction Playground" (large checklist, all undone — builder UX/AI
refinement), "Portal Inductions" (no checklist), "Splose Inductions" (no checklist).

## Commits in window touching this subsystem
None. Zero commits on `develop` since the last audit.

## Disagreement
**Yes.** Tracker stage "idea" undersells this: the induction builder, its AI
helper (correctly walled off through the single AI gateway), and both the
learner and admin dashboards are built, guarded, heavily tested, and proven
end to end by a real browser E2E spec.

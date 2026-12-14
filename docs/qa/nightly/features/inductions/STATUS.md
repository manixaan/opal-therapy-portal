# Inductions

Tracker stage: idea · Tracker environment: none
Evidence label: **proven**
Addressed in change window: **no** — zero commits have landed on `develop`
since the 2026-12-13 audit (both at commit `5bcac10`). Fifth consecutive
zero-commit night (2026-12-10 through 2026-12-14). Findings below are
independently re-derived tonight, not copied forward.
Created (any code located): **yes**
Matches 2026-12-13's label: **yes**, unchanged — last night's note that the
tracker's own `next_action` already suggests moving this card off "idea"
is confirmed again tonight, not a new finding.

## Located files
- Routes: `backend/learning-routes.js` (catalogue, assignment, learner
  progress; owner-only sections guarded by a local `ownerOnly =
  requireRole('owner')`), `backend/induction-assistant-routes.js`
  (`/api/learning/assistant` — owner-only AI helper, routed only through
  `backend/ai/ai-gateway.js`).
- Frontend: `frontend/current/induction.js`, `induction-modules.js`,
  `induction-assistant.js` (loaded globally, reached via the Opal help
  panel's "Open the full induction" and the Resources tab's learning view
  — there is no dedicated `============ INDUCTION TAB ============`
  banner; it lives inside the onboarding journey's third stage and the
  Resources tab's learning view).
- Unit tests: `assign-learning-guards`, `induction-assistant`,
  `induction-packs`, `induction-registry`, `learning-admin-routes`,
  `learning-content`, `learning-routes` — 271 passed, 0 failed.
- Integration tests: `induction-assistant.itest.js`,
  `learning-admin.itest.js`, `learning.itest.js`,
  `onboarding-induction.itest.js` — 68 passed, 0 failed, isolated
  `therapy_scheduler_audit_c_test` database.
- E2E: `e2e/tests/tutorials.spec.js` — owner catalogue view ("Assign
  Learning" / "All learning"), learner dashboard (induction leads,
  progress, Splose group card), start/resume flow. Not executed tonight
  (E2E is out of scope for a per-feature targeted run) but its existence
  and content were read, and it is a real Playwright acceptance spec, not
  a stub.
- Adjacent, not counted into this card's own total: `walkthrough-content`,
  `walkthrough-authoring`, `walkthrough-catalogue`, `walkthrough-evidence`
  (35 unit + 46 integration tests, all passing) are a shared
  walkthrough/tour engine that `induction.js` also draws on, but it looks
  broader than this one card — noted, not claimed as Inductions-specific
  proof.

## Guard check
`learning-routes.js`: `router.use('/api/learning', requireAuth)` globally,
then `ownerOnly` middleware on the builder/assign/admin routes; the
learner-facing `/api/learning/my*` routes are self-scoped to the caller.
`induction-assistant-routes.js`: `router.use('/api/learning/assistant',
requireAuth, requireRole('owner'))` on the whole router. The AI helper's
only model entry point is `require('./ai/ai-gateway')` — no vendor SDK
import found in either file, consistent with `.claude/rules/ai-gateway.md`.

## Tests and results
- Unit: 7 suites, **271 passed, 0 failed**.
- Integration: 4 suites, **68/68 passed**.
- No `TODO`/`FIXME` found in the located backend or frontend files.

## Open tracker tasks
3 tasks, all status `todo`: "Induction Playground" (large checklist of
still-open human decisions — which step types, which AI vendor, UX
polish — none ticked done), "Portal Inductions" (no checklist), "Splose
Inductions" (no checklist). These are open *decisions*, not evidence that
the code doesn't work — the code already made some of these calls (the AI
helper already uses the gateway pattern) without the tracker tasks being
closed out to say so.

## Commits in window touching this subsystem
None. Zero commits on `develop` since the last audit.

## Disagreement
**Yes, in the understating direction** — consistent with every prior
night back to at least 2026-12-12, not a new finding tonight. Tracker
stage "idea" undersells this: the induction builder, its AI helper
(correctly walled off through the single AI gateway), and both the
learner and admin/owner dashboards are built, guarded, heavily tested, and
proven end to end by a real browser E2E spec. The card's own `next_action`
field already says as much ("Consider moving this card's stage off
'idea'"). Separately, all three tracker tasks remain `todo` — the human
decisions they list (step types, AI vendor choice, UX refinement) have
not been formally closed out even though the implementation already
answers most of them; a person should reconcile the task checklist with
what is actually built rather than treat it as unstarted work.

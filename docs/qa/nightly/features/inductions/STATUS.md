# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any located code): yes
- Addressed since the last audit (2026-12-27): no — zero commits touch this subsystem since 2026-12-17

## Located files

- `backend/learning-routes.js` — owner-only workflow CRUD/assign; self-scoped `/api/learning/my/*` for employees (header documents the `user_id = req.user.id` scoping). Also carries the "Portal Inductions" vs "Splose Inductions" split (registry `group` filter, not separate route files).
- `backend/induction-assistant-routes.js` — AI helper, owner-only (`requireAuth, requireRole('owner')`), routes correctly through `backend/ai/ai-gateway.js` (no direct vendor SDK import — AI boundary intact).
- `backend/tutorial-routes.js`, `backend/walkthrough-routes.js`, `backend/walkthrough-content.js`, `backend/walkthrough-catalogue.js` — guarded (`requireAuth`; employee routes self-scoped by design).
- `backend/learning-content.js`, `backend/induction-packs/*.json`, `backend/scripts/import-induction-packs.js` — content/registry and the pack importer (hosted content refresh on deploy).
- Frontend: `frontend/current/induction.js`, `induction-modules.js`, `induction-assistant.js`, `induction.css`, `induction-assistant.css`. Mounted into the Resource Hub (R2), not a standalone `TAB` banner in `mockup_v3.html`. `node scripts/check-asset-pins.js` clean.

## Guard check

Pass. Admin/owner-only induction authoring and the AI assistant are `requireAuth` + `requireRole('owner')`; per-user tutorial/walkthrough progress (`/api/learning/my/*`, `/api/tutorials/*`) is self-scoped by design, documented in each file's header. No unguarded endpoint found. `node --check` clean on all route files.

## Tests and results (re-run fresh tonight)

| File | Kind | Result |
|---|---|---|
| tests/induction-registry.test.js | unit | pass |
| tests/assign-learning-guards.test.js | unit | pass |
| tests/learning-admin-routes.test.js | unit | pass |
| tests/learning-content.test.js | unit | pass |
| tests/learning-routes.test.js | unit | pass |
| tests/walkthrough-content.test.js | unit | pass |
| tests/ai-gateway-boundary.test.js, tests/ai-single-gateway-guards.test.js | unit | pass (AI boundary re-confirmed; no direct vendor-SDK import) |
| tests/integration/learning-admin.itest.js | integration | pass |
| tests/integration/tutorial-progress.itest.js | integration | pass |

6 unit files / 251 tests pass. Both integration files run directly tonight (not folded into any full-suite claim — no full suite ran, correctly, since today is not Sunday): **2 suites / 51 tests passed.**

`e2e/tests/tutorials.spec.js` exists (owner + learner walkthrough lifecycle, pause/resume/reload, restart, degrade-gracefully) and genuinely covers the player in detail, but every test calls `test.skip` without `E2E_OWNER_EMAIL`/`E2E_THERAPIST_EMAIL` credentials, which this sandbox correctly does not have (it must never reach staging). The spec's *existence and design* are real; it has never actually executed. No entry for induction/tutorial/walkthrough exists in `docs/qa/BROWSER_QA_RESULTS.md`.

## Open tracker tasks

- Induction Playground — todo (an explicit future-enhancement wishlist: richer step types, AI authoring help — not evidence of a current defect)
- Portal Inductions — todo (empty placeholder)
- Splose Inductions — todo (empty placeholder)

## Commits since 2026-12-17 (none since the last audit on 2026-12-27)

None touch `learning-routes.js`, `induction-assistant-routes.js`, `tutorial-routes.js`, `walkthrough-routes.js` or the frontend induction files. (28 commits between 2 and 17 December did touch induction-pack content/registry/frontend, but all predate — and were already covered by — every audit since 2026-12-17.)

## Disagreement with tracker

None against the tracker's own `idea` stage. Separate classification note: this audit calls this `tab-unproven`, not `proven`. The code, guard and automated-test evidence is as strong as any feature in this tracker, but the `proven` rule's tab clause asks for "a browser or E2E test [that] covers the tab" — `tutorials.spec.js` is a real, detailed spec, but every test in it is skipped, never executed, so nothing has actually been *observed* to cover the tab rendering or completing in a browser. Calling a skipped spec "passing" (as at least one earlier version of this file tonight did, copying phrasing from the prior-night baseline) overstates what was verified. This is a deliberate, more conservative read than some prior nights' "proven" call for this feature; nothing about the code has regressed — only the standard of evidence applied here is stricter.

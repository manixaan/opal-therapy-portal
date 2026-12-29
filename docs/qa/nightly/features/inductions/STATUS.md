# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any located code): yes
- Addressed since the last audit (2026-12-28): no — zero commits touch this subsystem since 2026-12-17

## Located files

- `backend/learning-routes.js` — owner-only workflow CRUD/assign; self-scoped `/api/learning/my/*` for employees. Also carries the "Portal Inductions" vs "Splose Inductions" split (registry `group` filter, not separate route files).
- `backend/induction-assistant-routes.js` — AI helper, owner-only (`requireAuth, requireRole('owner')`), routes through `backend/ai/ai-gateway.js` (AI boundary intact, re-confirmed tonight).
- `backend/tutorial-routes.js`, `backend/walkthrough-routes.js`, `backend/walkthrough-content.js`, `backend/walkthrough-catalogue.js` — guarded.
- `backend/learning-content.js`, `backend/induction-packs/*.json`, `backend/scripts/import-induction-packs.js` — content/registry and pack importer.
- Frontend: `frontend/current/induction.js`, `induction-modules.js`, `induction-assistant.js`, `induction.css`, `induction-assistant.css`. Mounted into the Resource Hub (R2). `node scripts/check-asset-pins.js` clean.

## Guard check

Pass. Admin/owner-only induction authoring and the AI assistant are `requireAuth` + `requireRole('owner')`; per-user tutorial/walkthrough progress is self-scoped by design. No unguarded endpoint found. `node --check` clean on all route files.

## Tests and results (re-run fresh tonight, 2026-12-29)

| File | Kind | Result |
|---|---|---|
| tests/induction-registry.test.js | unit | pass |
| tests/assign-learning-guards.test.js | unit | pass |
| tests/learning-admin-routes.test.js | unit | pass |
| tests/learning-content.test.js | unit | pass |
| tests/learning-routes.test.js | unit | pass |
| tests/walkthrough-content.test.js | unit | pass |
| tests/integration/learning-admin.itest.js | integration | pass |
| tests/integration/tutorial-progress.itest.js | integration | pass |

Induction-specific unit tests: 6 suites / 251 tests pass (isolated this figure tonight by running the 6 files alone, then separately confirming `tests/ai-gateway-boundary.test.js` + `tests/ai-single-gateway-guards.test.js` add 30 more — 281 together — so the AI-boundary check is reported here as a separate, shared re-confirmation, not folded into the 251). Integration: 2 suites / 51 tests passed (part of tonight's combined 25-suite/352-test batch).

`e2e/tests/tutorials.spec.js` exists (owner + learner walkthrough lifecycle, pause/resume/reload, restart, degrade-gracefully) and genuinely covers the player in detail, but every test calls `test.skip` without `E2E_OWNER_EMAIL`/`E2E_THERAPIST_EMAIL` credentials — re-confirmed tonight by grep. The spec's existence and design are real; it has never actually executed. No entry for induction/tutorial/walkthrough exists in `docs/qa/BROWSER_QA_RESULTS.md`.

## Open tracker tasks

- Induction Playground — todo (future-enhancement wishlist, not evidence of a current defect)
- Portal Inductions — todo (empty placeholder)
- Splose Inductions — todo (empty placeholder)

## Commits since 2026-12-17 (none since the last audit on 2026-12-28)

None touch `learning-routes.js`, `induction-assistant-routes.js`, `tutorial-routes.js`, `walkthrough-routes.js` or the frontend induction files.

## Disagreement with tracker

None against the tracker's own `idea` stage. The code, guard and automated-test evidence is as strong as any feature in this tracker, but the `proven` rule's tab clause asks for a browser or E2E test that actually covers the tab — `tutorials.spec.js` is real and detailed, but every test in it is skipped, never executed, so nothing has actually been observed to cover the tab rendering or completing in a browser. This keeps the classification at `tab-unproven`, consistent with every audit since 2026-12-28.

# Inductions

Tracker stage: idea · Tracker environment: none
Evidence label: **proven**
Addressed since the last real audit (2026-12-24): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17 (the heavy churn below all landed on or before 2026-12-17 and was already covered by prior audits)
Created (any located code at all): yes

## Located files
- `backend/learning-routes.js` — module catalogue, assignment engine (`requireAuth`; admin writes `requireRole('owner')`)
- `backend/induction-assistant-routes.js` — AI co-author (`requireAuth, requireRole('owner')`)
- `backend/tutorial-routes.js` — per-user walkthrough progress (self-scoped by design, documented)
- `backend/walkthrough-routes.js`, `backend/walkthrough-content.js`, `backend/walkthrough-catalogue.js`
- `backend/induction-packs/*.json` + `backend/scripts/import-induction-packs.js` (hosted content refresh on deploy)
- `frontend/current/induction.js/.css`, `induction-modules.js`, `induction-assistant.js/.css` — asset pins verified clean (`node scripts/check-asset-pins.js`)
- E2E: `e2e/tests/tutorials.spec.js` exists and genuinely covers the player (dashboard rendering, full walkthrough lifecycle, quiz completion, restart, missing-anchor degrade, deep-link).

## Guard check
Pass. Admin/owner-only induction authoring and the AI assistant are `requireAuth` + `requireRole('owner')`. Per-user tutorial progress is self-scoped by design.

## Tests and results (re-run fresh tonight)
- `npx jest tests/induction-registry.test.js tests/assign-learning-guards.test.js tests/learning-admin-routes.test.js tests/learning-content.test.js tests/learning-routes.test.js tests/walkthrough-content.test.js` → **6 suites, 251 passed**
- `npx jest --config jest.integration.config.js tests/integration/learning-admin.itest.js --runInBand` → **32/32 passed**
- `npx jest --config jest.integration.config.js tests/integration/tutorial-progress.itest.js --runInBand` → **19/19 passed**
- AI-gateway boundary re-confirmed (`ai-gateway-boundary.test.js`/`ai-single-gateway-guards.test.js`): no direct vendor-SDK import.
- `e2e/tests/tutorials.spec.js` confirmed present again; **still not executed** tonight (E2E is RELEASE-only per policy; it is also not wired into `.github/workflows/ci.yml`).

## Open tracker tasks
- Induction Playground — todo (an explicit future-enhancement wishlist: richer step types, AI authoring help — not evidence of a current defect)
- Portal Inductions — todo (empty placeholder)
- Splose Inductions — todo (empty placeholder)

## Commits in the window
None since the real last audit (2026-12-24); none since 2026-12-17.

## Disagreement with tracker
None. This confirms the established "proven" classification again. Open methodological note, carried forward unchanged from prior nights: the "proven" call rests on the E2E spec's existence and detailed real coverage, not on it actually having been executed — it has never run in CI and needs real credentials. Nothing has regressed; still worth eventually wiring a credentialed E2E job into CI.

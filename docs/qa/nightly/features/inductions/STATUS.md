# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed since the last audit (2026-12-23): no — the heavy content/code churn named below is from 2026-12-16–17, already covered by audits since then
- Created (any code exists): yes

## Located files

`backend/learning-routes.js`, `backend/learning-content.js`, `backend/induction-packs/*.json`,
`backend/scripts/import-induction-packs.js`, `frontend/current/induction.js`,
`frontend/current/induction.css`. Mounted and guarded (`requireAuth` + role/permission) in
`backend/server.js`.

## AI boundary

`induction_assistant` is a registered feature key in `backend/ai/ai-policy.js` (classification
INTERNAL). Induction content generation goes through `backend/ai/ai-gateway.js` only — re-confirmed
tonight: `npx jest tests/ai-gateway-boundary.test.js tests/ai-single-gateway-guards.test.js` →
30/30 pass, no direct vendor-SDK import found in any induction file. The boundary holds.

## Tests and results (re-run fresh tonight, 2026-12-24)

`npx jest tests/induction-registry.test.js tests/assign-learning-guards.test.js
tests/assessment-surface-guards.test.js` → pass (247/247, combined with the cache-bust pin guard).
`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
tests/integration/learning-admin.itest.js --runInBand` → pass (32/32). `e2e/tests/` still contains
an induction/walkthrough spec (confirmed present, not run — E2E is RELEASE-only).

## Open tasks from the tracker

"Induction Playground" — richer step types (photos/directions/quiz/hold-points) plus AI authoring
help. This is an explicit future-enhancement wishlist, not evidence of a current defect; all checklist
items `todo`. "Portal Inductions" / "Splose Inductions" — empty placeholder tasks.

## Commits in the window

Window is since the real last audit, 2026-12-23. **Zero** commits touch `backend/` or
`frontend/current/` since 2026-12-17. The heavy churn (`b8dbc2e`, `1ac4693`, `8423345`, `f3583e8`,
plus 18 content-only `induction-packs` commits on 2026-12-16) all landed before 2026-12-17 and was
already covered by audits on and after that date. All affected tests still pass tonight.

## Disagreement

No — the tracker's prior "proven" claim is confirmed correct again after fresh re-verification,
including re-checking the AI-gateway boundary wasn't bypassed during last week's refactor.

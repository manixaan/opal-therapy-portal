# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed since the last audit (2026-12-22): no — the heavy content/code churn named below is from 2026-12-16–17, already covered by that night's audit
- Created (any code exists): yes

## Located files

`backend/learning-routes.js`, `backend/learning-content.js`, `backend/induction-packs/*.json`,
`backend/scripts/import-induction-packs.js`, `frontend/current/induction.js`,
`frontend/current/induction.css`. Mounted and guarded (`requireAuth` + role/permission) in
`backend/server.js`.

## AI boundary

`induction_assistant` is a registered feature key in `backend/ai/ai-policy.js` (classification
INTERNAL). Induction content generation goes through `backend/ai/ai-gateway.js` only — no direct
vendor-SDK import found in any induction file. The boundary holds.

## Tests and results

`tests/induction-registry.test.js`, `tests/assign-learning-guards.test.js`,
`tests/assessment-surface-guards.test.js` (cache-bust pin guard) — all pass.
`tests/integration/learning-admin.itest.js` — pass. `e2e/tests/` contains an induction/walkthrough
spec (confirmed present, not run — E2E is RELEASE-only).

## Open tasks from the tracker

"Induction Playground" — richer step types (photos/directions/quiz/hold-points) plus AI authoring
help. This is an explicit future-enhancement wishlist, not evidence of a current defect; all checklist
items `todo`. "Portal Inductions" / "Splose Inductions" — empty placeholder tasks.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

Heavy churn: `b8dbc2e`, `1ac4693` (hosted refresh, preview-first, keep-portal-edits), `8423345`
(cancellation policy content), `f3583e8` (full-screen frame fix), plus 18 content-only
`induction-packs` commits on 2026-12-16. All post-change tests still pass — no regression found
despite the volume of changes.

## Disagreement

No — the tracker's prior "proven" claim is confirmed correct after fresh re-verification, including
specifically checking the AI-gateway boundary wasn't bypassed during last week's refactor.

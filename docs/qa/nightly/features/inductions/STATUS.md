# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **no** — no
  learning/induction file was touched since then.
- Created: yes — both the owner-side authoring assistant and the learner side are built.

## Located files
- `backend/induction-assistant-routes.js` — AI drafting assistant for induction content (registered feature, routes via the gateway).
- `backend/onboarding-induction.js`, `backend/induction-packs/` (JSON content packs: calendar-booking-fundamentals, writing-a-case-note, writing-a-progress-report, writing-an-fca-report, booking-rules, cancellation-policy).
- `backend/learning-routes.js`, `backend/learning-content.js` — the learner-facing side.
- Frontend: `ONBOARDING TAB` in `mockup_v3.html`, `frontend/current/induction.js`/`induction-modules.js`.

## Guard check
- `induction-assistant-routes.js:69` — `router.use('/api/learning/assistant', requireAuth, requireRole('owner'))`.
- `learning-routes.js:56` — `router.use('/api/learning', requireAuth)`, with an inline `ownerOnly` role check applied per route.
No unguarded route found.

## Tests and results (re-run tonight by the orchestrating session itself)
- Unit: `tests/induction-registry.test.js`, `tests/induction-assistant.test.js`, `tests/induction-packs.test.js`, `tests/assign-learning-guards.test.js`, `tests/learning-routes.test.js`, `tests/learning-admin-routes.test.js`, `tests/learning-content.test.js` — all pass (part of the 95-suite, 3,140-test, 0-failed unit batch).
- Integration: `tests/integration/onboarding-induction.itest.js`, `induction-assistant.itest.js`, `learning.itest.js`, `learning-admin.itest.js`, `walkthrough-authoring.itest.js`, `walkthrough-catalogue.itest.js`, `walkthrough-evidence.itest.js` — all pass (6 of these in a 6/6-suite, 111/111-test batch; the rest in the 50-file, 845/845-test main batch).

## Open tasks from the tracker
- **Induction Playground** (todo) — "meant to be a very user-friendly way to create engaging interactive inductions."
- **Portal Inductions** (todo) — no further detail recorded.
- **Splose Inductions** (todo) — no further detail recorded.

## Disagreement
Tracker stage `idea` undersells this: the AI drafting assistant is gateway-correct,
guarded and tested, and the learner side has real end-to-end test coverage. The tasks
being `todo` most likely reflects the visual/interactive authoring experience (photo,
drag-and-drop style playground) not yet being signed off by the owner, not missing code.

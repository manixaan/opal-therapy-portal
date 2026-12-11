# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Created: yes
- Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no

## Located files

- Routes: `backend/induction-assistant-routes.js` (`/api/learning/assistant/...` —
  the Owner's AI co-author for building inductions), `backend/learning-routes.js`
- Content/engine: `frontend/current/induction.js`, `frontend/current/induction-modules.js`,
  `frontend/current/induction-assistant.js`, `backend/onboarding-induction.js`
  (the induction pack's Splose/Outlook/Portal account-setup checklist)
- AI gateway: `backend/induction-assistant-routes.js` calls `backend/ai/ai-gateway.js`
  only; `induction_assistant` is a registered feature in `backend/ai/ai-policy.js`
  — no direct vendor SDK import found, consistent with `.claude/rules/ai-gateway.md`
- Tests: `tests/induction-assistant.test.js`, `tests/induction-packs.test.js`,
  `tests/induction-registry.test.js`, `tests/integration/induction-assistant.itest.js`,
  `tests/integration/onboarding-induction.itest.js`
- E2E: `e2e/tests/tutorials.spec.js` ("induction dashboard" — progress, modules,
  thumbnails, role-filtered, and the Splose induction group card)

## Guard check

`/api/learning/assistant` sits behind `requireAuth, requireRole('owner')` at the
router level — correctly guarded, and correctly walled off from clinical data
via the AI gateway rather than a direct provider call.

## Tests run

- Unit: `tests/induction-assistant.test.js`, `tests/induction-packs.test.js`,
  `tests/induction-registry.test.js` — **92/92 pass**
- Integration: `tests/integration/induction-assistant.itest.js`,
  `tests/integration/onboarding-induction.itest.js`
  (`DB_NAME=therapy_scheduler_audit2_test`) — **7/7 pass**
- E2E: `e2e/tests/tutorials.spec.js` exists and names the induction dashboard
  and Splose induction group card directly (not re-run tonight — targeted only).

## Open tasks from the tracker

- "Induction Playground", "Portal Inductions", "Splose Inductions" — all
  `todo`, but none carries its own checklist, and the evidence is that the
  builder, AI helper, learner dashboard and the Splose induction module are all
  built and tested already.

## Commits in the window

Zero. `origin/develop` HEAD (`5bcac10`) is byte-identical to the commit the
2026-12-10 audit examined. (`9781691`, found by tonight's incorrect 14-day
lookback, landed before that commit and is already covered by earlier
briefs.)

## Disagreement

The tracker card is `idea` with three `todo` task labels, but the induction
builder (Induction Playground), its AI helper, the learner-facing dashboard,
and the Splose induction module are all built, access-controlled correctly,
and proven by a large passing test suite plus a real E2E spec. The tracker's
own `next_action` already suggests moving this card off `idea`; tonight's run
confirms that recommendation unchanged.

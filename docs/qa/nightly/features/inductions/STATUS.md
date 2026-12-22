# Inductions

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** proven
**Addressed this window:** no
**Created (any code exists):** yes, for all three sub-tasks (Induction
Playground, Portal Inductions, Splose Inductions)

## Located

- Routes: `backend/learning-routes.js` (owner-controlled workflow library/assignments + `/api/learning/my/*`), `backend/induction-assistant-routes.js` (AI chat helper), `backend/tutorial-routes.js`, `backend/walkthrough-routes.js`, `backend/induction-packs/` (content JSON + `index.js`), `backend/scripts/import-induction-packs.js`
- Frontend: no dedicated tab banner — induction is woven into onboarding and a help-panel overlay (`OpalInduction.openDashboard()`, `mockup_v3.html:26106`), loaded via `induction.js?v=14`, `induction-modules.js?v=4`, `induction-assistant.js?v=3`

## Guard check

Pass. `router.use('/api/learning', requireAuth)` + `ownerOnly = requireRole('owner')`
on admin writes; `tutorial-routes.js` and `walkthrough-routes.js` each
`requireAuth` with `requireRole('owner')` on owner-only writes.

## AI boundary

Pass. `induction-assistant-routes.js:40` requires `./ai/ai-gateway`, gated
by `requireAuth, requireRole('owner')`; registered in
`backend/ai/ai-policy.js:193` as `induction_assistant`.

## Tests and results

- `node --check`: clean on `learning-routes.js`, `induction-assistant-routes.js`,
  `tutorial-routes.js`, `walkthrough-routes.js`.
- Unit — `tests/assign-learning-guards.test.js`, `induction-assistant.test.js`,
  `induction-packs.test.js`, `induction-registry.test.js`,
  `learning-admin-routes.test.js`, `learning-content.test.js`,
  `learning-routes.test.js`, `walkthrough-content.test.js`: **all pass**
  (weekly full unit run).
- Integration — `tests/integration/induction-assistant.itest.js`,
  `learning-admin.itest.js`, `learning.itest.js`, `onboarding-induction.itest.js`,
  `tutorial-progress.itest.js`, `walkthrough-authoring.itest.js`,
  `walkthrough-catalogue.itest.js`, `walkthrough-evidence.itest.js`: **all
  pass** (weekly full integration run: 108/109 suites passed overall; the
  one failure is unrelated — see Professional Development's STATUS.md).
- E2E — `e2e/tests/tutorials.spec.js` exists but has no corresponding entry
  in `docs/qa/BROWSER_QA_RESULTS.md`.

## TODO/FIXME

None found in the located files.

## Open tracker tasks (future enhancement, not evidence against `proven`)

- "Induction Playground" — `todo`, full checklist unstarted (richer step
  types beyond photos/directions/quiz/hold-points, which AI service to use,
  how AI should help, visual/simple editing). The tracker's own next_action
  — "Decide whether to add richer step types beyond the current
  anchor-based/screenshot-only model" — confirms the *current* build is
  simpler than the fuller vision in the task notes. This is scored
  `proven`, not `needs-refinement`, because the open task asks for *more*
  step types on top of a working, guarded, tested system — it is not
  evidence that today's behaviour is unproven.
- "Portal Inductions" — `todo`, no checklist recorded.
- "Splose Inductions" — `todo`, no checklist recorded. Correcting an
  earlier search: there is **no** code under `backend/splose*.js`, but the
  task is in fact built as a frontend induction module —
  `frontend/current/induction-modules.js:1687` defines group `'splose'`,
  module `'splose-at-opal'`, title "Splose at Opal: The Big Picture" (a
  6-minute lesson on the three-systems model: Splose/Outlook/Portal).
  `e2e/tests/tutorials.spec.js:78-80` asserts this group card
  (`#ind-dash-h-splose`) renders with that exact title, so this sub-task
  is `proven`, not `untouched`.

## Commits in the change window touching this feature

**None.** `develop`'s HEAD (`b8dbc2e`) is unchanged since the 2026-12-17
audit — zero commits have touched `backend/` or `frontend/current/` across
the 2026-12-17 through -21 audits and tonight's (2026-12-22). (Induction *content* packs —
`backend/induction-packs/writing-an-fca-report.json`,
`cancellation-policy-*.json` — were edited on 2026-12-16, i.e. before the
2026-12-17 audit already covered them; content editing, not a code change
to the playground/builder itself.)

## Disagreement

None. Tracker stage is `idea`; the evidence (a built, guarded, AI-governed,
tested induction system, short of the full step-type vision) exceeds the
stage, but the tracker does not overclaim.

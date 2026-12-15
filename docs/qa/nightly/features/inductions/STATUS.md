# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven** (with a caveat on the "Splose Inductions" task — see below)
- Addressed this window (since 2026-12-01): only tangentially
- Created (any code located): yes

## Located files

- **Induction Playground** (AI builder, owner-only, "walled off" from
  sensitive data): `backend/induction-assistant-routes.js`
  (`router.use('/api/learning/assistant', requireAuth, requireRole('owner'))`),
  `frontend/current/induction-assistant.js`, `induction-modules.js`
- **Portal Inductions** (interactive walkthrough engine for staff):
  `backend/learning-routes.js` (`requireAuth`; `ownerOnly` for admin ops),
  `backend/walkthrough-routes.js`, `walkthrough-catalogue.js`,
  `walkthrough-content.js`, `walkthrough-anchors.js`,
  `frontend/current/induction.js`
- **Splose Inductions**: no dedicated module exists. `induction-modules.js`
  weaves Splose-sourced content (client lists, travel logbook) into the
  general portal walkthroughs, and `backend/onboarding-induction.js` (Phase 3
  readiness) checks "Splose account still needs to be created" as a
  precondition — but there is no separate system. This task's scope is
  effectively folded into Portal Inductions.

## Tests

- Unit (8 suites, 306 tests, all pass): `assign-learning-guards`,
  `induction-assistant`, `induction-packs`, `induction-registry`,
  `learning-admin-routes`, `learning-content`, `learning-routes`,
  `walkthrough-content`
- Integration (8 suites, 133 tests, all pass): `induction-assistant`,
  `learning-admin`, `learning`, `onboarding-induction`, `tutorial-progress`,
  `walkthrough-authoring`, `walkthrough-catalogue`, `walkthrough-evidence`

## Open tasks from the tracker

- Induction Playground — todo
- Portal Inductions — todo
- Splose Inductions — todo (no dedicated code; folded into Portal Inductions — see above)

## Commits in the window touching this feature

One tangential commit: `9781691` feat(onboarding): professional applicant
emails — touches onboarding email, not the core induction/learning/
walkthrough code.

## Disagreement

Tracker stage `idea`, no description; evidence shows mature, tested,
e2e-covered functionality. The one real gap matching the tracker is "Splose
Inductions" — it genuinely isn't its own thing, so if the team wants it
separate from Portal Inductions, it still needs defining and building.

## Browser/E2E evidence

`e2e/tests/tutorials.spec.js` — "Interactive induction — browser-level
acceptance": dashboard render, walkthrough start/advance/pause/resume,
completion persistence, role restriction. No separate
`docs/qa/BROWSER_QA_RESULTS.md` row, but the e2e spec itself satisfies the
tab-proof requirement.

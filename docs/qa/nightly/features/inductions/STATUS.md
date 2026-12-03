# Inductions

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: Induction Playground
- Classification: **needs-refinement** — Code and tests exist, but the tracker task is still todo.
- Located files:
  - backend/learning-routes.js
  - backend/induction-assistant-routes.js
  - frontend/current/induction.js, induction-assistant.js, induction-modules.js
- Guard check: requireAuth plus owner-only (requireRole('owner') / inline ownerOnly) — correctly guarded.
- Tests:
  - unit — 7 induction/learning files: all pass
  - integration — induction-assistant.itest.js, learning-admin.itest.js, learning.itest.js: pass, part of the 234/234 combined re-run; onboarding-induction.itest.js: pass, part of the 161/161 onboarding re-run
  - e2e/tests/tutorials.spec.js: covers the learner dashboard and full walkthrough lifecycle
- Recency: Zero commits in window on any located file.

## Task: Portal Inductions
- Classification: **needs-refinement** — Same subsystem and evidence as Induction Playground; task is still todo.
- Located files:
  - Same files as Induction Playground
- Guard check: Same as above.
- Tests:
  - Same test evidence as Induction Playground
- Recency: Zero commits in window.

## Task: Splose Inductions
- Classification: **needs-refinement** — A 9-lesson Splose induction group already exists in the catalogue and is covered by an E2E spec; the task itself is still todo so the label stays needs-refinement, not untouched.
- Located files:
  - frontend/current/induction-modules.js (catalogue includes a 9-lesson group:'splose' set, e.g. 'Splose at Opal: The Big Picture')
  - e2e/tests/tutorials.spec.js (asserts #ind-dash-h-splose and the card title render)
- Guard check: Same induction guard set as above.
- Tests:
  - Covered by the same passing learning/induction unit+integration+E2E evidence above.
- Recency: Zero commits in window.
- **Disagreement with the tracker:** IMPORTANT — the tracker's prior note claims 'the Splose integration hasn't been started.' This is false: 9 Splose-group induction lessons already exist and are E2E-verified rendering. This should be corrected in the tracker.

## Tracker tasks and status
- Induction Playground — status: `todo`
- Portal Inductions — status: `todo`
- Splose Inductions — status: `todo`

## Decisions recorded in the tracker
- (none recorded)


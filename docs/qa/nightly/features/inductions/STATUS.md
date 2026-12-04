# Inductions

Tracker stage: idea
Tracker environment: none
Evidence label: **proven** (all three tasks)
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d`): no
Created at all: yes

## Located files

- Routes: `backend/learning-routes.js` (`/api/learning`),
  `backend/induction-assistant-routes.js` (`/api/learning/assistant`),
  `backend/tutorial-routes.js` (`/api/tutorials`),
  `backend/walkthrough-routes.js` (`/api/walkthroughs`),
  `backend/onboarding-induction.js`.
- Content: `backend/induction-packs/*.json` (6 owner-planned packs),
  `backend/learning-content.js`.
- Frontend: `frontend/current/induction.js`,
  `frontend/current/induction-modules.js`.
- Tests: 8 unit files, 8 integration files, 1 e2e spec
  (`e2e/tests/tutorials.spec.js`).

## Guard check

All guarded: `learning-routes.js:56` `requireAuth`;
`induction-assistant-routes.js:69` `requireAuth, requireRole('owner')`;
`tutorial-routes.js:47` `requireAuth`; `walkthrough-routes.js:36`
`requireAuth`. No unguarded route found.

## AI-gateway compliance (induction builder's AI helper)

Compliant: `induction-assistant-routes.js:40` imports `./ai/ai-gateway`
only (no direct vendor SDK); `ai-policy.js:193` registers
`induction_assistant`.

## Tests and results

- Unit: `npx jest tests/assign-learning-guards.test.js
  tests/induction-assistant.test.js tests/induction-packs.test.js
  tests/induction-registry.test.js tests/learning-admin-routes.test.js
  tests/learning-content.test.js tests/learning-routes.test.js
  tests/walkthrough-content.test.js` → **8 suites / 306 tests passed.**
- Integration: `DB_NAME=therapy_scheduler_audit_inductions DB_PASSWORD=audit
  npx jest --config jest.integration.config.js
  tests/integration/induction-assistant.itest.js
  tests/integration/learning-admin.itest.js tests/integration/learning.itest.js
  tests/integration/onboarding-induction.itest.js
  tests/integration/tutorial-progress.itest.js
  tests/integration/walkthrough-authoring.itest.js
  tests/integration/walkthrough-catalogue.itest.js
  tests/integration/walkthrough-evidence.itest.js --runInBand` →
  **8 suites / 133 tests passed.**

## Browser/E2E coverage

`e2e/tests/tutorials.spec.js:78-80` asserts `#ind-dash-h-splose` is visible
and shows "Splose at Opal: The Big Picture" — real E2E coverage of the
Splose induction group specifically.

## Open tasks from the tracker

- "Induction Playground" — todo (usability/engagement refinement of an
  already-built builder, plus an AI helper — AI helper confirmed present
  and gateway-compliant).
- "Portal Inductions" — todo (no explanation text).
- "Splose Inductions" — todo (no explanation text).

## Commits in the window touching this

None. `git log 5a27679..172c30d` (the real 21-commit window) on all
located files is empty.

## Disagreement

The tracker's `claude_update` claimed "a full Splose induction module with
nine lessons already in the learner catalogue." Independent count of
`key:` entries under `group: 'splose'` in `induction-modules.js` (lines
1670-2611): **8**, not 9 (`splose-at-opal`, `splose-account-setup`,
`splose-booking`, `splose-appointments`, `splose-progress-notes`,
`splose-teams-outlook`, `splose-performance`, `splose-daily-workflow`).
Minor factual correction; does not change the `proven` label. Also: the
tracker's `next_action` said the earlier note that "Splose integration
hasn't started" was wrong — independently confirmed correct, it is built,
tested and has E2E coverage.

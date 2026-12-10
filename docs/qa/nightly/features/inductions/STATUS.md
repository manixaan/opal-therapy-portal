# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed in this change window (`5bcac10..5bcac10`, since the 2026-12-09
  audit — zero commits, nothing has landed on `develop` overnight): no
- Created at all (any located code): yes

## Located files

- Routes: `backend/learning-routes.js` (owner admin library/assign/monitor +
  employee `/api/learning/my*`), `backend/induction-assistant-routes.js`
  (owner AI helper, mounted after and extending learning-routes)
- Data/content: `backend/learning-content.js`, `backend/walkthrough-content.js`,
  `backend/walkthrough-catalogue.js`, `backend/walkthrough-anchors.js`
- AI: `induction-assistant-routes.js` calls `backend/ai/ai-gateway.js` only
  (no direct SDK import); the feature is registered in `backend/ai/ai-policy.js`
  as `induction_assistant` (classification INTERNAL, output type
  ASSISTANT_RESPONSE, `mayReceiveClinicalData: false`, Australian region with
  a documented, Owner-approved data-residency waiver for this feature only).
- Frontend: `frontend/current/induction.js`, `induction-modules.js`,
  `induction-assistant.js` (+ matching `.css`), wired into `mockup_v3.html`
  with cache-bust pins; a help-panel entry opens `OpalInduction.openDashboard()`.
- E2E: `e2e/tests/tutorials.spec.js` — `induction dashboard` describe block
  exercises the learner dashboard (progress, modules, thumbnails, role
  filtering, and the separate "Splose induction" group card).

## Guard check

- `router.use('/api/learning', requireAuth)` then every admin route
  (`workflows`, `assign`, `assignments`, `staff`, …) also carries
  `ownerOnly = requireRole('owner')`.
- `/api/learning/my*` carries only `requireAuth` — **self-scoped by design**:
  the file's own header comment states "every read and write filters WHERE
  user_id = req.user.id, and a foreign or cancelled assignment answers 404".
  Confirmed in the route bodies (`loadMyAssignment` queries `WHERE a.id = $1
  AND a.user_id = $2`).
- `induction-assistant-routes.js`: `router.use('/api/learning/assistant',
  requireAuth, requireRole('owner'))` — owner-only.
- No unguarded route found.

## Tests

Unit (all pass):
- `tests/induction-assistant.test.js`, `tests/induction-packs.test.js`,
  `tests/induction-registry.test.js`, `tests/walkthrough-content.test.js` —
  127 tests passed
- `tests/learning-routes.test.js`, `tests/assign-learning-guards.test.js` —
  139 tests passed

Integration (all pass, `DB_NAME=therapy_scheduler_audit_c`):
- `induction-assistant.itest.js`, `onboarding-induction.itest.js`,
  `walkthrough-authoring.itest.js`, `walkthrough-catalogue.itest.js`,
  `walkthrough-evidence.itest.js`, `tutorial-progress.itest.js`,
  `learning.itest.js`, `learning-admin.itest.js` — 133 tests passed

E2E: `e2e/tests/tutorials.spec.js` covers the learner induction dashboard
(not re-run tonight — targeted-test policy excludes E2E on non-release
nights; its existence satisfies the "proven" tab-coverage requirement).

No entry in `docs/qa/BROWSER_QA_RESULTS.md` mentions inductions, but the
automated E2E spec is sufficient evidence for this label.

## Open tasks from the tracker

All three tasks ("Induction Playground", "Portal Inductions", "Splose
Inductions") are status `todo` with large unchecked checklists — but the
checklists describe refinement/UX polish and decisions (which AI vendor,
which step types) that the running code already satisfies in large part;
they are backlog items, not evidence the feature is unbuilt.

## Commits in the window that touched it

None of the located files changed between 2026-11-26 and 2026-12-10.

## Disagreement

**Yes, strong.** Tracker stage is `idea` (implying nothing built) but the
evidence shows a fully built, guarded, AI-gateway-compliant feature with 399
passing unit/integration tests plus an automated E2E check. The tracker's
own `claude_update` already says as much and suggests moving the stage off
`idea`.

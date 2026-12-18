Feature: Inductions
Tracker stage: idea · Tracker environment: none
Evidence label: proven
Addressed in change window (since last audit, 2026-12-17): no — 0 commits
since then; develop unchanged. (The hosted-refresh work mentioned below
was the subject of the 2026-12-17 audit itself, which already recorded
new passing coverage for it.)
Created (any located code): yes — extensively

## Located files
- `backend/learning-routes.js` — the full learning/induction engine:
  owner admin CRUD on workflows (`/api/learning/workflows[...]`: list,
  create, get, update, duplicate, archive/unarchive, delete, preview,
  import, publish, assign-from-workflow), bulk assign, assignment
  management, staff list, and the learner-facing side (`/api/learning/
  my`, `/my/:id`, `/my/:id/start`, `/restart`, `/items/:itemKey/complete`).
- `backend/induction-assistant-routes.js` — "Induction Assistant": the
  owner's AI co-author chat for drafting/editing inductions via the AI
  gateway (`/api/learning/assistant/config`, `/assistant/chat`,
  rate-limited). This is almost certainly the tracker's "Induction
  Playground" sub-item.
- Frontend: `frontend/current/induction.js` — an interactive, resumable
  step-by-step walkthrough overlay over the live portal, driven by
  `induction-modules.js`, with server-persisted progress and a localStorage
  mirror. Lives inside the Resources tab (`OpalNav.go({tab:'resources',
  view:'learning'})`), not a standalone top-level tab.

## Guard check
`learning-routes.js`: `router.use('/api/learning', requireAuth)` then
every admin route additionally carries `requireRole('owner')`; the
learner `/my*` routes intentionally use `requireAuth` alone — correct by
design (a learner only ever reads/writes her own progress).
`induction-assistant-routes.js`: `router.use('/api/learning/assistant',
requireAuth, requireRole('owner'))` — fully owner-gated (this is an AI
feature; it also goes through the `backend/ai/` gateway per
`.claude/rules/ai-gateway.md`). No unguarded routes. No TODO/FIXME.

## Tests and results
Unit — ran tonight, **all pass** (shared batch with Interactive
Assessments): 14 suites including `induction-registry.test.js` (actively
maintained, 2 recent commits), `induction-assistant.test.js`, `induction-
packs.test.js`, `learning-routes.test.js`, `learning-content.test.js`,
`learning-admin-routes.test.js`, `assign-learning-guards.test.js` — 777
tests, 0 failures.

E2E — `e2e/tests/tutorials.spec.js` has real, specific coverage: the
owner's view is the "Assign Learning" catalogue (not a learner dashboard),
the learner dashboard leads with induction progress/modules/thumbnails
(role-filtered), full walkthrough lifecycle (start → highlight → advance →
pause → resume across reload and re-login), module completion persisting,
graceful degradation on a missing anchor, and — directly relevant to this
card — a check that "the Splose induction renders as its own group card
below the portal's."

## Open tasks from tracker
- "Induction Playground" (todo) — matches `induction-assistant-
  routes.js`, which is built, guarded, and tested.
- "Portal Inductions" (todo) — the main induction engine, built and
  covered by E2E.
- "Splose Inductions" (todo) — see Disagreement below.

## Commits in this window
None since the last audit (2026-12-17). There was heavy prior activity —
~25 commits refining `backend/induction-packs/*.json` content (the
"writing an FCA report" induction), `frontend/current/induction.js`/
`.css` (full-screen step frames, link styling), `backend/walkthrough-
content.js`, and a `backend/scripts/import-induction-packs.js` rewrite
for a "preview first, keep portal edits, all-or-nothing" hosted refresh —
but all of it predates 2026-12-17 and was already the subject of that
night's audit.

## Disagreement
The tracker's own next_action ("consider closing 'Splose Inductions' as
already covered") is correct and confirmed: Splose induction content is
registered as `group: 'splose'` inside the exact same module registry as
the portal's own induction groups (`walkthrough-content.js`), runs through
the identical engine/schema (`induction-registry.test.js`'s "Splose
induction group" block confirms 8 Splose-keyed lessons with the same
anchor rules, knowledge-check requirement, and curriculum-order chaining),
and the E2E test confirms it renders as a sub-group of the unified
learning view. There is nothing separate to build or close out in code.
The second half of that next_action — "decide whether to add richer step
types" — is still open: the current model supports anchor-based live-DOM
steps or screenshot-only steps (Splose uses the latter, having no live
anchors); there's no evidence of other step types (e.g. quizzes beyond
simple knowledge-checks, video) anywhere in the registry schema.

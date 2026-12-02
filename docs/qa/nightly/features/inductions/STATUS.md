# Inductions

Tracker stage: idea · Tracker environment: none · Evidence label: **needs-refinement**
Addressed in change window (2026-11-18 to 2026-12-02): no — no commits touched
any located file in that period.
Created at all: yes — most of the feature is already built.

## Located

Three sub-parts, matching the tracker's three tasks:

- **Induction Playground (owner builder + AI co-author).** Workflow CRUD:
  `backend/learning-routes.js` (`/api/learning/workflows*`, owner-only), shape
  rules in `backend/learning-content.js` (item types: content, resource,
  acknowledgement, quiz, task — no photo/directions/hold-point types yet).
  Visual editor UI: `frontend/current/resourcehub.js` (`RH2.laEdit` and the
  `la-*` Assign Learning screens) — a field-by-field form editor, not the
  drag-and-drop/"iOS-simple" experience the task asks for.
  AI assistant: `backend/induction-assistant-routes.js` +
  `frontend/current/induction-assistant.js`, registered in
  `backend/ai/ai-policy.js` as `induction_assistant` (own entry, `mayReceiveClinicalData: false`,
  explicit `dataResidencyWaiver` for the vendor-direct provider the task asked
  for). Only `backend/ai/ai-gateway.js` is required for model calls —
  confirmed no vendor SDK (`@anthropic-ai/sdk`, `openai`) is required outside
  `backend/ai/providers/`.
- **Portal Inductions (learner-facing).** `backend/tutorial-routes.js`,
  `backend/walkthrough-routes.js`, `frontend/current/induction.js`
  (`OpalInduction`, home-card + dashboard), `frontend/current/induction-modules.js`.
  Built and reasonably proven (see Tests).
- **Splose Inductions.** Nothing located. `backend/onboarding-induction.js`
  mentions Splose only as an onboarding-checklist line ("Splose account still
  needs to be created") — an account-provisioning tracker item, not induction
  content delivered through or about Splose. This sub-part is untouched.

## Guard check

Every route guarded: `router.use('/api/learning', requireAuth)` plus
`requireRole('owner')` on all workflow/assign/assistant routes;
`/api/learning/my*` is `requireAuth` only but is self-scoped to the logged-in
user (own assignments), consistent with the self-scoped exception.
`/api/learning/assistant` is `requireRole('owner')` — no non-owner path
reaches the model (confirmed by `induction-assistant.test.js`).

## Tests run tonight

- `npx jest tests/induction-assistant.test.js tests/learning-routes.test.js
  tests/learning-content.test.js tests/learning-admin-routes.test.js
  tests/assign-learning-guards.test.js tests/induction-packs.test.js
  tests/induction-registry.test.js` → **271 passed, 0 failed** (7 suites).
- `npx jest tests/ai-` (full AI governance group, run because this feature
  calls a model) → **304 passed, 0 failed** (17 suites).
- `node --check` on `learning-routes.js`, `induction-assistant-routes.js`,
  `learning-content.js` → clean.
- Integration: attempted
  (`tests/integration/induction-assistant.itest.js`, `learning.itest.js`,
  `learning-admin.itest.js`, `onboarding-induction.itest.js`,
  `tutorial-progress.itest.js`) but **inconclusive** — a second process was
  truncating/reseeding the same shared `therapy_scheduler_audit_test`
  database mid-run (confirmed by hand: an `organisations` row inserted in one
  psql session was replaced by unrelated rows named "Org A"/"Org B" by the
  time of the next connection). Not attributed to this code; see the
  `professional-development` feature folder, which hit the same symptom
  tonight. No reliable integration result obtained.
- E2E: `e2e/tests/tutorials.spec.js` exists and names both the owner's
  Assign Learning catalogue view and the learner induction dashboard plus the
  full walkthrough lifecycle — not run (E2E is out of scope for this nightly
  pass).

## Open tasks from the tracker

- Induction Playground — todo (visual/engaging editing, photos, directions,
  quiz steps, hold points; AI integrator confined to this feature).
- Portal Inductions — todo, no notes.
- Splose Inductions — todo, no notes.

## Commits in window

None.

## Disagreement with tracker

Yes. Tracker stage is `idea`, implying nothing exists. In fact the learner
side and the AI co-author are built, guarded and well covered by unit tests;
only the visual-editor polish and the Splose sub-task are genuinely absent.
The three tasks are not at the same stage of readiness even though they sit
on one card — Splose Inductions is the one with truly nothing behind it.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.

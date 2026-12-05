# Inductions

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **proven** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- backend/learning-routes.js — admin surface is owner-only (ownerOnly = requireRole('owner')) per route; employee surface under /api/learning/my is strictly user_id-scoped (both documented in the file header)
- backend/induction-assistant-routes.js — AI-assisted induction authoring, owner-only, routes through backend/ai/ai-gateway.js (verified: no direct provider import)
- Frontend: frontend/current/induction*.js
- e2e/tests/tutorials.spec.js — owner's Assign Learning catalogue, learner dashboard, full walkthrough lifecycle (start/highlight/advance/pause/resume across reload and re-login), module completion

## Tests

- Unit: 7 files (assign-learning-guards, induction-assistant, induction-packs, induction-registry, learning-admin-routes, learning-content, learning-routes) — 271/271 pass
- Integration: 4 files (induction-assistant, learning-admin, learning, onboarding-induction.itest.js) — 68/68 pass

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

All three tasks here are built, tested and covered by a live automated browser check (e2e/tests/tutorials.spec.js), including the Splose induction module already in the learner catalogue. Evidence reaches proven.

## Disagreement

Tracker stage is 'idea' while the evidence is proven — worth moving its stage forward.

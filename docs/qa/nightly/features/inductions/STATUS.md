# Inductions

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **proven** (re-confirmed 2026-12-06 by re-reading the guards and re-running the tests fresh against commit `9e4a09b` — unchanged from the 2026-12-05 audit)
- Addressed this window (real window: `2d81cc7..9e4a09b`, 17 commits since the 2026-12-05 audit): **no**
- Created (any located code): **yes**

## Located

- Induction Playground (admin builder + AI help): `backend/induction-assistant-routes.js` (admin workflow CRUD + AI chat — `router.use('/api/learning/assistant', requireAuth, requireRole('owner'))`), `backend/learning-routes.js` (`/api/learning/workflows*`). AI calls route through `backend/ai/ai-gateway.js` — no raw SDK import, matching the tracker's own "wall it off from clinical data" requirement. Frontend: `frontend/current/induction-assistant.js`.
- Portal Inductions: `backend/learning-routes.js` (serves the `'portal'`-group modules), `frontend/current/induction.js` (player) + `induction-modules.js` (catalogue, also required server-side by `backend/tutorial-routes.js` so client/server can't disagree on module keys).
- Splose Inductions: same `backend/learning-routes.js`, a distinct `group: 'splose'` catalogue, explicitly filtered apart from portal modules (`portalOnly = (list) => list.filter((m) => m.group !== 'splose')`).
- `learning-routes.js:56` → `router.use('/api/learning', requireAuth)` + `requireRole('owner')` on admin/assign endpoints; `/api/learning/my*` is self-scoped to the session user.
- `e2e/tests/tutorials.spec.js` — owner's Assign Learning catalogue vs. learner dashboard, the Splose induction group visible and populated as its own card, full walkthrough lifecycle (start/highlight/advance/pause/resume across reload and re-login), module completion. Live, current browser-level proof.

## Tests

- Unit (7 files — assign-learning-guards, induction-assistant, induction-packs, induction-registry, learning-admin-routes, learning-content, learning-routes): **271/271 pass**.
- Integration (`DB_NAME=therapy_scheduler_audit_f3`, 4 files — induction-assistant, learning-admin, learning, onboarding-induction): **68/68 pass**.
- `node --check` on `learning-routes.js`, `induction-assistant-routes.js`: clean. No TODO/FIXME.

## Open tasks from the tracker

All three tasks (Induction Playground, Portal Inductions, Splose Inductions) are `todo` — tracker bookkeeping only; the code behind all three is built, guarded, tested and has live browser-level proof (see Reason).

## Commits in this window touching it

None. The 17 commits since the 2026-12-05 audit are all invoicing/billing/calendar-UI work unrelated to this feature.

## Reason

All three tasks here are built, tested and covered by a live automated browser check (`e2e/tests/tutorials.spec.js`), including the Splose induction module already in the learner catalogue. Evidence reaches proven.

## Disagreement

Tracker stage is `idea` while the evidence is proven — worth moving its stage forward.

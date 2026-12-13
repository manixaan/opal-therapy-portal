# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in change window: **no** — zero commits have landed on `develop` since the 2026-12-12 audit (both at commit `5bcac10`). This is a repeat zero-commit night; findings below are independently re-derived tonight, not copied forward.
- Created (any located code): yes
- Matches 2026-12-12's label: **yes**, unchanged.

## Located files

- `backend/mobile-routes.js` — the mobile app's whole API surface
  (`/api/mobile/*`: clients, today, calendar, appointments, travel,
  voice-notes, notes-owing, push-devices). Header comment explicitly
  documents a "strictly user-scoped" model, narrower than the portal.
- `backend/case-note-routes.js` — AI case-note drafting
  (`/api/mobile/case-note-drafts*`, `/api/mobile/ai/case-note`) plus the
  owner-only leaver review endpoints (`/api/admin/leaver-case-notes`).
  Header documents "Strictly user-scoped (snapshot model)" with one named,
  decided exception for leaver drafts.
- `backend/clinical-note-provider.js` — the AI side, routed through
  `backend/ai/ai-gateway.js` only (confirmed: `require('./ai/ai-gateway')`
  is its only model entry point).
- Unit tests: `tests/mobile-routes.test.js`, `tests/mobile-calendar.test.js`,
  `tests/mobile-event-edit.test.js`, `tests/mobile-move.test.js`,
  `tests/case-note-routes.test.js`, `tests/clinical-note-provider.test.js`,
  `tests/clinical-note-deidentify.test.js`.
- Integration tests: `tests/integration/mobile-crm.itest.js`,
  `tests/integration/mobile-event-edit.itest.js`,
  `tests/integration/mobile-move.itest.js`,
  `tests/integration/case-note-approval-edit.itest.js`,
  `tests/integration/case-note-client-link.itest.js`,
  `tests/integration/case-note-deidentification.itest.js`,
  `tests/integration/case-note-workspace.itest.js`.
- Frontend: no dedicated mobile tab in `mockup_v3.html` — the portal-side
  touchpoint is the "Case Notes" tab, which reviews drafts dictated in the
  Opa mobile app.
- Not located: the mobile app's own on-device UI. It is a separate codebase
  this repository cannot see.

## Guard check

Both route files sit behind `router.use(..., requireAuth)` with no
per-route role middleware, but each header comment explicitly documents
every query as scoped to `req.user.id` — the self-scoped-by-design exception
in PROMPT.md applies. The one deliberate exception
(`/api/admin/leaver-case-notes`) correctly adds `requireRole('owner')` on
top. `node --check` clean on both route files and `clinical-note-provider.js`.
Not broken.

## Tests and results

- Unit: 7 suites, **190 passed, 0 failed** (logged `ERROR`/`WARN` lines are
  intentional fault-injection fixtures — simulated disk/network failures —
  not real errors).
- Integration: 7 suites, **34 passed, 0 failed** (run against an isolated
  `therapy_scheduler_auditA_test` database).

## Open tracker tasks

2 tasks: "Case Noting" (7 checklist items, all undone — explicitly a
testing/verification task, not a build task) and "Calendar View" (no
checklist).

## Commits in window touching this feature

None. Zero commits on `develop` since the last audit.

## Disagreement

**Yes.** Tracker stage "idea" undersells this considerably: the backend for
both case-noting and calendar view is built, correctly scoped, routed
through the single AI gateway as required, and heavily tested. The genuine
gap is exactly what the card's own task says — nobody has verified the
on-device pilot itself works, and this repository has no way to. No browser
QA entry or E2E spec covers the mobile app.

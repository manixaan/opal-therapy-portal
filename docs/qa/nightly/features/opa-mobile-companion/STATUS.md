# Opa Mobile Companion

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- backend/mobile-routes.js — self-scoped by design (header documents every query filters to the caller; requireAuth alone is correct per the self-scoped exception)
- backend/case-note-routes.js — voice-to-case-note drafts (/api/mobile/case-note-drafts, /api/mobile/ai/case-note); self-scoped by design, routes through backend/ai/ai-gateway.js (verified: no direct provider import)
- backend/mobile-calendar.js, backend/mobile-event-edit.js, backend/mobile-notes-owing.js — supporting modules
- backend/opa-routes.js — Opa chat assistant (requireAuth), separate from the case-noting dictation flow
- Frontend: none in frontend/current/ — the mobile app's own screens are a different project; this repo serves only the API surface

## Tests

- Unit: tests/mobile-calendar.test.js, tests/mobile-event-edit.test.js, tests/mobile-move.test.js, tests/mobile-routes.test.js, tests/case-note-routes.test.js, tests/clinical-note-deidentify.test.js, tests/clinical-note-provider.test.js — 187/187 pass
- Integration: tests/integration/mobile-crm.itest.js, mobile-event-edit.itest.js, mobile-move.itest.js, case-note-approval-edit.itest.js, case-note-client-link.itest.js, case-note-deidentification.itest.js, case-note-workspace.itest.js — 34/34 pass

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

Case-noting dictation API and its AI/de-identification safeguards are built, guarded and tested; the calendar-read API is built and tested too. But this repository cannot prove the on-device pilot itself works — the mobile app's own screens are a separate project, so there is no E2E spec or browser QA entry that renders this surface.

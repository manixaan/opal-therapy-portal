# Opa Mobile Companion

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-06 by re-reading the guards and re-running the tests fresh against commit `9e4a09b` — unchanged from the 2026-12-05 audit; applied loosely, since there is no "tab" in this codebase for the mobile app — see Reason)
- Addressed this window (real window: `2d81cc7..9e4a09b`, 17 commits since the 2026-12-05 audit): **no**
- Created (any located code): **yes** (backend API surface only)

## Located

- `backend/mobile-routes.js` — header documents it as the "thin, aggregated surface for the Opa Mobile Companion app"; `router.use('/api/mobile', requireAuth)` with strict `req.user.id`/own-therapist-profile scoping (narrower than the portal; a client can never select a therapist/practitioner scope) — self-scoped by design.
- `backend/case-note-routes.js` — mobile case-note-draft endpoints (`/api/mobile/case-note-drafts*`, `/api/mobile/ai/case-note*`), `requireAuth` + same self-scoping pattern. A header comment documents the AI case-noting capability was deliberately moved here from `mobile-routes.js` into one governed implementation — not an open TODO.
- `backend/mobile-calendar.js`, `mobile-event-edit.js`, `mobile-notes-owing.js` — supporting modules for "Calendar View".
- Note: `backend/opa-routes.js` is **not** this feature — it is the unrelated in-portal "Opa" AI chat assistant, despite sharing the name.
- Frontend: none in `frontend/current/` — the mobile app's own screens are a separate project; this repo serves only the API surface.

## Tests

- Unit: `tests/mobile-calendar.test.js`, `mobile-event-edit.test.js`, `mobile-move.test.js`, `mobile-routes.test.js`, `case-note-routes.test.js` — **170/170 pass** (plus `clinical-note-deidentify.test.js`/`clinical-note-provider.test.js` in the broader 2026-12-05 run, bringing the fuller count to 187/187 — not re-run tonight but no reason to expect a change).
- Integration (`DB_NAME=therapy_scheduler_audit_f4b`): `mobile-crm.itest.js`, `mobile-event-edit.itest.js`, `mobile-move.itest.js`, `case-note-approval-edit.itest.js`, `case-note-client-link.itest.js`, `case-note-deidentification.itest.js`, `case-note-workspace.itest.js` — **34/34 pass**.
- `node --check` on `mobile-routes.js`, `case-note-routes.js`: clean. No TODO/FIXME.

## Open tasks from the tracker

Both tasks (Case Noting, Calendar View) are `todo`. Case Noting's checklist (7 items) is entirely undone, but every item is a device-pilot verification step ("confirm pilot behaviour today", "test dictation end-to-end", "get Ann's sign-off") — not a backend code gap.

## Commits in this window touching it

None. The 17 commits since the 2026-12-05 audit are all invoicing/billing/calendar-UI work unrelated to this feature.

## Reason

The case-noting dictation API (with its AI/de-identification safeguards) and the calendar-read API are both built, guarded and fully tested. But this repository cannot prove the on-device pilot itself works — the mobile app's own screens live in a separate project outside this codebase, so there is no E2E spec or browser QA entry that could ever exercise this surface from here.

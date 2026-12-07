# Opa Mobile Companion

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **tab-unproven** (re-confirmed 2026-12-07 by re-reading the guards and re-running the tests fresh against commit `df80f88` — unchanged since 2026-12-05; applied loosely, since there is no "tab" in this codebase for the mobile app — see Reason)
- Addressed this window (real window: `9e4a09b..df80f88`, 133 commits since the 2026-12-06 audit): **yes** — `c1eaa12` (online blocks are never travel stops, `mobile-calendar.js`), `ff735c7` (the phone's travel list skips online blocks too, `mobile-routes.js`), and a new admin feature added to `case-note-routes.js` tonight (`37c1211`/`59e2afa`: the owner can approve, reassign or archive a leaver's unreviewed mobile case-note drafts, `/api/admin/leaver-case-notes*`, dated "7 Dec 2026" in the file's own header comment).
- Created (any located code): **yes** (backend API surface only)

## Located

- `backend/mobile-routes.js` — header documents it as the "thin, aggregated surface for the Opa Mobile Companion app"; `router.use('/api/mobile', requireAuth)` with strict `req.user.id`/own-therapist-profile scoping (narrower than the portal; a client can never select a therapist/practitioner scope) — self-scoped by design.
- `backend/case-note-routes.js` — mobile case-note-draft endpoints (`/api/mobile/case-note-drafts*`, `/api/mobile/ai/case-note*`), `requireAuth` + same self-scoping pattern. **New tonight**: `router.use('/api/admin/leaver-case-notes', requireAuth, requireRole('owner'))` (line 64) guards a new owner-only admin surface (list/approve/archive/reassign a leaver's unreviewed drafts) — correctly guarded, not a missing-guard finding.
- `backend/mobile-calendar.js`, `mobile-event-edit.js`, `mobile-notes-owing.js` — supporting modules for "Calendar View".
- Note: `backend/opa-routes.js` is **not** this feature — it is the unrelated in-portal "Opa" AI chat assistant, despite sharing the name.
- Frontend: none in `frontend/current/` — the mobile app's own screens are a separate project; this repo serves only the API surface. The new leaver-case-notes admin surface likewise has no portal UI located for it yet (API only).

## Tests

- Unit: `tests/mobile-calendar.test.js`, `mobile-event-edit.test.js`, `mobile-move.test.js`, `mobile-routes.test.js`, `case-note-routes.test.js`, `clinical-note-deidentify.test.js`, `clinical-note-provider.test.js` — all 7 suites run together tonight, **190/190 pass**.
- Integration (`DB_NAME=therapy_scheduler_audit`): `mobile-crm.itest.js`, `mobile-event-edit.itest.js`, `mobile-move.itest.js`, `case-note-approval-edit.itest.js`, `case-note-client-link.itest.js`, `case-note-deidentification.itest.js`, `case-note-workspace.itest.js` — **34/34 pass**, unchanged count — the new leaver-case-notes admin endpoints have no dedicated test file of their own yet in this located set.
- `node --check` on `mobile-routes.js`, `case-note-routes.js`: clean. No TODO/FIXME.

## Open tasks from the tracker

Both tasks (Case Noting, Calendar View) are `todo`. Case Noting's checklist (7 items) is entirely undone, but every item is a device-pilot verification step ("confirm pilot behaviour today", "test dictation end-to-end", "get Ann's sign-off") — not a backend code gap.

## Commits in this window touching it

`c1eaa12` (online = no travel, anywhere — online blocks are never stops on the calendar, the phone or the invoice), `ff735c7` (the phone's travel list skips online blocks too), `37c1211`/`59e2afa` (owner approves/reassigns/archives a leaver's unreviewed case notes; an approved note becomes final, a second review is refused 409). The remaining 130 commits in the window are invoicing/billing/timesheets/calendar-UI work unrelated to this feature.

## Reason

The case-noting dictation API (with its AI/de-identification safeguards) and the calendar-read API are both built, guarded and fully tested, and tonight added a correctly-guarded owner-only admin surface for leaver case notes. But this repository still cannot prove the on-device pilot itself works — the mobile app's own screens live in a separate project outside this codebase, so there is no E2E spec or browser QA entry that could ever exercise this surface from here.

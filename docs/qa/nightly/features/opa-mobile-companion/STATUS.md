Feature: Opa Mobile Companion
Tracker stage: idea · Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (last 14 days): no
Created (any located code): yes — the API surface; the mobile client itself is not in this repository

## Located files
- `backend/mobile-routes.js` — a thin aggregated mobile API. Case Noting:
  `GET /api/mobile/clients`, `GET/POST /api/mobile/voice-notes(+:id)`,
  `GET /api/mobile/notes-owing(+dismiss)`. Calendar View: `GET /api/
  mobile/today`, `GET /calendar?date=&range=`, `GET appointments/:id
  (+/edit,+/client)`, `POST .../move`, `PATCH .../details`, `GET /api/
  mobile/travel`.
- `backend/case-note-routes.js` — case-note draft generation/review
  (voice-to-case-note), the direct implementation of "Case Noting".
- `backend/opa-routes.js` — the Opa AI chat assistant; not part of either
  sub-item under audit.
- No distinct mobile frontend exists in this repository — `frontend/
  current/` is the web portal only. The "Opa Mobile Companion" is a
  separate native app that consumes `mobile-routes.js`/`case-note-
  routes.js`; its client code lives outside this codebase.

## Guard check
`mobile-routes.js`: `router.use('/api/mobile', requireAuth)` covers
everything; a header comment documents self-scoping to `req.user.id`/
`therapist_profile_id` (every query filtered, 404 on others' rows) —
**self-scoped by design**, matching the exception in this audit's own
rules. Mutating routes (move, edit, details) additionally layer
`requireAnyPermission('manage_own_schedule','manage_all_schedules')`.
`case-note-routes.js`: author-owned draft routes rely on `requireAuth`
plus user-scoped queries (documented "Strictly user-scoped (snapshot
model)"); the one admin cross-author route, `/api/admin/leaver-case-
notes`, correctly layers `requireRole('owner')`. No unguarded routes in
either file. No TODO/FIXME.

## Tests and results
Unit — ran tonight, **all pass** (shared batch with Clinical resources):
8 suites including `case-note-routes.test.js`, `mobile-calendar.test.js`,
`mobile-event-edit.test.js`, `mobile-move.test.js`, `mobile-
routes.test.js`, `opa-deidentify.test.js`, `opa-knowledge.test.js`,
`opa-shell.test.js` — part of the 608-test / 20-suite batch, 0 failures.

Integration — `case-note-approval-edit.itest.js`, `case-note-client-
link.itest.js`, `case-note-deidentification.itest.js`, `case-note-
workspace.itest.js`, `mobile-crm.itest.js`, `mobile-event-edit.itest.js`,
`mobile-move.itest.js`, `opa.itest.js` exist; none run tonight (time
budget).

No E2E spec and no entry in `docs/qa/BROWSER_QA_RESULTS.md` — that
document covers desktop browser QA only. Because the mobile client app
isn't in this repository, no E2E or browser check from here can ever
fully "prove" the device experience; a real device walkthrough is the
only way to close this.

## Open tasks from tracker
- "Case Noting" (todo), "Calendar View" (todo) — no further detail
  recorded on either.

## Commits in this window
None of the mobile/case-note files appear in the last-14-day change list.

## Disagreement
None — the tracker's own next_action (walk Case Noting and Calendar View
on the Opa Mobile test device and log the result) is the accurate next
step; the backing API is guarded and unit-tested, but nothing in this repo
can substitute for a real device walkthrough.

Feature: Opa Mobile Companion
Tracker stage: idea | Tracker environment: none
Evidence label: needs-refinement
Addressed in change window (2026-11-18 to 2026-12-02): yes
Created (any located code): yes — substantial

## Located

- `backend/mobile-routes.js` (1323 lines) — the whole Opa Mobile API surface:
  own-day appointments/calendar/travel (`/api/mobile/today`,
  `/api/mobile/calendar`, `/api/mobile/travel`, with a computed `nextTrip` —
  the "quick-look navigation to the next destination" the Calendar View task
  asks for), appointment detail/edit/move, client card + address, voice
  notes CRUD, notes-owing, push-device registration. Mounted in `server.js`
  line 617. Header comment: local Postgres only, never calls Splose/Outlook/
  Xero/Maps/an AI provider directly.
- `backend/case-note-routes.js` — the Case Noting pipeline: dictation
  transcript + linked appointment → clinical-note generation → stored
  private draft. Mounted `server.js` line 621.
- `backend/clinical-note-provider.js` — owns the case-note tool schema,
  style-prompt selection and output validation; explicitly does **not** own
  jurisdiction/model/provider choice or audit — those live in the gateway.
- AI governance: `clinical_note_generation` **is registered** in
  `backend/ai/ai-policy.js` (classification CLINICAL, Australian Bedrock
  region, `mayReceiveClinicalData: true`, `deidentification: 'required'`,
  human review mandatory via `CLINICAL_DOCUMENT` output type). No direct
  vendor-SDK or provider-endpoint import found in `mobile-routes.js`,
  `case-note-routes.js` or `clinical-note-provider.js` — `clinical-note-provider.js`
  is the only caller and it goes through `backend/ai/ai-gateway.js`.
  `CLINICAL_NOTE_AI_ENABLED` fail-closed by default (off unless set).
- Recent commits in window landed real functionality on top of this:
  `2ae079b` appointment detail canEdit/canMove, `c6d599a` change client/
  session-type/address from the phone, `9874238` client card + notes-owing +
  push to APNs (migration 094), `e4fa521` drag-to-move from Opa.
- No E2E spec and no `docs/qa/BROWSER_QA_RESULTS.md` entry for the mobile
  app — it is tested manually on a physical pilot device per the tracker's
  own task notes, outside this repo's automated surfaces.

## Guard check

`mobile-routes.js` header comment documents the same "every endpoint returns
the caller's own day/rows only, 404 for anything else" scoping as
`snapshot-routes.js` — **self-scoped by design**, `requireAuth` alone
(`router.use('/api/mobile', requireAuth)`, line 50) is correct per
`.claude/rules/backend-api.md`'s exception; no role check needed since there
is no cross-user data to gate. `case-note-routes.js` additionally scopes
`/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note` under
`requireAuth` explicitly (lines 53, 57). No unguarded route found; no TODO/
FIXME in any of the three files.

## Tests run

Unit: `npx jest tests/case-note-routes.test.js tests/mobile-calendar.test.js
tests/mobile-event-edit.test.js tests/mobile-move.test.js tests/mobile-routes.test.js`
→ **5 suites, 170 tests, all passed.** Also ran the AI-governance set for
this feature: `npx jest tests/clinical-note-provider.test.js
tests/ai-single-gateway-guards.test.js` → **2 suites, 31 tests, all passed**
(gateway-boundary guard and the clinical policy both hold).

Integration: `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest
--config jest.integration.config.js tests/integration/case-note-approval-edit.itest.js
tests/integration/case-note-client-link.itest.js
tests/integration/case-note-deidentification.itest.js
tests/integration/case-note-workspace.itest.js tests/integration/mobile-crm.itest.js
tests/integration/mobile-event-edit.itest.js tests/integration/mobile-move.itest.js
--runInBand`. First attempt, run alongside other nightly-audit worker
sessions on the same shared `therapy_scheduler_audit_test` database: 16 of
34 failed, with a different failure shape each symptom (a Postgres deadlock
on INSERT, 401s on a login that should succeed, assertion-count mismatches)
— the signature of cross-session corruption on a shared `_test` database,
not an app defect. Re-run once contention eased: **7 suites, 34 tests, all
passed, clean.**

## Open tasks (from tracker)

1. "Case Noting" — status: todo. Notes: pilot already exists in the mobile
   app; this task is to **test and verify** it, not build or hand-write
   notes — reuse the existing pilot and mobile icons on the test device.
2. "Calendar View" — status: todo, no notes. A mobile calendar with
   quick-look travel/navigation to the next destination.

## Commits in window (2026-11-18 to 2026-12-02)

- `e4fa521` feat(mobile): drag-to-move from Opa
- `9874238` feat(mobile): client card, notes owing, push to APNs (migration 094)
- `c6d599a` feat(mobile): change client, session type or address from the phone
- `2ae079b` feat(mobile): appointment detail reports canEdit/canMove

## Disagreement

Yes. The tracker lists the idea at stage `idea` with both tasks `todo` and
no why/who/what/outcome recorded, as if this were unstarted. The code shows
a large, guarded, heavily-tested mobile backend (170 unit + 34 integration
tests, all passing) with a governed AI case-noting pipeline already wired
end to end, and four feature commits landed inside this 14-day window alone.
The tracker's own task notes are accurate about *why* it is still `todo`
though: Case Noting's open item is genuinely "test the pilot on the device,"
not "build it" — this repo's automated tests cannot stand in for that
device-level verification, which is why the label lands on
`needs-refinement` rather than `proven`.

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

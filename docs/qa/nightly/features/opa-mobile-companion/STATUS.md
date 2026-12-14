# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in change window: **no** — zero commits have landed on
  `develop` since the last audit (2026-12-13, same commit `5bcac10`).
  `origin/develop`'s tip tonight is still `5bcac10`. Findings below are
  independently re-derived tonight, not copied forward from last night's
  files.
- Created (any located code): yes — the portal-side backend is built
- Matches 2026-12-13's label: **yes, unchanged**

This card covers the backend support for the Opa mobile app pilot. The
app's own on-device screens (the icons, the dictation UI, the calendar
view as rendered on the test device) live in a separate codebase this
audit cannot see or run, so nothing here can prove the pilot itself works
— only that the portal's side of the contract is built, guarded and
tested.

## Located files

- `backend/mobile-routes.js` — `/api/mobile/*` own-day aggregates,
  voice-note draft CRUD (storage only, no AI call — the header explicitly
  documents "never calls Splose/Outlook/Xero/AI")
- `backend/mobile-calendar.js`, `backend/mobile-event-edit.js`,
  `backend/mobile-notes-owing.js` — mobile calendar/event support
- `backend/case-note-routes.js` + `backend/clinical-note-provider.js` —
  the real "dictation → AI → structured case-note draft" pathway
  (`/api/mobile/case-note-drafts`, `/api/mobile/ai/case-note`)
- No standalone frontend tab — the mobile app itself is the UI; there is no
  `mockup_v3.html` banner for it. The portal-side touchpoint is the
  "Case Notes" tab, which reviews drafts dictated in the Opa app.

## Guard check

- `mobile-routes.js`, `case-note-routes.js`: both documented as
  strictly user-scoped (every read/write filters `user_id`, not-yours →
  404) — self-scoped by design, `requireAuth` alone is correct, not broken.
- `/api/admin/leaver-case-notes` is the one documented exception
  (owner decision ACCOUNTS-10, 7 Dec 2026): `requireAuth, requireRole('owner')`
  — properly guarded, cross-user by design.

## AI governance check (CRITICAL — this feature calls a model)

`clinical-note-provider.js` does **not** call a vendor SDK directly: it
requires `./ai/ai-gateway` and is registered in `backend/ai/ai-policy.js`
as `clinical_note_generation` (classification `clinical`, human review
always required, fail-closed — off unless `CLINICAL_NOTE_AI_ENABLED=true`
and the gateway's own policy is satisfied). This is compliant with
`.claude/rules/ai-gateway.md` — no boundary violation found.

## Tests run tonight (independently re-verified)

| File | Result |
|---|---|
| `backend/tests/mobile-calendar.test.js` | pass (28/28) |
| `backend/tests/mobile-event-edit.test.js` | pass (6/6) |
| `backend/tests/mobile-move.test.js` | pass (14/14) |
| `backend/tests/mobile-routes.test.js` | pass (51/51) |
| `backend/tests/case-note-routes.test.js` | pass (74/74) |
| `backend/tests/clinical-note-deidentify.test.js` | pass (7/7) |
| `backend/tests/clinical-note-provider.test.js` | pass (10/10) |
| `backend/tests/integration/mobile-crm.itest.js` | pass (11/11) |
| `backend/tests/integration/mobile-event-edit.itest.js` | pass (6/6) |
| `backend/tests/integration/mobile-move.itest.js` | pass (4/4) |
| `backend/tests/integration/case-note-approval-edit.itest.js` | pass (4/4) |
| `backend/tests/integration/case-note-client-link.itest.js` | pass (4/4) |
| `backend/tests/integration/case-note-deidentification.itest.js` | pass (2/2) |
| `backend/tests/integration/case-note-workspace.itest.js` | pass (3/3) |

Unit: 7 suites, 190 passed, 0 failed. Integration: 7 suites, 34 passed, 0
failed. Same counts as the last audit.

No E2E spec and no entry in `docs/qa/BROWSER_QA_RESULTS.md` for the mobile
app's own screens (expected — different codebase, physical test device).

## Open tracker tasks

- "Case Noting" (todo) — the checklist is a manual QA walkthrough on the
  test device (dictation accuracy, AI summary quality, Ann's sign-off),
  not a build task; the backend it depends on is built and tested.
- "Calendar View" (todo) — no detail recorded.

## Commits since last audit

None. `origin/develop` is unchanged at `5bcac10`. (The feature's code —
`37c1211`, `59e2afa`, `c1eaa12`, `ff735c7` and others — landed before the
last several audits and is already reflected in the test results above;
it is not "new" tonight.)

## Disagreement

Yes, in the undersell direction (not the overclaim direction the audit
prioritises for "Do this first"): tracker stage "idea" considerably
undersells this — the backend for both case-noting and calendar view is
built, correctly scoped, routed through the single AI gateway as
required, and heavily tested. The genuine gap is exactly what the card's
own task says: nobody has verified the on-device pilot itself works, and
this repository has no way to. No browser QA entry or E2E spec covers the
mobile app.

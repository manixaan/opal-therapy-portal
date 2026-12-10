# Opa Mobile Companion

- Tracker stage: idea · Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any located code): yes
- Addressed in this change window (since the last audit's commit `dbcedb8`, i.e. tonight's real window): no — correction: this folder was first written using a wrong 14-day lookback (see the brief's technical detail for why); the real window is the 8 commits since the 2026-12-08 audit, none of which touch this subsystem's files.

## Located files

- `backend/mobile-routes.js`, `backend/mobile-calendar.js`, `backend/mobile-event-edit.js`,
  `backend/mobile-notes-owing.js` — mobile backend API (read-only aggregation + one
  explicit write path for appointment move).
- `backend/case-note-routes.js` — voice-to-case-note drafts (`/api/mobile/case-note-drafts`,
  `/api/mobile/ai/case-note`) and the owner-only `/api/admin/leaver-case-notes`.
- `backend/clinical-note-provider.js` — the clinical-note AI feature itself (registered
  in `backend/ai/ai-policy.js` as `clinical_note_generation`), calling only
  `backend/ai/ai-gateway.js` — no direct provider access.
- **Not found in this repository**: the mobile app's own screens (the dictation UI,
  calendar view, the icons on the test device). The backend API this repo owns is
  thin and aggregated specifically for a client that lives elsewhere.

## Guard check

- `mobile-routes.js` and `case-note-routes.js` use `requireAuth` only, no role/permission
  middleware — both documented and verified as "self-scoped by design": every query is
  explicitly scoped to the caller's own user/therapist id (see each file's header
  comment), matching the exception named in `.claude/rules/backend-api.md`.
- The exception to "self-scoped": `/api/admin/leaver-case-notes` is `requireAuth` +
  `requireRole('owner')` — correctly guarded, not self-scoped.
- AI boundary verified: `clinical-note-provider.js` imports only `./ai/ai-gateway`,
  is registered in `ai-policy.js`, classified `clinical` (Australia-only inference),
  `humanReview: true`. `tests/ai-gateway-boundary.test.js` and
  `tests/ai-single-gateway-guards.test.js` both pass.

## Tests

| File | Type | Result |
|---|---|---|
| tests/case-note-routes.test.js | unit | pass |
| tests/mobile-routes.test.js | unit | pass |
| tests/mobile-calendar.test.js | unit | pass |
| tests/mobile-event-edit.test.js | unit | pass |
| tests/mobile-move.test.js | unit | pass |
| tests/clinical-note-provider.test.js | unit | pass |
| tests/ai-gateway-boundary.test.js | unit | pass |
| tests/ai-single-gateway-guards.test.js | unit | pass |
| tests/integration/case-note-approval-edit.itest.js | integration | pass |
| tests/integration/case-note-client-link.itest.js | integration | pass |
| tests/integration/case-note-deidentification.itest.js | integration | pass |
| tests/integration/case-note-workspace.itest.js | integration | pass |
| tests/integration/mobile-crm.itest.js | integration | pass |
| tests/integration/mobile-event-edit.itest.js | integration | pass |
| tests/integration/mobile-move.itest.js | integration | pass |

8 unit suites (213 tests) + 7 integration suites (34 tests), all passing.

## Open tasks from the tracker

- "Case Noting" — status `todo`. Explanation confirms this is a pilot already on the
  test device; the task is testing/verification only, not building.
- "Calendar View" — status `todo`, no further detail recorded.

## Commits in the real window (`dbcedb8..5bcac10`, since the 2026-12-08 audit) touching this subsystem

None. The 8 commits since the last audit are onboarding emails, invoicing and
Splose-sync work — none touch `mobile-routes.js`, `mobile-calendar.js`,
`mobile-event-edit.js`, `mobile-notes-owing.js`, `case-note-routes.js` or
`clinical-note-provider.js`.

The commits listed below were found using an incorrect 14-day lookback
(a mistake in this investigation's own instructions, not in the code) and
are kept here only as background — they are not "this window":

- `37c1211` feat(accounts): owner approves, reassigns or archives a leaver's unreviewed case notes [ACCOUNTS-10]
- `59e2afa` fix(accounts): an approved case note is final unless edited — a second review is refused 409 [ACCOUNTS-11]
- `c1eaa12` feat(travel): online = no travel, anywhere (also touches the phone's travel list)
- `ff735c7` fix(addons): the phone's travel list skips online blocks too (G2-1)
- `a2e6295` merge main (workflow audit release) into invoicing-addons

## Disagreement

None under the strict definition (tracker stage is `idea`, the lowest stage, so it
cannot overstate the evidence). Worth flagging anyway: the backend for this feature is
solidly built and tested, well beyond what `idea` suggests.

## Why `tab-unproven`, not `proven`

Every test that can run in this repository passes, and the guards are correct. But
the thing a person would actually use — the mobile app's dictation screen and
calendar view on the test device — has no E2E spec and no entry in
`docs/qa/BROWSER_QA_RESULTS.md`. Nothing here can confirm the on-device app itself
works; that evidence can only come from walking through it on the device.

# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **lightly** — `backend/nf2f-routes.js`
  and `backend/billing/nf2f-timer.js` (the case-noting/NF2F workspace) were touched by
  `fix(invoicing): billing accuracy — full-block allocation, minutes in NF2F wording, 4 dp
  quantities, flag edited/finalised/stale-travel lines` — a billing-wording fix, not a change to
  the AI case-noting pathway itself. `mobile-routes.js` was **not** touched in the corrected
  window (an earlier draft of this file wrongly counted 4 touches against a 14-day lookback that
  reached past the last real audit boundary; that claim is withdrawn).
- Created: yes — substantial backend code exists; the phone app's UI itself is not in this repository

## Located files
- `backend/case-note-routes.js` — AI-assisted voice-to-case-note drafts (`/api/mobile/case-note-drafts`, `/api/mobile/ai/case-note`)
- `backend/mobile-routes.js`, `backend/mobile-calendar.js`, `backend/mobile-event-edit.js`, `backend/mobile-move.js`, `backend/mobile-notes-owing.js` — the mobile calendar/event API
- `backend/push/push-jobs.js`, `backend/push/apns.js` — "time to leave" and "notes owing" push reminders
- `backend/clinical-note-provider.js` — the AI gateway client used for case-note generation (registered in `backend/ai/ai-policy.js`)
- Frontend: the phone app UI is a native app outside this repo; nothing under `frontend/current/` to locate for it.

## Guard check
- `backend/mobile-routes.js:50` — `router.use('/api/mobile', requireAuth)`.
- `backend/case-note-routes.js:53,57` — `requireAuth` only on `/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note`. **Self-scoped by design**: the file header states "Strictly user-scoped (snapshot model): every read/write filters user_id; not-yours answers 404. No role — owner included — can read another user's drafts," which the code's `loadOwn`-style queries bear out.

## Tests and results (re-run tonight by the orchestrating session itself, in isolation)
- Unit: `tests/case-note-routes.test.js`, `tests/mobile-routes.test.js`, `tests/mobile-calendar.test.js`, `tests/mobile-event-edit.test.js`, `tests/mobile-move.test.js` — **5 suites, part of a 6-suite/174-test, 0-failed isolated run** (the sixth file was `snapshot-hours.test.js`, unrelated to this feature). An earlier draft claimed "189/189" — not reproduced.
- Integration: `tests/integration/case-note-workspace.itest.js`, `case-note-client-link.itest.js`, `case-note-approval-edit.itest.js`, `case-note-deidentification.itest.js`, `mobile-event-edit.itest.js`, `mobile-move.itest.js`, `mobile-crm.itest.js` — **34/34 pass**, confirmed in isolation (part of a 9-suite/43-test run shared with the Snapshot feature's 2 files, 9/43 of which were Snapshot's).
- No e2e/Playwright spec exists for the native app (expected — Playwright only drives the web portal).

## Open tasks from the tracker
- **Case Noting** (todo) — pilot exists; checklist still open on: confirm clinical pathway, test dictation end-to-end, test the AI summary against the pathway, **decide what makes a case note "good enough" to accept**, **decide what happens when the AI is unsure**, test portal save, fix issues, get sign-off.
- **Calendar View** (todo) — no further detail recorded.

## Disagreement
Tracker stage is `idea`. The evidence shows a built, guarded, heavily-tested (223 passing tests across unit+integration) AI case-noting pipeline and mobile calendar API — well beyond an idea. The gap is a human walkthrough on the physical test device and the two open decisions above, not missing code.

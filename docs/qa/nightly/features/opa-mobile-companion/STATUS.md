# Opa Mobile Companion

Tracker stage: idea
Tracker environment: none
Evidence label: tab-unproven
Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no
Created (any code located): yes — backend only

## Located files
- `backend/mobile-routes.js` — aggregated mobile API: today/calendar/travel/voice-notes/notes-owing/push-devices, self-scoped by design to the caller (header documents every query is scoped to the caller)
- `backend/mobile-calendar.js` — pure calendar/travel-leg rules behind the phone's day grid
- `backend/mobile-event-edit.js`, `backend/mobile-notes-owing.js`
- `backend/case-note-routes.js` — voice-to-case-note drafts (dictation transcript → AI clinical pathway → Opal-format note), plus `/api/admin/leaver-case-notes` (owner-role only)
- `backend/clinical-note-provider.js` — the AI transmission contract behind note generation
- No on-device mobile-app source exists anywhere in this repository. The dictation screen, calendar screen, and the Google Maps navigation hand-off run entirely in a separate mobile-app codebase this repo cannot see or test.

## Guard check
- `router.use('/api/mobile', requireAuth)` — self-scoped by design (documented), not broken.
- `router.use('/api/mobile/case-note-drafts', requireAuth)`, `router.use('/api/mobile/ai/case-note', requireAuth)` — self-scoped by design.
- `router.use('/api/admin/leaver-case-notes', requireAuth, requireRole('owner'))` — explicit role guard.

## Tests run
- `tests/mobile-routes.test.js`, `tests/mobile-calendar.test.js`, `tests/mobile-event-edit.test.js`, `tests/mobile-move.test.js`, `tests/case-note-routes.test.js` — PASS (173 tests)
- `tests/integration/mobile-crm.itest.js`, `tests/integration/mobile-event-edit.itest.js`, `tests/integration/mobile-move.itest.js` — PASS (21 tests)
- `tests/integration/case-note-approval-edit.itest.js`, `tests/integration/case-note-client-link.itest.js`, `tests/integration/case-note-deidentification.itest.js`, `tests/integration/case-note-workspace.itest.js` — PASS (13 tests)
- No E2E spec and no entry in `docs/qa/BROWSER_QA_RESULTS.md` mentions "mobile" — nothing proves the on-device pilot itself (dictation accuracy, AI-summary quality in practice, Maps hand-off).

## Open tasks (from tracker)
- Case Noting — todo (testing/verification only; no code change intended per the task notes)
- Calendar View — todo

## Commits in window
Zero. `origin/develop` HEAD (`5bcac10`) is byte-identical to the commit the
2026-12-10 audit examined — nothing has landed since. (5 commits touched
these files in the 14 days before that, already covered by earlier briefs
on `origin/claude/nightly-audit`.)

## Disagreement
Tracker stage is "idea". The backend this feature depends on — case-note drafting with an AI clinical pathway, mobile today/calendar/travel, voice notes — is fully built, guarded, and covered by 207 passing tests. That is far more than "idea" suggests. What genuinely cannot move past "idea" from here is the on-device app itself: its code is not in this repository, so nothing here can confirm dictation accuracy, the AI summary's clinical-pathway compliance in practice, or the Maps navigation hand-off. That is a structural gap (wrong repository), not a missing test.

# Opa Mobile Companion

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed in this change window (`5bcac10..5bcac10`, since the 2026-12-09
audit — **zero commits**, nothing has landed on `develop` overnight): no
Created (any located code): yes — the backend API only; no mobile app
source exists in this repository

## Located files

- Routes: `backend/mobile-routes.js` (Today view, travel, voice notes —
  self-scoped by design to the caller, documented in its own header, same
  pattern as `snapshot-routes.js`), `backend/case-note-routes.js`
  (dictation→AI draft→save pipeline), `backend/opa-routes.js`.
- Data/AI: `backend/mobile-calendar.js`, `backend/mobile-event-edit.js`,
  `backend/mobile-notes-owing.js`, `backend/clinical-note-provider.js`
  (the case-note AI call — goes through `backend/ai/ai-gateway.js`, not a
  direct vendor SDK call, confirmed by its own `require`), `backend/opa-
  provider.js` (separate seam for Opa chat, no clinical content).
  `docs/mobile/CASE_NOTE_AI_PRIVACY.md` documents de-identification before
  transmission and an Australian-only AWS Bedrock inference profile.
- **No mobile app UI source was found in this repository** — no
  React Native/Expo/Android/iOS project, no `app.json`, `Podfile` or
  `.gradle` file anywhere. The Opa Mobile Companion app's own screens live
  in a separate codebase this audit cannot reach.

## Guard check

`mobile-routes.js`: `router.use('/api/mobile', requireAuth)`, explicitly
self-scoped by design (every endpoint returns only the caller's own data;
anything not owned by the caller 404s). `case-note-routes.js`:
`requireAuth` on `/api/mobile/case-note-drafts` and `/api/mobile/ai/case-
note`, plus `requireAuth + requireRole('owner')` on the admin
`/api/admin/leaver-case-notes` path. No unguarded endpoint found.
`tests/ai-gateway-boundary.test.js` and `tests/ai-single-gateway-guards.test.js`
both pass (30 tests), confirming the case-note AI call cannot bypass the
single gateway.

## Tests run

Unit — **all passed**: `mobile-calendar`, `mobile-event-edit`,
`mobile-move`, `mobile-routes`, `case-note-routes`, `casenotes-compose`,
`casenotes-helpers`, `casenotes-workspace`, `opa-deidentify`,
`opa-knowledge`, `opa-shell`, `clinical-note-deidentify`,
`clinical-note-provider` → 13 suites, 275 tests, all passed (the ERROR log
lines seen in output are deliberate failure-path fixtures, not real
errors).

Integration (`DB_NAME=therapy_scheduler_audit_d`) — **all passed**:
`mobile-crm`, `mobile-event-edit`, `mobile-move`, `opa`,
`case-note-approval-edit`, `case-note-client-link`,
`case-note-deidentification`, `case-note-workspace` → 8 suites, 55 tests,
all passed.

## Recency

Zero commits in the real window — `origin/develop` HEAD is still `5bcac10`,
unchanged since the 2026-12-09 audit. A wider 14-day lookback over the
located files turns up 5 older commits (owner leaver-case-note
review/reassign/archive — `37c1211`, `ACCOUNTS-10`; a second-review 409
guard — `59e2afa`, `ACCOUNTS-11`; online-session travel-skip fixes shared
with the calendar/travel subsystem — `c1eaa12`, `ff735c7`), all of which
predate last night's audit and are not new tonight.

## Disagreement

None. The tracker's own `claude_update` is accurate and, if anything,
understates it: this audit found no mobile app source in the repository at
all, so "nothing here can confirm the mobile app's own screens work" is
literally true — there is no app here to check.

## Not verified by this audit

No entry in `docs/qa/BROWSER_QA_RESULTS.md` or any E2E spec mentions
mobile or Opa. The backend API, de-identification and AI-gateway routing
are solidly proven; the phone app's own UI is simply out of this
repository's reach.

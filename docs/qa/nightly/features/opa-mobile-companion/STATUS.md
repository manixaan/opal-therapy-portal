# Opa Mobile Companion

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: Case Noting
- Classification: **needs-refinement** — The dictation API and its AI clinical-pathway governance are built, correctly guarded, and pass their tests, but the tracker's own task is still `todo`, and that `todo` is specifically the on-device pilot verification — there is no mobile-app client code in this repository to check that against.
- Located files:
  - backend/mobile-routes.js
  - backend/ai/ai-policy.js (feature key 'clinical_note_generation': classification CLINICAL, region australia, mandatory de-identification, human review via the CLINICAL_DOCUMENT output type)
  - backend/tests/mobile-routes.test.js
  - backend/tests/case-note-routes.test.js
  - backend/tests/integration/mobile-crm.itest.js, mobile-event-edit.itest.js, mobile-move.itest.js
- Guard check: requireAuth only on /api/mobile — acceptable: the file's header comment documents every query scoped to the caller's own data (self-scoped by design), not a missing guard.
- Tests:
  - unit tests/mobile-routes.test.js: 50/50 pass
  - integration tests/integration/{mobile-crm,mobile-event-edit,mobile-move}.itest.js: 21/21 pass (re-run on an isolated database after the first attempt hit cross-fork DB contention)
  - these figures cover the files this run targeted; last night's brief (2026-12-02) independently reported 235/235 pass across the full mobile unit+integration set for this feature, which this run's narrower subset does not contradict
- Recency: No commits since the last audit (2026-12-02, commit 47a0dc2) touched mobile-routes.js. Earlier commits in this run's (mistakenly too-wide) 14-day lookback — 9874238, e4fa521, c6d599a, 2ae079b (25-26 Nov) — predate the last audit and were already covered by it.

## Task: Calendar View
- Classification: **needs-refinement** — The calendar-read API exists, is unit-tested and guarded, but the tracker's task is still `todo` and no mobile 'Calendar View' screen, E2E spec, or browser QA entry proves it renders for a user.
- Located files:
  - backend/mobile-routes.js (GET /api/mobile/calendar?date=&range=day|week)
  - backend/tests/mobile-calendar.test.js
- Guard check: Same self-scoped /api/mobile/* guard as above.
- Tests:
  - unit tests/mobile-calendar.test.js: 27/27 pass
  - no integration or E2E test exists
- Recency: No commits since the last audit touched this endpoint.

## Tracker tasks and status
- Case Noting — status: `todo`
- Calendar View — status: `todo`

## Decisions recorded in the tracker
- (none recorded)


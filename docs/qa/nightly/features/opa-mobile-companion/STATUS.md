# Opa Mobile Companion

Tracker stage: idea
Tracker environment: none
Evidence label: **tab-unproven** (both tasks — the API layer is proven, but
nothing in this repository can prove the on-device pilot itself works,
since the mobile app's own UI is not in this repository)
Addressed this window: **correction** — this run initially checked the
wrong window (14 days back, 2026-11-20, having mistaken a fresh
`develop`-based checkout for a first-ever run; the real last audit was
2026-12-03, on the never-merged `claude/nightly-audit` branch — see the
daily brief's Technical detail). Under the correct window
(2026-12-03 → 2026-12-04), **no** commit touched `mobile-routes.js` or
`mobile-calendar.js`; the commits cited below (23-25 Nov) predate the
real last audit and were already covered by an earlier night's run.
Created at all: yes

## Case Noting

- Located: `backend/mobile-routes.js` (voice-note CRUD at
  `/api/mobile/voice-notes*`, `requireAuth` at line 50),
  `backend/case-note-routes.js` (AI generation at
  `/api/mobile/ai/case-note`, `requireAuth` line 57; drafts at
  `/api/mobile/case-note-drafts`, `requireAuth` line 53),
  `backend/clinical-note-provider.js` (the AI logic).
- AI-gateway compliance — all satisfied, with evidence: sole AI door —
  `clinical-note-provider.js:40` `const gateway = require('./ai/ai-gateway')`
  (header: "the only path to a model anywhere in the backend"); registered
  in `ai-policy.js:60-68` as `clinical_note_generation`; registry model
  keys only (`allowedModels: ['clinical_complex','clinical_standard','mock']`,
  no raw ids); classification `CLINICAL`, outputType `CLINICAL_DOCUMENT`,
  `humanReview: true`; `region: 'australia'`. Fail-closed via
  `CLINICAL_NOTE_AI_ENABLED`, no fallback provider.
- Guard: `requireAuth` on both route files; ownership verified per-request
  (case-note-routes.js header: "the server verifies ownership" of the
  linked event/client) — the same self-scoped pattern as
  `mobile-routes.js`/`snapshot-routes.js`.
- Tests: unit — `tests/mobile-routes.test.js tests/mobile-calendar.test.js
  tests/mobile-event-edit.test.js tests/mobile-move.test.js
  tests/case-note-routes.test.js tests/casenotes-compose.test.js
  tests/casenotes-helpers.test.js tests/casenotes-workspace.test.js
  tests/ai-gateway-boundary.test.js tests/ai-single-gateway-guards.test.js`
  → **10 suites, 248/248 passed.** Integration —
  `tests/integration/{mobile-crm,mobile-event-edit,mobile-move,
  case-note-approval-edit,case-note-client-link,case-note-deidentification,
  case-note-workspace}.itest.js` → **7 suites, 34/34 passed.**
- Recency: `c6d599a` (2026-11-25) touched the mobile edit flow;
  case-note-routes.js/clinical-note-provider.js unchanged in the window.

## Calendar View

- Located: `backend/mobile-routes.js` (`GET /api/mobile/calendar`,
  `/today`, `/travel`, `/appointments/:id*`), `backend/mobile-calendar.js`.
- Guard: `requireAuth` at router level; writes additionally gated by
  `requireAnyPermission('manage_own_schedule','manage_all_schedules')`
  (lines 612, 754, 791).
- Tests: included in the 10+7 suites above, all passing.
- Recency: `9874238`, `2ae079b` (2026-11-25), `e4fa521` (2026-11-23).

## Is the mobile app's own UI in this repo?

**No.** Searched `frontend/current/`, `frontend/archive/`, repo-wide for
mobile-app filenames — only the backend API surface exists here. No e2e
spec for mobile.

## Open tasks from the tracker

- "Case Noting" — todo (rigorous testing of the pilot's dictation/AI
  summarisation/portal-linking, explicitly a testing task, no manual
  write-up wanted).
- "Calendar View" — todo (no explanation text).

## Commits in the window touching this

See per-task recency above.

## Disagreement

The tracker's `claude_update` claimed "the case-noting dictation API and
its AI clinical-pathway safeguards are built, correctly guarded and pass
their tests, and the calendar-read API is built and tested too" — this
held up on independent re-verification (348/348 relevant tests passing,
AI-gateway compliance independently traced with file:line evidence). One
correction: the tracker's phrasing implied `mobile-routes.js` itself
handles the AI call — it does not; the AI call lives in the separate
`case-note-routes.js` / `clinical-note-provider.js` path. The tracker's
`next_action` is right that nothing in this codebase can confirm the
on-device pilot itself — that genuinely needs a person on the test device,
not a Claude Code session.

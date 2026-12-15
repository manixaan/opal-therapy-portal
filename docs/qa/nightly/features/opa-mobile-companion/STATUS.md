# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window (since 2026-12-01): yes
- Created (any code located): yes

## Located files

- `backend/mobile-routes.js` — requireAuth on `/api/mobile`; self-scoped by
  design (header documents every endpoint scoped to the caller's own data —
  qualifies for the "self-scoped" exception, same as `snapshot-routes.js`)
- `backend/mobile-calendar.js` — pure day-grid / drag-to-move rules, no DB
- `backend/mobile-event-edit.js`, `backend/mobile-notes-owing.js`
- `backend/case-note-routes.js` — voice-to-case-note for Opa Mobile;
  `requireAuth` on `/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note`;
  `requireRole('owner')` on `/api/admin/leaver-case-notes`
- `backend/clinical-note-provider.js` — routes the AI call through
  `backend/ai/ai-gateway.js` (compliant with the single-gateway rule)
- No frontend tab: this is a native mobile app outside this repository. The
  portal backend is the only part that can be verified from here.

## Tests

- Unit (5 suites, 173 tests): `tests/case-note-routes.test.js`,
  `tests/mobile-calendar.test.js`, `tests/mobile-event-edit.test.js`,
  `tests/mobile-move.test.js`, `tests/mobile-routes.test.js` — **all pass**
- Integration (7 suites, 34 tests): `tests/integration/mobile-crm.itest.js`,
  `mobile-event-edit.itest.js`, `mobile-move.itest.js`,
  `case-note-approval-edit.itest.js`, `case-note-client-link.itest.js`,
  `case-note-deidentification.itest.js`, `case-note-workspace.itest.js` —
  **all pass**

## Open tasks from the tracker

- Case Noting — todo
- Calendar View — todo

## Commits in the window touching this feature

- `a2e6295` merge main (workflow audit release) into invoicing-addons
- `ff735c7` fix(addons): the phone's travel list skips online blocks too
- `c1eaa12` feat(travel): online = no travel, anywhere
- `37c1211` feat(accounts): owner approves, reassigns or archives a leaver's unreviewed case notes [ACCOUNTS-10]
- `59e2afa` fix(accounts): an approved case note is final unless edited [ACCOUNTS-11]

## Disagreement

Tracker stage is `idea` with both tasks `todo`. The evidence shows the
opposite problem to the usual one: this is a fully built, guarded, tested,
and AI-gated backend — far ahead of what the tracker stage suggests. The one
genuinely open question (also the one the tracker's own earlier note already
flagged) is that nobody has verified the on-device app itself.

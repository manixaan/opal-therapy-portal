# Opa Mobile Companion

Tracker stage: idea · Tracker environment: none
Evidence label: **proven**
Addressed since the last audit (2026-12-26): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/mobile-routes.js` — thin, user-scoped mobile API (today view, calendar, appointments, voice-note CRUD, push devices). Header documents the self-scoped model; `requireAuth` at the router level.
- `backend/mobile-calendar.js`, `backend/mobile-event-edit.js`, `backend/mobile-notes-owing.js` — Calendar View support.
- `backend/case-note-routes.js` — AI case-noting: dictation → `backend/clinical-note-provider.js` → `backend/ai/ai-gateway.js` (confirmed sole caller, re-checked tonight). `requireAuth, requireRole('owner')` on the admin case-note-review routes.
- No frontend tab in `mockup_v3.html` — this is a separate native mobile app, not a portal tab, so the "browser/E2E covers the tab" clause of `proven` doesn't apply the same way here (established convention, carried forward from prior nights).

## Guard check
Pass. Self-scoped by design (headers document every query filtered to the caller's own `user_id`/owned event); admin case-note-review additionally `requireRole('owner')`.

## Tests and results (re-run fresh tonight)
- `npx jest tests/mobile-routes.test.js tests/mobile-calendar.test.js tests/mobile-event-edit.test.js tests/mobile-move.test.js tests/case-note-routes.test.js` → **5 suites, 173 passed**
- Integration (mobile-crm, mobile-event-edit, mobile-move, case-note-approval-edit, case-note-client-link, case-note-deidentification, case-note-workspace): part of tonight's full `npm run test:integration` weekly run rather than separate per-file invocations — see Technical detail.
- AI-gateway boundary re-confirmed: no direct vendor-SDK import found in any located file.

## Open tracker tasks
- Case Noting — todo (a manual device-pilot checklist, not coding work)
- Calendar View — todo (empty placeholder)

## Commits in the window
None since the last audit (2026-12-26); none since 2026-12-17.

## Disagreement with tracker
None. This confirms the established "proven" classification again — the remaining step is the tracker's own manual walkthrough on the physical Opa Mobile test device, not a code gap.

## Note for whoever runs the integration suite
The mobile/case-note integration test files share a process-wide per-IP login rate limiter (10 attempts/15 min in `auth.js`). Running several back-to-back in one `--runInBand` invocation can produce spurious 401s — not a real regression.

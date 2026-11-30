# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- Case Noting: backend/case-note-routes.js (/api/mobile/case-note-drafts, legacy alias /api/mobile/ai/case-note); backend/clinical-note-provider.js (the only caller of a model — requires ./ai/ai-gateway and ./ai/deidentify, never a vendor SDK); registered in backend/ai/ai-policy.js as clinical_note_generation (classification CLINICAL, output type CLINICAL_DOCUMENT, mayReceiveClinicalData true).
- Calendar View: backend/mobile-calendar.js, mobile-event-edit.js, mobile-notes-owing.js, wired into mobile-routes.js.

## Guard check
Both: router.use('/api/mobile/...', requireAuth) only, but each file's header comment documents strict user-scoping ("not-yours answers 404, no role — owner included — can read another user's drafts") — matches the CLAUDE.md self-scoped-by-design exception by name (mobile-routes.js is named in the rule itself). Not broken.

## Tests and results
- Unit: ai-gateway-boundary.test.js, ai-single-gateway-guards.test.js, case-note-routes.test.js, clinical-note-deidentify.test.js, clinical-note-provider.test.js, mobile-calendar.test.js, mobile-event-edit.test.js, mobile-move.test.js, mobile-routes.test.js -> 217/217 PASS (9 suites).
- AI-gateway boundary confirmed clean: clinical-note-provider.js never imports a vendor SDK; metadata (client, address, billing) sourced from the linked event/Splose record, never model output; fail-closed on unconfigured/failed provider; audit events carry ids/counts only, never note content.

## Browser / E2E evidence
None. No e2e spec names mobile or case-note; no entry in docs/qa/BROWSER_QA_RESULTS.md. docs/mobile/ holds design/contract docs only, no device-walkthrough log.

## TODO/FIXME found
None found.

## Open tasks (from tracker)
- Case Noting — todo
- Calendar View — todo

## Commits in the change window touching this feature
- (none since `400eee8`) — the ~20 mobile/case-note commits noted below all predate the last audit. Nothing new for this card tonight.

## Disagreement with tracker
None — tracker stage "idea" and the prior next_action ("walk the Case Noting checklist on the test device") already match this finding precisely. Confirmed unchanged tonight.

_Last updated by nightly audit: 2026-11-30_

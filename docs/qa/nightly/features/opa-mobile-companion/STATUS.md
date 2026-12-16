# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven** (API side; see caveat below)
- Addressed in this change window (since 2026-12-02): partially (an
  adjacent owner-only feature on the same route file, not the dictation
  path itself)
- Created at all (any located code): yes

## Located files

**Case Noting (AI dictation)** — `backend/case-note-routes.js` (mounted
`/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note`),
`backend/clinical-note-provider.js` (AI gateway caller),
`backend/mobile-routes.js` (general mobile surface). No frontend file —
the mobile app is a separate client not in this repository.

**Calendar View** — `backend/mobile-calendar.js` (pure rule functions:
`canMoveEvent`, `checkMove`, `buildTravelLegs`), wired into
`backend/mobile-routes.js`.

## AI gateway compliance (CLINICAL / CRITICAL level)

`clinical-note-provider.js:44` requires `./ai/ai-gateway` — the sole
door — and calls `gateway.generate({...})` at line 204; no direct vendor
SDK import. `backend/ai/ai-policy.js:60-74` registers
`clinical_note_generation` with `classification: CLINICAL`,
`outputTypes: [CLINICAL_DOCUMENT]`, `allowedModels` as registry keys
(never raw model ids), `region: 'australia'`,
`deidentification: 'required'`, `auditCategory: 'clinical_documentation'`.
Audit recording itself lives inside `ai-gateway.js` per CLAUDE.md (not
independently re-verified in this pass — out of scope for a locate/guard
check; would need its own CRITICAL-level read of `ai-gateway.js` and
`ai-audit.js`).

## Guard check

`case-note-routes.js:56,60` — `requireAuth` only on
`/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note`, but the
file header (lines 3-39) documents strict user-scoping (every read/write
filters `user_id`; not-yours answers 404), with one named, dated
exception: `/api/admin/leaver-case-notes` (line 64) correctly adds
`requireRole('owner')`, tracing to a specific owner decision (ACCOUNTS-10,
7 Dec 2026). Genuinely verified self-scoped-by-design, not just asserted.

`mobile-routes.js:50` — `requireAuth` only; header (lines 3-29)
documents deliberately narrower per-caller-day scoping than the portal
(no therapist-scope selection by the client) — consistent self-scoped
design.

## Tests

- Unit: **passed** (part of an 8-file/217-test batch) —
  `case-note-routes.test.js`, `mobile-calendar.test.js`,
  `mobile-routes.test.js`, `mobile-move.test.js`,
  `mobile-event-edit.test.js`.
- Integration: **passed** (part of a 9-file/43-test batch) —
  `case-note-approval-edit.itest.js`, `case-note-client-link.itest.js`,
  `case-note-deidentification.itest.js`, `case-note-workspace.itest.js`,
  `mobile-crm.itest.js`, `mobile-event-edit.itest.js`, `mobile-move.itest.js`.
- No E2E spec and no browser-QA entry — expected, since the mobile
  companion app is a separate client not hosted in this repository, so
  there is no portal tab to browser-test.

## Open tasks from the tracker

- todo — Case Noting: "Ann will walk through Case Noting on the Opa
  Mobile test device" — a device walkthrough, not a code gap.
- todo — Calendar View: same, device walkthrough.

## Commits in the window touching this

`case-note-routes.js` changed twice in-window; one commit explicitly
"Owner decision 7 Dec 2026. New owner-only endpoints in case-note-routes.js"
(+220 lines) — the leaver-case-notes admin feature, adjacent to but not
the dictation path itself. `clinical-note-provider.js` untouched this
window. `mobile-routes.js` (+4) and `mobile-calendar.js` (+2) changed
in-window with only generic diffstat lines, no commit message naming
either specifically.

## Disagreement note

None — the tracker's own next_action correctly identifies the remaining
step as a device walkthrough, not a code gap; the code, guards and AI
governance are already in place and tested.

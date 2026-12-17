# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven** (API side; see caveat below)
- Addressed in this change window (since 2026-12-16): no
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

`clinical-note-provider.js` requires `./ai/ai-gateway` — the sole door —
and calls `gateway.generate({...})`; no direct vendor SDK import.
`backend/ai/ai-policy.js` registers `clinical_note_generation` with
`classification: CLINICAL`, `outputTypes: [CLINICAL_DOCUMENT]`,
`allowedModels` as registry keys (never raw model ids), `region:
'australia'`, `deidentification: 'required'`, `auditCategory:
'clinical_documentation'`.

## Guard check

`case-note-routes.js` — `requireAuth` only on
`/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note`, but the
file header documents strict user-scoping (every read/write filters
`user_id`; not-yours answers 404), with one named, dated exception:
`/api/admin/leaver-case-notes` correctly adds `requireRole('owner')`.
Genuinely self-scoped-by-design, not just asserted.

`mobile-routes.js` — `requireAuth` only; header documents deliberately
narrower per-caller-day scoping than the portal — consistent self-scoped
design.

## Tests (re-run tonight)

- Unit: **passed** — `case-note-routes.test.js`, `mobile-calendar.test.js`,
  `mobile-routes.test.js`, `mobile-move.test.js`, `mobile-event-edit.test.js`
  (ran together with `security.test.js` and `snapshot-hours.test.js`:
  7 suites, 189 tests, all passed).
- Integration: **passed** — `case-note-approval-edit.itest.js`,
  `case-note-client-link.itest.js`, `case-note-deidentification.itest.js`,
  `case-note-workspace.itest.js`, `mobile-crm.itest.js`,
  `mobile-event-edit.itest.js`, `mobile-move.itest.js` (ran together with
  the two snapshot integration files: 9 suites, 43 tests, all passed).
- No E2E spec and no browser-QA entry — expected, since the mobile
  companion app is a separate client not hosted in this repository, so
  there is no portal tab to browser-test.

## Open tasks from the tracker

- todo — Case Noting: a device walkthrough on the Opa Mobile test device,
  not a code gap.
- todo — Calendar View: same, device walkthrough.

## Commits in the window touching this

None of `case-note-routes.js`, `clinical-note-provider.js`,
`mobile-routes.js`, `mobile-calendar.js` appear in the 1-day change list
(since 2026-12-16). Only `backend/scripts/import-induction-packs.js`,
`backend/server.js`, and two integration test files changed this window
(induction-refresh and invoicing-resend-guard work), none of it on this
feature's path.

## Disagreement note

None — the tracker's own next_action correctly identifies the remaining
step as a device walkthrough, not a code gap; the code, guards and AI
governance are already in place and tested.

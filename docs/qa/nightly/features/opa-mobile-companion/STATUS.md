# Opa Mobile Companion

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** proven
**Addressed this window:** no (no commits to the located files in the last 14 days)
**Created (any code exists):** yes

## Located

- Routes: `backend/mobile-routes.js` (mounted `/api/mobile`, `backend/server.js:619`); AI case-note generation in `backend/case-note-routes.js` (`/api/mobile/case-note-drafts`, deprecated alias `/api/mobile/ai/case-note`)
- Data access: `backend/mobile-calendar.js`, `backend/mobile-notes-owing.js`, `backend/mobile-event-edit.js`, `backend/clinical-note-provider.js` (AI provider wrapper)
- Frontend: none — this is a separate native/mobile client, not a `mockup_v3.html` tab. The portal's own Case Notes tab only reviews drafts the mobile app dictated.

## Guard check

Pass. `router.use('/api/mobile', requireAuth)`; every read is scoped to the
signed-in user ("self-scoped by design" per the file's own header comment,
matching the documented exception for personal-data routers). Writes
(`/move`, `/details`) additionally require
`requireAnyPermission('manage_own_schedule','manage_all_schedules')`.
`case-note-routes.js` requires `requireAuth` on the drafts/AI paths and
`requireRole('owner')` on `/api/admin/leaver-case-notes`.

## AI boundary

Pass. `clinical-note-provider.js` requires `./ai/ai-gateway` (not a vendor
SDK) and the feature is registered in `backend/ai/ai-policy.js` as
`clinical_note_generation`. The old stateless `/api/mobile/ai/case-note` path
was deliberately superseded by the governed `/case-note-drafts/generate` path
(documented in a comment block at `case-note-routes.js:1309-1325`).

## Tests and results

- `node --check`: clean on all 6 located backend files.
- Unit — `backend/tests/mobile-calendar.test.js`, `mobile-event-edit.test.js`,
  `mobile-move.test.js`, `mobile-routes.test.js`, `case-note-routes.test.js`:
  **all pass** (part of the weekly full unit run — 261/262 suites passed;
  the one unrelated failure is `onboarding-document-reader.test.js`, a
  missing-dependency issue, see the morning brief).
- Integration — `backend/tests/integration/mobile-crm.itest.js`,
  `mobile-event-edit.itest.js`, `mobile-move.itest.js`,
  `case-note-approval-edit.itest.js`, `case-note-client-link.itest.js`,
  `case-note-deidentification.itest.js`, `case-note-workspace.itest.js`:
  **all pass** (weekly full integration run: 108/109 suites passed
  overall; the one failure, `readonly-and-hardening.itest.js`, is unrelated
  — see Professional Development's STATUS.md).

## TODO/FIXME

None found in the located files.

## Open tracker tasks

- "Case Noting" — `todo`. Entirely a manual device-testing checklist (dictation
  accuracy, clinical-pathway adherence, Ann's sign-off) — not something a
  Claude Code session can complete; the code and automated tests behind it
  already exist and pass.
- "Calendar View" — `todo`, no checklist recorded.

## Commits in the change window touching this feature

None of the located files changed in the last 14 days.

## Disagreement

None. Tracker stage is `idea`, which claims nothing built; the evidence
(a built, guarded, AI-boundary-compliant, well-tested feature) exceeds the
stage, but per the audit rule a disagreement is only flagged when the
*tracker* overclaims — it does not here.

## Why `proven`

Code located, guarded, AI-governed, and exercised by passing unit and
integration tests. This feature has no `mockup_v3.html` tab (it is a
separate mobile client), so the "for a tab" browser/E2E clause in the
`proven` definition does not apply — the tracker's own next_action (a
manual device walkthrough) is the only remaining step, and it cannot be
run by a Claude Code session.

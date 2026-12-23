# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed since the last audit (2026-12-22): no
- Created (any code exists): yes

## Located files

- `backend/mobile-routes.js` — mounted `/api/mobile`, self-scoped by design per its own header
  comment (every endpoint scoped to the caller's own `user_id`/`therapist_profile_id`), with
  `router.use('/api/mobile', requireAuth)` at the router level.
- `backend/case-note-routes.js` — `/api/mobile/case-note-drafts`, `/api/mobile/ai/case-note`; adds
  `requireAuth` + `requireRole('owner')` on the admin case-note-review routes.
- `backend/clinical-note-provider.js` — the AI case-noting path.

## AI boundary

`mobile-routes.js` explicitly states it never calls any AI provider directly. Case-noting AI goes
through `backend/clinical-note-provider.js` → `backend/ai/ai-gateway.js` only (confirmed, no direct
SDK import). `clinical_note_generation` is a registered `ai-policy.js` feature (classification
CLINICAL, de-identification required). Audit metadata is ids-only — no transcript content is logged.

## Tests and results

- Unit: `tests/mobile-routes.test.js`, `case-note-routes.test.js`, `mobile-calendar.test.js`,
  `mobile-event-edit.test.js`, `mobile-move.test.js` → **173/173 pass**.
- Integration (run individually — running 3+ together trips a per-IP login rate limiter, a
  test-harness artifact, not a defect): `mobile-crm.itest.js` (11), `mobile-event-edit.itest.js` (6),
  `mobile-move.itest.js` (4), `case-note-approval-edit.itest.js` (4), `case-note-client-link.itest.js`
  (4), `case-note-deidentification.itest.js` (2), `case-note-workspace.itest.js` (3) — **all pass**
  (34/34).

## Open tasks from the tracker

"Case Noting" — a manual device-pilot test checklist (dictation accuracy, AI summary quality,
sign-off), all `todo` but not coding work. "Calendar View" — empty placeholder task.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

None. No commit since 2026-12-09 touches `mobile-routes.js`, `case-note-routes.js`, or
`clinical-note-provider.js`.

## Disagreement

No — confirms the tracker's prior "proven" claim. This is a separate mobile app, not a portal tab, so
the "browser/E2E covers the tab" clause of the `proven` definition doesn't apply the same way; the
only remaining step is the tracker's own manual device walkthrough.

## Note for whoever runs the integration suite

The mobile/case-note integration test files share a process-wide per-IP login rate limiter
(`auth.js`, 10 attempts/15 min). Running several of them back-to-back in one `--runInBand` invocation
can produce spurious 401s — not a real regression.

# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven** (for WHODAS 2.0, the one built instrument —
  see note below on the "Assessment Review" task)
- Addressed in change window (since 2026-11-18): no — no commits touched the
  located files
- Created: yes — WHODAS 2.0 is built, flag-gated and guarded

## Located files

- `backend/whodas-routes.js` (mounted at `/api/whodas`), `backend/whodas/`
  (template registry, scoring, field maps). Every route 404s unless
  `ENABLE_WHODAS_ASSESSMENT === 'true'` (`backend/feature-flags.js`,
  `isWhodasAssessmentEnabled()`); template/field-map integrity is verified at
  boot in `backend/server.js`.
- `backend/assessments-routes.js` (mounted at `/api/assessments`) — the
  catalogue/history/share framework that lists WHODAS alongside not-yet-built
  instruments; deliberately not feature-gated so it can report an instrument
  as switched off.
- Frontend: `frontend/current/whodas.js` (`?v=5`), `frontend/current/assessment.js`
  (`?v=3`). No standalone "Assessment" tab banner — the UI mounts per-client
  into `#assessment-root` / `#whodas-root` (see `mockup_v3.html` ~line 21550,
  28537), reached from a client's record.

## Guard check

Both routers pass. `router.use('/api/whodas', requireAuth)` plus per-route
`requireClinicalRead`/`requireClinicalWrite`; same pattern on
`/api/assessments`. WHODAS additionally feature-flags every route before the
auth check. No unguarded route found. `node --check` clean.

## Tests run

Unit (all pass):
- `tests/assessment-catalogue.test.js`, `assessment-surface-guards.test.js`,
  `whodas-external-completion.test.js`, `whodas-frontend-guards.test.js`,
  `whodas-scoring.test.js`, `whodas-templates.test.js` — 484/484

Integration (DB_NAME=therapy_scheduler_audit):
- `tests/integration/whodas.itest.js` — 53/53 pass.
- `tests/integration/assessments.itest.js` — 28/28 pass.

Both integration files passed cleanly on the one run each (no flakiness
observed here, unlike the Report Templates feature tonight).

## Open tasks from the tracker

- "Assessment Review" — todo. Notes (quoted verbatim): "We've created a
  series of assessments inside the Assessment tab, of which WHODAS 2.0 is
  the only one that has actually been currently configured. There are heaps
  of other assessments that are pending or to be confirmed. It is Ann's job
  to analyse which ones to remove, and to find the originals for the ones
  that we need to include, and to provide those originals for Anthony or
  Pauly to add into the portal as an interactive workflow."
  This is a human curation task, not something a test run or code change can
  satisfy. The coding-relevant slice — whether WHODAS 2.0 itself is actually
  built — is covered above: it is built, guarded and tested.

## Commits in the window

None — `git log --since="2026-11-18"` finds no commits touching
`whodas-routes.js`, `whodas/`, `assessments-routes.js`, `assessments/`,
`whodas.js` or `assessment.js`.

## Disagreement

Tracker stage `idea` reads as "not started," but WHODAS 2.0 is fully built,
flag-gated, guarded, and has 484 passing unit tests plus 81 passing
integration tests. The tracker understates the actual build state. The one
genuine gap is proof: no entry in `docs/qa/BROWSER_QA_RESULTS.md` and no
`e2e/tests/` spec shows a real completed WHODAS assessment end-to-end.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.

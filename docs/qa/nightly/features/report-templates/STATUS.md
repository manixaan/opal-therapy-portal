# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in change window (since 2026-11-18): no — no commits touched the
  located files
- Created: yes — all three generation flows are built and guarded

## Located files

- **FCA** — `backend/fca-routes.js` (mounted at `/api/fca` in `backend/server.js`),
  data/engine under `backend/fca/`. Frontend: `frontend/current/fca.js`
  (`?v=5` in `mockup_v3.html`).
- **Progress Letter** — `backend/letter-routes.js` (mounted at `/api/letters`),
  shares the FCA composition engine, pointed at the progress-note-letter
  template. Frontend: `frontend/current/letter.js` (`?v=2`).
- **Client Agreement Form** — this is the NDIS Service Agreement, generated
  via the Resource Hub → Templates capability: `backend/templates-routes.js`
  (mounted at `/api/templates`) + `backend/templates/service-agreement-map.js`
  (field map for `service-agreement-v2.2.docx` under
  `backend/service-agreements/templates/`). Frontend: `frontend/current/templates.js`
  (`?v=10`).

## Guard check

All three pass. Every route sits behind `router.use('/api/<x>', requireAuth)`
plus a per-route `requireClinicalRead`/`requireClinicalWrite` (FCA, Letters)
or `requireTemplateRead`/`requireTemplateWrite` (Templates). No unguarded
route found. `node --check` clean on all four files.

## Tests run

Unit (all pass):
- `tests/fca-docx-engine.test.js`, `fca-frontend-helpers.test.js`,
  `fca-preview-lifecycle.test.js`, `fca-preview-pages.test.js`,
  `fca-resolve-scalars.test.js`, `fca-wizard-behaviour.test.js` — 257/257
- `tests/letter-docx-engine.test.js`, `letter-frontend-helpers.test.js`,
  `letter-template-map.test.js` — 159/159
- `tests/templates-appendices.test.js`, `templates-clinical-maps.test.js`,
  `templates-export-boundary.test.js`, `templates-frontend-guards.test.js`,
  `templates-routes.test.js`, `templates-service-agreement-map.test.js` — 210/210

Integration (DB_NAME=therapy_scheduler_audit):
- `tests/integration/fca-reports.itest.js` — 41/41 pass on a clean run.
- `tests/integration/progress-note-letters.itest.js` — 55/55 pass on a clean
  run.
- `tests/integration/templates.itest.js` — 27/27 pass on a clean run.

**Flakiness note:** all three integration files failed intermittently on
repeated runs tonight (login 401s on the first `fca-reports` attempt; a 500
on `/generate` and a later 401 on `progress-note-letters`; mixed 401/201
failures on `templates`), each time on a *different* test within the file,
and each passed cleanly on a subsequent run with no code change in between.
This reads as sandbox-level flakiness (load/timing), not a deterministic
regression — but it recurred across all three files tonight and is worth a
second look if it keeps happening on later nights.

## Open tasks from the tracker

- FCA — todo, no notes
- Progress Letter — todo, no notes
- Client Agreement Form — todo, no notes

## Commits in the window

None — `git log --since="2026-11-18"` finds no commits touching
`fca-routes.js`, `fca/`, `letter-routes.js`, `templates-routes.js`,
`templates/`, or `service-agreements/`.

## Disagreement

Tracker says stage `idea` with all three tasks `todo`, which reads as "not
started." The evidence says otherwise: all three generation flows are fully
built, properly guarded, and have passing unit + integration coverage. The
only real gap is that nobody has proven a real downloaded file through the
browser or an E2E spec — `docs/qa/BROWSER_QA_RESULTS.md` has no FCA/Letter/
Template entry, and `e2e/tests/` has no matching spec. The tracker
understates how built this already is.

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

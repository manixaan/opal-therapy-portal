# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **no** — not touched
  (`assessment-surface-guards.test.js` is bumped incidentally by many unrelated frontend
  commits in this window — that is the asset-pin guard test, not evidence of assessment work).
- Created: yes.

## Located files
- `backend/whodas-routes.js`, `backend/whodas/` — WHODAS 2.0, the one fully configured assessment.
- `backend/assessments-routes.js`, `backend/assessments/` — the general assessments catalogue/engine.
- Frontend: `frontend/current/assessment.js`, the `ASSESSMENT` block in `mockup_v3.html`.

## Guard check
- `whodas-routes.js:85,99` — a feature-flag gate, then `router.use('/api/whodas', requireAuth)`, with an inline `CLINICAL_ROLES`-or-`read_only` check per route (line 103) — read_only can read, not write.
- `assessments-routes.js:62,73` — same pattern: `requireAuth` + inline clinical-role check.
No unguarded route found.

## Tests and results (re-run tonight by the orchestrating session itself)
- Unit: `tests/assessment-catalogue.test.js`, `tests/assessment-surface-guards.test.js`,
  `tests/whodas-external-completion.test.js`, `tests/whodas-frontend-guards.test.js`,
  `tests/whodas-scoring.test.js`, `tests/whodas-templates.test.js` — all pass (part of the
  95-suite, 3,140-test, 0-failed unit batch).
- Integration: `tests/integration/assessments.itest.js`, `tests/integration/whodas.itest.js` —
  **2 suites, 81/81 pass**, confirmed in isolation (an earlier draft claimed "83/83" — not
  reproduced; 81/81 is the verified number).

## Open tasks from the tracker
- **Assessment Review** (todo) — "we've created a series of assessments inside the
  assessment TAB of which [WHO]DAS 2.0 is the only one that has actually been currently
  configured there are heaps and heaps and heaps of other assess[ments]."

## Disagreement
Tracker stage `idea` understates WHODAS 2.0: it is fully built, feature-flagged and
heavily tested at the API level. No browser QA entry or e2e spec exists for the
Assessments tab, so nobody has proven a therapist can actually open and complete it with
a real client — that's the genuine gap, not missing backend code.

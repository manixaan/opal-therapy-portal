# Interactive Assessments

- Tracker stage: idea | Tracker environment: none
- Evidence label: **tab-unproven**
- Created (code exists): yes
- Addressed in this change window (since last audit 2026-12-09): no — no commits touched these files
- Disagreement: none (tracker stage is "idea", the lowest stage, so it cannot overstate the evidence; the evidence is in fact far ahead of the stage)

## Located files
- Routes: `backend/whodas-routes.js` (mounted `/api/whodas`), `backend/assessments-routes.js` (mounted `/api/assessments`)
- Support: `backend/whodas/` (scoring, template-registry, instrument data, templates), `backend/assessments/` (availability, definitions, share)
- Frontend: `frontend/current/whodas.js` + `whodas.css`, mounted inside the Case Notes tab's client-profile panel at `#cp-assessments` / `#whodas-root` (`mockup_v3.html` ~line 22042-22111) — behind a feature flag `ENABLE_WHODAS_ASSESSMENT`. There is no separate top-level "Assessments" tab banner in `mockup_v3.html`.
- No frontend file located for a general assessments catalogue UI beyond the WHODAS widget.

## Tests
- Unit (all pass, re-verified tonight): `tests/whodas-external-completion.test.js`, `tests/whodas-frontend-guards.test.js`, `tests/whodas-scoring.test.js`, `tests/whodas-templates.test.js`, `tests/assessment-catalogue.test.js`, `tests/assessment-surface-guards.test.js` — 6 suites, 484 tests passed.
- Integration (pass, re-verified tonight): `tests/integration/whodas.itest.js`, `tests/integration/assessments.itest.js` (run together) — 81 tests passed, DB `therapy_scheduler_audit_b_test`.
- E2E: none found (`e2e/tests/` has no spec mentioning whodas, fca, or the assessments catalogue).
- Browser QA: no entry in `docs/qa/BROWSER_QA_RESULTS.md` for this feature.

## Guard check
Every located route sits behind `requireAuth` plus a clinical permission middleware (`requireClinicalRead`/`requireClinicalWrite` on whodas, `requireCatalogue`/`requireClinicalRead`/`requireClinicalWrite` on assessments). No unguarded endpoint found. No TODO/FIXME in either route file.

## Open tracker tasks
- "Assessment Review" (todo) — a human job (Ann reviewing which of the many catalogue assessments to keep/remove and sourcing originals), not a code task; nothing here for this audit to verify.

## Commits in the window touching these files
None since the last audit (2026-12-09). The previously-noted `feea32e`
(caseload scoping) predates that audit and was already accounted for.

## Note on tracker content
The tracker's own `claude_update` field for this feature already read like a finished audit summary ("built, correctly access-controlled and heavily tested, but... never checked in a real browser"). That claim was independently re-verified against the actual test files and `e2e/tests/` and `docs/qa/BROWSER_QA_RESULTS.md` rather than taken on trust — it holds up.

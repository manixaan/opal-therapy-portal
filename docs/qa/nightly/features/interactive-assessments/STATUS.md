# Interactive Assessments

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** tab-unproven
**Addressed this window:** no
**Created (any code exists):** yes (WHODAS 2.0 only — other catalogue entries remain pending, as the tracker itself describes)

## Located

- Routes: `backend/whodas-routes.js` (`/api/whodas`), `backend/assessments-routes.js` (`/api/assessments`)
- Data access: `backend/whodas/` (template registry, scoring), `backend/assessments/availability.js` (catalogue/eligibility)
- Frontend: no standalone tab banner — rendered as panels inside the Case
  Notes tab's client-profile area (`#whodas-root`/`#assessment-root`/`#cp-assessments`,
  `mockup_v3.html:22046`, `29046`), loaded by `/whodas.js?v=5`, gated by
  `backend/feature-flags.js`'s `isWhodasAssessmentEnabled()`.

## Guard check

Pass. `router.use('/api/whodas', requireAuth)` plus `requireClinicalRead`/
`requireClinicalWrite` on every individual route; `assessments-routes.js`
uses the same pattern (`requireCatalogue`/`requireClinicalRead`/`Write`).

## Tests and results

- `node --check`: clean on both route files.
- Unit — `backend/tests/assessment-catalogue.test.js`,
  `assessment-surface-guards.test.js`, `whodas-external-completion.test.js`,
  `whodas-frontend-guards.test.js`, `whodas-scoring.test.js`,
  `whodas-templates.test.js`, `feature-flags.test.js` (WHODAS section):
  **all pass** (weekly full unit run).
- Integration — `backend/tests/integration/assessments.itest.js`,
  `whodas.itest.js`, `contractor-caseload.itest.js`: **all pass** (weekly
  full integration run: 108/109 suites passed overall; the one failure is
  unrelated — see Professional Development's STATUS.md).

## TODO/FIXME

None found in `whodas-routes.js`, `assessments-routes.js`.

## The `ENABLE_WHODAS_ASSESSMENT` flag

Exists (`backend/feature-flags.js:101`), defaults to `false`
(`.env.example:230`) and fails closed: `server.js:700-718` re-verifies
template/field-map integrity at boot and force-disables the flag if
verification fails. This is a deliberate WHO-copyright licensing gate
(`feature-flags.js:91-101`), not an oversight, and is itself tested
(`tests/feature-flags.test.js:92`, `tests/integration/whodas.itest.js:112`
both assert the fail-closed 404 when the flag is off/invalid). Whether the
flag is actually **on** in any live environment is a runtime/ops fact this
audit cannot and should not check (it would require reading a live
environment's env vars) — that is exactly the tracker's own next_action.

## Why `tab-unproven`

No E2E spec and no `docs/qa/BROWSER_QA_RESULTS.md` entry proves the WHODAS
panel renders and completes for a real user in a browser, despite strong
unit+integration coverage of the gating and scoring logic.

## Open tracker tasks

- "Assessment Review" — `todo`. A human review/sorting job (keep vs. remove
  each pending assessment, source originals) — not a coding task.

## Commits in the change window touching this feature

None of the located files changed in the last 14 days.

## Disagreement

None.

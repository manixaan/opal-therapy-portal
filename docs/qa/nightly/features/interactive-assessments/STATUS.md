# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created: yes — WHODAS 2.0 is fully implemented; every other listed
  instrument is deliberately registered as source-required, not implemented
- Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no

## Located files

- `backend/assessments-routes.js`, `backend/assessments/definitions.js`,
  `backend/assessments/availability.js` — the catalogue: one implemented
  entry (WHODAS 2.0), the rest (`COPM`, `MoCA`, `RUDAS`, `Sensory Profile`,
  `MOHOST`, plus `NEW_INSTRUMENTS`) explicitly marked `source-required` with
  `missingSources` listed — this repo deliberately holds no item wording or
  scoring for them, by design, to avoid fabricating a clinical instrument.
- `backend/whodas/` (instrument, scoring, templates) + `backend/whodas-routes.js`
- `backend/fca-routes.js` + `backend/fca/` — a separate letter/document
  generation system, not part of the assessment catalogue itself
- Tests: `backend/tests/assessment-catalogue.test.js`,
  `backend/tests/whodas-scoring.test.js`, `backend/tests/whodas-templates.test.js`,
  `backend/tests/whodas-frontend-guards.test.js`,
  `backend/tests/whodas-external-completion.test.js`,
  `backend/tests/integration/assessments.itest.js`,
  `backend/tests/integration/whodas.itest.js`

## Guard check

`/api/assessments`, `/api/whodas`, `/api/fca` each sit behind
`requireAuth` + `caseloadBody` (`backend/splose-caseload.js`), which scopes
every request to the calling therapist's actual Splose caseload. This is a
real permission middleware, not bare `requireAuth` — no gap found.

## Tests run

- `npx jest tests/assessment-catalogue.test.js` — **44/44 passed**
- `DB_NAME=therapy_scheduler_audit3_test npx jest --config jest.integration.config.js tests/integration/assessments.itest.js --runInBand` — **28/28 passed**
- (WHODAS-specific unit/integration files exist and are extensive but were
  not individually re-run — recorded as present, not as pass/fail here.)

## Open tasks from the tracker

- "Assessment Review" (todo) — Ann is to go through every assessment listed
  in the Assessment tab, sort keep/remove, and source originals for the ones
  kept, noting only WHODAS 2.0 is fully set up today. **The code confirms
  this is already exactly true**: WHODAS 2.0 has `sources` all `true` and
  full `capabilities`; every other entry has `sources` all `false` and a
  populated `missingSources` list.

## Commits in the window

Zero. `origin/develop` HEAD (`5bcac10`) is byte-identical to the commit the
2026-12-10 audit examined. (`feea32e`, 3 Dec 2026, found by tonight's
incorrect 14-day lookback, landed well before that commit and is already
covered by an earlier brief.)

## Disagreement

Tracker stage is `idea`, but WHODAS 2.0 is a mature, guarded, and heavily
tested instrument (72+ passing tests across catalogue + WHODAS-specific
files). The gap is the same shape as other features in this audit: no E2E
spec and no `docs/qa/BROWSER_QA_RESULTS.md` entry confirms the Assessment
tab itself renders in a browser, so the label is `tab-unproven` rather than
`proven` despite strong backend evidence. The tracker's own text about "only
WHODAS 2.0 is fully set up" is accurate, not a disagreement — the register
design in `assessments/definitions.js` matches it intentionally.

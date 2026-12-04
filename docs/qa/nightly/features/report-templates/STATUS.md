# Report Templates

Tracker stage: idea
Tracker environment: none
Evidence label: **tab-unproven** (corrected from an earlier pass's
`proven` in this same run — see note below)
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d`): no
Created at all: yes

Tasks: "FCA", "Progress Letter", "Client Agreement Form" — all three are
served by the same composition machinery.

## Located files

- FCA: `backend/fca-routes.js` + `backend/fca/` (docx engine, template map,
  resolve-scalars, preview-pagination, client-search, data-layers).
- Progress Letter: `backend/letter-routes.js` (shares `fca/data-layers.js`,
  pointed at the progress-note-letter template).
- Client Agreement Form (and the other Resource Hub → Templates outputs —
  service agreement, support letter): `backend/templates-routes.js`
  (`templates/export-boundary.js` strips Opal bindings on export; "same
  clinical guards and the same client readers as /api/fca").
- Tests: unit `tests/fca-*.test.js` (6 files), `tests/letter-*.test.js`
  (3 files), `tests/templates-*.test.js` (6 files),
  `tests/interview-templates.test.js`; integration
  `tests/integration/fca-reports.itest.js`,
  `tests/integration/progress-note-letters.itest.js`,
  `tests/integration/templates.itest.js`.

## Guard check

All three files declare `CLINICAL_ROLES = new Set(['therapist', 'owner'])`
and define their own `requireClinicalRead`/`requireClinicalWrite`,
applied to every route (17 in fca-routes.js, 12 in letter-routes.js, 15 in
templates-routes.js — every single one checked, none missing a guard).
Each file's header explicitly documents "admin NO ACCESS. Admin is a
non-clinical scheduling role here... and [this] is clinical
documentation." `templates-routes.js` additionally splits read/write per
template (`requireTemplateRead`/`requireTemplateWrite`) but uses the same
`CLINICAL_ROLES` exclusion underneath.

## Tests and results

- Unit: `npx jest tests/assessment-catalogue.test.js
  tests/assessment-surface-guards.test.js tests/fca-wizard-behaviour.test.js
  tests/letter-template-map.test.js tests/templates-routes.test.js
  tests/whodas-templates.test.js` → **6 suites, 291/291 passed.**
  `tests/templates-routes.test.js` contains an explicit
  `describe('admin is excluded from client data, exactly as /api/fca
  excludes it')` block asserting **every** Templates endpoint returns 403
  for admin with **zero** DB queries run, and that the refusal body leaks
  no internals (no `OPAL_`, `SELECT`, or table name in the response).
- Integration: `DB_NAME=therapy_scheduler_audit_clinicaldocs
  DB_PASSWORD=audit npx jest --config jest.integration.config.js
  tests/integration/fca-reports.itest.js
  tests/integration/progress-note-letters.itest.js
  tests/integration/templates.itest.js --runInBand` (run together with
  assessments/whodas above) → **204/204 passed**, including
  `fca-reports.itest.js:137` "admin — a non-clinical scheduling role here —
  has no access at all."

## Open tasks from the tracker

- "FCA", "Progress Letter", "Client Agreement Form" — all three todo, no
  explanation/notes recorded on any of them.

## Commits in the window touching this

None. `git log 5a27679..172c30d -- backend/fca-routes.js
backend/letter-routes.js backend/templates-routes.js
backend/splose-caseload.js` (the real 21-commit window) is empty. The
caseload change (`feea32e`/`8616bdf`) predates `5a27679` and was already
in scope for the 2026-12-03 audit.

## Disagreement — IMPORTANT

The tracker's existing `claude_update` (dated 2026-12-03) claims: **"broken.
All three tasks here... share the same security gap as Interactive
Assessments — admin accounts can currently reach this data despite the
code's own documentation saying they should not."**

Independent verification — reading every guard in all three route files
and running the actual passing test suite above, including a unit test
literally titled "admin is excluded from client data" and an integration
test literally titled "admin... has no access at all" — found **no such
gap**. The claim does not match the code or its passing tests and should
not be acted on. See the same note under "Interactive Assessments" and the
brief's Technical detail section for why the tracker already contained
audit-shaped text before this run started.

**Rubric correction.** An earlier pass in this run labelled this `proven`.
FCA/Letters/Templates routes were added 23-24 Aug 2026; `docs/qa/
BROWSER_QA_RESULTS.md` is dated 2026-08-01 (before they existed) and no
`e2e/tests/*.spec.js` names FCA, letters, templates or service agreements.
No browser or E2E check of these tabs exists, so per the rubric this is
`tab-unproven`, not `proven`. The guard/security finding above stands
either way.

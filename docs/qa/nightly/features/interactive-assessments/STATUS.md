# Interactive Assessments

Tracker stage: idea
Tracker environment: none
Evidence label: **tab-unproven** (corrected from an earlier pass's
`proven` in this same run — see note below)
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d` — see the daily brief's
Technical detail for why the window had to be recomputed): no. The 3 Dec
caseload change (`feea32e`/`8616bdf`) predates `5a27679` and was already
covered by that earlier audit — it is outside tonight's real window
entirely.
Created at all: yes

## Located files

- Routes: `backend/assessments-routes.js` (catalogue + per-client records +
  share), `backend/whodas-routes.js` (the actual WHODAS 2.0 instrument
  administration).
- Data access: within the same route files; `backend/whodas/` support
  modules.
- Frontend: Assessment tab (mockup_v3.html), `frontend/current` assessment
  JS.
- Tests: unit `tests/assessment-catalogue.test.js`,
  `tests/assessment-surface-guards.test.js`,
  `tests/whodas-templates.test.js`, `tests/whodas-scoring.test.js`,
  `tests/whodas-external-completion.test.js`,
  `tests/whodas-frontend-guards.test.js`; integration
  `tests/integration/assessments.itest.js`,
  `tests/integration/whodas.itest.js`.

## Guard check

`assessments-routes.js` defines `CLINICAL_ROLES = new Set(['therapist',
'owner'])` and a separate `CATALOGUE_ROLES` (adds `admin`, `read_only`) for
the catalogue-only routes. Every route is guarded:
- `GET /api/assessments/catalogue[,/:key]` → `requireCatalogue`
  (admin may read the catalogue only — by design, documented in the file
  header: "admin catalogue only. Admin is a non-clinical scheduling role").
- `GET /api/assessments/clients/:clientId/records` → `requireClinicalRead`
  (admin excluded).
- `POST /api/assessments/catalogue/:key/share`,
  `POST /api/assessments/records/:id/share` → `requireClinicalWrite`
  (admin excluded).

`whodas-routes.js` has the identical `CLINICAL_ROLES` pattern and its own
`requireClinicalRead`/`requireClinicalWrite`, applied to all 14 routes
(instrument, templates, client assessments, create/read/patch/delete/void/
amend/complete/regenerate/upload/document/score-preview). Admin is excluded
from every one. File header explicitly states "admin NO ACCESS."

`splose-caseload.js` (the 3 Dec 2026 change the tracker blamed) treats
owner/admin as "exempt" from caseload-narrowing — meaning admin would see
the *practice-wide client list* if it ever reached that code — but it
cannot: `caseloadParam`/`caseloadBody` run before the route's own
`requireClinicalRead`/`requireClinicalWrite`, which independently 403s
admin before any handler or query runs. Traced the Express middleware
order explicitly: `router.use(requireAuth)` → `router.param('clientId',
caseloadParam)` / `router.use(caseloadBody)` → the specific route's
`requireClinicalRead`/`requireClinicalWrite` → handler. No path exists for
an admin request to reach clinical data.

## Tests and results

- `npx jest tests/assessment-catalogue.test.js
  tests/assessment-surface-guards.test.js` → part of a 6-suite, 291-test
  unit run, **291/291 passed**.
- `DB_NAME=therapy_scheduler_audit_clinicaldocs DB_PASSWORD=audit npx jest
  --config jest.integration.config.js tests/integration/assessments.itest.js
  tests/integration/whodas.itest.js --runInBand` (run together with the FCA/
  letters/templates integration suites below) → **204/204 passed** across
  all 5 files, including explicit tests:
  `assessments.itest.js:412` "admin sees the catalogue but no client's
  records" and `:440` "admin gets the catalogue but is never offered an
  action."

## Open tasks from the tracker

- "Assessment Review" — todo (Ann's manual review of which assessments to
  keep; not a coding task).

## Commits in the window touching this

None. `git log 5a27679..172c30d -- backend/assessments-routes.js
backend/whodas-routes.js backend/splose-caseload.js` (the real 21-commit
window) is empty. The caseload change (`feea32e`/`8616bdf`) that touched
`splose-caseload.js` happened before `5a27679` and was already in scope
for the 2026-12-03 audit, not tonight's.

## Disagreement — IMPORTANT

The tracker's existing `claude_update` (dated 2026-12-03, i.e. already
present before this run started — see this brief's Technical detail
section for why) states: **"broken. A security gap... admin accounts can
currently read and generate this clinical assessment data even though the
code's own documentation says admin should have no access at all. This
was introduced by this week's client-caseload change."**

Independent verification in this run — reading every guard in
`assessments-routes.js`, `whodas-routes.js` and `splose-caseload.js`
line-by-line, then running the actual passing integration tests
(including the two admin-focused assertions quoted above) — found **no
such gap**. Admin is correctly and consistently excluded from clinical
assessment data, exactly as the code's documentation says, both before and
after the 3 Dec 2026 caseload change. This claim in the tracker does not
match what the code and tests show and should not be acted on.

**Rubric correction.** An earlier pass in this run labelled this `proven`.
On review that overstates it: the Assessment tab (`mockup_v3.html`'s
assessment UI) added 23 Aug 2026 has never had a browser QA entry or an
E2E spec of its own — `docs/qa/BROWSER_QA_RESULTS.md` is dated 2026-08-01,
before this code existed, and no `e2e/tests/*.spec.js` names assessments,
FCA, WHODAS or the catalogue. Per the rubric, "proven" requires a browser
or E2E check of the tab itself, which does not exist here — so this is
`tab-unproven`, not `proven`. The guard/security finding above is
unaffected by this correction.
